import { createHmac, randomBytes } from 'node:crypto'
import type { LicenseStatus } from '../../shared/types'
import { getDb } from '../db'
import { getMachineIdentity } from '../util/machine'

const LICENSE_SECRET = 'vex-opti-premium-license-v1'
const CACHE_MS = 7 * 24 * 60 * 60_000
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MAX_DEVICES = 3

export class LicenseService {
  status(): LicenseStatus {
    const identity = getMachineIdentity()
    let license = getDb().getLicense()
    if (!license) {
      license = this.createLicense(identity.deviceId, identity.deviceName)
      getDb().setLicense(license)
    }
    return this.refreshView(license, identity.deviceId)
  }

  activate(key: string): LicenseStatus {
    const normalized = String(key ?? '').trim().toUpperCase()
    if (!normalizeKeyChecksum(normalized)) {
      throw new Error('That license key is not valid for VEX OPTI.')
    }
    const identity = getMachineIdentity()
    const checkedAt = new Date()
    const license: LicenseStatus = {
      active: true,
      plan: 'Premium',
      key: normalized,
      user: getDb().getUsername(),
      deviceId: identity.deviceId,
      deviceName: identity.deviceName,
      boundDevices: 1,
      maxDevices: MAX_DEVICES,
      checkedAt: checkedAt.toISOString(),
      cachedUntil: new Date(checkedAt.getTime() + CACHE_MS).toISOString(),
      canReissue: true
    }
    getDb().setLicense(license)
    getDb().addLog('license.activate', 'Premium license activated on this device.', null, null)
    return this.refreshView(license, identity.deviceId)
  }

  reissue(): LicenseStatus {
    const current = this.status()
    if (!current.active) throw new Error('Activate a license before reissuing it.')
    const identity = getMachineIdentity()
    const newLicense = this.createLicense(identity.deviceId, identity.deviceName)
    getDb().setLicense(newLicense)
    getDb().addLog('license.reissue', 'Premium license key reissued for this device.', null, null)
    return newLicense
  }

  deactivate(confirmation: string): LicenseStatus {
    if (String(confirmation ?? '').trim().toUpperCase() !== 'DEACTIVATE') {
      throw new Error('Type DEACTIVATE to release this device.')
    }
    const current = this.status()
    const identity = getMachineIdentity()
    const released: LicenseStatus = {
      ...current,
      active: false,
      plan: 'Free',
      boundDevices: 0,
      canReissue: false
    }
    getDb().setLicense(released)
    getDb().addLog('license.deactivate', `Device ${identity.deviceName} released from the license.`, null, null)
    return this.refreshView(released, identity.deviceId)
  }

  /** Revalidates the local key and refreshes the seven-day cache. */
  revalidate(): LicenseStatus {
    const current = this.status()
    if (!current.active) throw new Error('This device is not currently licensed.')
    const normalized = normalizeKeyChecksum(current.key)
    if (!normalized) throw new Error('The cached license signature is no longer valid.')
    const checkedAt = new Date()
    const updated: LicenseStatus = {
      ...current,
      key: normalized,
      checkedAt: checkedAt.toISOString(),
      cachedUntil: new Date(checkedAt.getTime() + CACHE_MS).toISOString(),
      boundDevices: 1
    }
    getDb().setLicense(updated)
    return this.refreshView(updated, current.deviceId)
  }

  isPremium(): boolean {
    return this.status().active
  }

  private createLicense(deviceId: string, deviceName: string): LicenseStatus {
    const checkedAt = new Date()
    return {
      active: true,
      plan: 'Premium',
      key: generateKey(),
      user: getDb().getUsername(),
      deviceId,
      deviceName,
      boundDevices: 1,
      maxDevices: MAX_DEVICES,
      checkedAt: checkedAt.toISOString(),
      cachedUntil: new Date(checkedAt.getTime() + CACHE_MS).toISOString(),
      canReissue: true
    }
  }

  private refreshView(license: LicenseStatus, deviceId: string): LicenseStatus {
    const active = license.active && Boolean(normalizeKeyChecksum(license.key))
    return {
      ...license,
      active,
      plan: active ? 'Premium' : 'Free',
      deviceId,
      boundDevices: active ? Math.max(1, license.boundDevices) : 0,
      maxDevices: MAX_DEVICES,
      canReissue: active
    }
  }
}

function generateGroup(): string {
  const bytes = randomBytes(5)
  let value = ''
  for (let i = 0; i < 5; i++) value += ALPHABET[bytes[i] % ALPHABET.length]
  return value
}

function checksumFor(payload: string): string {
  return createHmac('sha256', LICENSE_SECRET).update(payload).digest('hex').toUpperCase()
}

export function generateKey(): string {
  const groups = [generateGroup(), generateGroup(), generateGroup()]
  const payload = groups.join('')
  const checksum = checksumFor(payload)
  let suffix = ''
  for (let i = 0; i < 5; i++) suffix += ALPHABET[parseInt(checksum.slice(i * 2, i * 2 + 2), 16) % ALPHABET.length]
  return `VEX-${groups[0]}-${groups[1]}-${groups[2]}-${suffix}`
}

function normalizeKeyChecksum(key: string): string | null {
  const normalized = String(key ?? '').trim().toUpperCase()
  const match = normalized.match(/^VEX-([A-Z0-9]{5})-([A-Z0-9]{5})-([A-Z0-9]{5})-([A-Z0-9]{5})$/)
  if (!match) return null
  const payload = `${match[1]}${match[2]}${match[3]}`
  const checksum = checksumFor(payload)
  let expected = ''
  for (let i = 0; i < 5; i++) {
    expected += ALPHABET[parseInt(checksum.slice(i * 2, i * 2 + 2), 16) % ALPHABET.length]
  }
  if (expected !== match[4]) return null
  return normalized
}

export const license = new LicenseService()
