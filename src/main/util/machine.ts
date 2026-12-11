import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'

export function getMachineIdentity(): { deviceId: string; deviceName: string } {
  const dir = app.getPath('userData')
  const file = join(dir, 'device-id')
  let id = ''
  try {
    if (existsSync(file)) id = readFileSync(file, 'utf8').trim()
    if (!id) {
      mkdirSync(dir, { recursive: true })
      id = randomUUID()
      writeFileSync(file, id, 'utf8')
    }
  } catch {
    id = createHash('sha256')
      .update(`${hostname()}:${userInfo().username}`)
      .digest('hex')
      .slice(0, 32)
  }
  return { deviceId: id, deviceName: hostname() }
}
