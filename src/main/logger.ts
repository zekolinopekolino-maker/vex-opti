import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

type LogLevel = 'error' | 'warn' | 'info' | 'debug'
const ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 }

class Logger {
  private level: LogLevel = 'info'
  private dir: string | null = null
  private file: string | null = null

  init(): void {
    this.dir = join(app.getPath('userData'), 'logs')
    try {
      mkdirSync(this.dir, { recursive: true })
      this.file = join(this.dir, 'vex-opti.log')
      if (existsSync(this.file) && statSync(this.file).size > 2 * 1024 * 1024) {
        renameSync(this.file, join(this.dir, `vex-opti-${Date.now()}.log`))
      }
    } catch {
      this.file = null
    }
  }

  setLevel(level: LogLevel): void {
    this.level = level
  }

  private write(level: LogLevel, message: string, extra?: unknown): void {
    if (ORDER[level] > ORDER[this.level]) return
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}${
      extra === undefined ? '' : ` ${safeStringify(extra)}`
    }\n`
    if (level === 'error') console.error(line.trimEnd())
    else if (level === 'warn') console.warn(line.trimEnd())
    else console.log(line.trimEnd())
    if (!this.file) return
    try {
      appendFileSync(this.file, line, 'utf8')
    } catch {
      // A full or locked log file should never take down the app.
    }
  }

  error(message: string, extra?: unknown): void {
    this.write('error', message, extra)
  }
  warn(message: string, extra?: unknown): void {
    this.write('warn', message, extra)
  }
  info(message: string, extra?: unknown): void {
    this.write('info', message, extra)
  }
  debug(message: string, extra?: unknown): void {
    this.write('debug', message, extra)
  }
  getDirectory(): string | null {
    return this.dir
  }
}

function safeStringify(value: unknown): string {
  if (value instanceof Error) return value.message
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export const logger = new Logger()
