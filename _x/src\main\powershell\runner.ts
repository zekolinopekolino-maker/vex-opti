import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { logger } from '../logger'

const MAX_SCRIPT_BYTES = 512 * 1024
const DEFAULT_TIMEOUT_MS = 90_000
// `-EncodedCommand` carries the script on the command line. Windows limits a
// process command line to 32,767 characters and base64 of UTF-16 roughly
// triples the size, so larger scripts go through a private temp file.
const ENCODED_LIMIT_BYTES = 10_000

export class PowerShellError extends Error {
  readonly stderr: string
  readonly exitCode: number | null

  constructor(message: string, stderr = '', exitCode: number | null = null) {
    super(message)
    this.name = 'PowerShellError'
    this.stderr = stderr
    this.exitCode = exitCode
  }
}

interface RunOptions {
  timeoutMs?: number
}

/**
 * Every PowerShell invocation in VEX OPTI flows through this runner. Renderer
 * input is never interpolated into a script: callers map validated ids and
 * enum values to fixed scripts in the service layer.
 */
export async function runPowerShell(script: string, options: RunOptions = {}): Promise<string> {
  if (Buffer.byteLength(script, 'utf8') > MAX_SCRIPT_BYTES) {
    throw new PowerShellError('Refusing to run an oversized script.')
  }
  if (!script.trim()) throw new PowerShellError('Refusing to run an empty script.')

  const wrapped = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
${script}
} catch {
  [Console]::Error.WriteLine('VEXO: ' + $_.Exception.Message)
  exit 1
}
`
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1000), 30 * 60_000)
  const payload = wrapped.replace(/\r?\n/g, '\r\n')
  logger.debug('powershell.start', { length: payload.length, timeoutMs })

  return await new Promise<string>((resolve, reject) => {
    const baseArgs = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass']
    let scriptFile: string | null = null
    let child: ReturnType<typeof spawn>

    if (Buffer.byteLength(payload, 'utf8') > ENCODED_LIMIT_BYTES) {
      scriptFile = join(tmpdir(), `vex-opti-${randomUUID()}.ps1`)
      try {
        writeFileSync(scriptFile, `\uFEFF${payload}`, 'utf8')
      } catch (error) {
        reject(new PowerShellError(`The PowerShell script could not be prepared: ${String(error)}`))
        return
      }
      child = spawn('powershell.exe', [...baseArgs, '-File', scriptFile], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          VEXO_CHILD: '1'
        }
      })
    } else {
      const encoded = Buffer.from(payload, 'utf16le').toString('base64')
      child = spawn('powershell.exe', [...baseArgs, '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          VEXO_CHILD: '1'
        }
      })
    }

    const removeScriptFile = (): void => {
      if (!scriptFile) return
      try {
        unlinkSync(scriptFile)
      } catch {
        // A locked or already-removed file is not worth failing the operation.
      }
      scriptFile = null
    }

    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch {
        // The child may have already exited.
      }
    }, timeoutMs)

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > 12 * 1024 * 1024) {
        try {
          child.kill()
        } catch {
          // Ignore.
        }
      }
    })
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk
      if (stderr.length > 2 * 1024 * 1024) stderr = stderr.slice(-2 * 1024 * 1024)
    })

    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      removeScriptFile()
      fn()
    }

    child.on('error', (error) => {
      finish(() => reject(new PowerShellError(`PowerShell could not start: ${error.message}`)))
    })

    child.on('close', (code) => {
      finish(() => {
        const cleanStdout = stripBom(stdout).trim()
        const cleanStderr = stripBom(stderr).trim()
        if (timedOut) {
          reject(new PowerShellError('The operation timed out before Windows returned a result.', cleanStderr, code))
          return
        }
        if (code !== 0) {
          const detail = cleanStderr.replace(/^VEXO:\s*/gm, '').trim()
          reject(
            new PowerShellError(
              humanizePowerShellError(detail || 'Windows rejected the operation.'),
              cleanStderr,
              code
            )
          )
          return
        }
        logger.debug('powershell.done', { code, bytes: cleanStdout.length })
        if (cleanStderr) logger.debug('powershell.stderr', cleanStderr.slice(0, 2000))
        resolve(cleanStdout)
      })
    })
  })
}

export async function runJson<T>(script: string, options?: RunOptions): Promise<T> {
  const stdout = await runPowerShell(script, options)
  const text = stdout.trim()
  if (!text) throw new PowerShellError('Windows returned an empty response.')
  try {
    return JSON.parse(text) as T
  } catch {
    const start = Math.min(
      ...[text.indexOf('{'), text.indexOf('[')].filter((index) => index >= 0).concat(Number.MAX_SAFE_INTEGER)
    )
    const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))
    if (Number.isFinite(start) && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1)) as T
      } catch {
        // Fall through to the readable error below.
      }
    }
    throw new PowerShellError('Windows returned data VEX OPTI could not read.')
  }
}

let adminPromise: Promise<boolean> | null = null

export function isElevated(): Promise<boolean> {
  if (!adminPromise) {
    adminPromise = runPowerShell(
      `$p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
       $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) | ConvertTo-Json -Compress`,
      { timeoutMs: 10_000 }
    )
      .then((result) => result.trim().toLowerCase() === 'true')
      .catch(() => false)
  }
  return adminPromise
}

export function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

export function assertSafeId(value: unknown, allowed: readonly string[]): string {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new Error('Unknown operation requested.')
  }
  return value
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(number, min), max)
}

function stripBom(value: string): string {
  return value.charCodeAt(0) === 0xfeff ? value.slice(1) : value
}

function humanizePowerShellError(message: string): string {
  if (/requires elevation|Access is denied|acceso denegado|Requested registry access is not allowed/i.test(message)) {
    return 'Administrator rights are required for this change. Restart VEX OPTI as administrator and try again.'
  }
  if (/The system cannot find the file specified/i.test(message)) {
    return 'The expected Windows component could not be found on this PC.'
  }
  if (/not recognized as the name of a cmdlet/i.test(message)) {
    return 'This Windows edition does not expose that component.'
  }
  return message.replace(/\r/g, '').replace(/\n+/g, ' ').slice(0, 600)
}
