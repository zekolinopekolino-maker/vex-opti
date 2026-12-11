import { deflateSync } from 'node:zlib'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)
  return Buffer.concat([length, typeBuffer, data, crc])
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '')
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16)
  ]
}

/** Generates a crisp, dependency-free application/tray icon. */
export function createIconPng(size = 64, accent = '#8b5cf6', withGlyph = true): Buffer {
  const [r, g, b] = hexToRgb(accent)
  const pixels = Buffer.alloc(size * size * 4)
  const radius = Math.round(size * 0.23)
  const stroke = Math.max(1, Math.round(size * 0.055))
  const inRounded = (x: number, y: number): boolean => {
    const min = 0
    const max = size - 1
    const rx = Math.min(Math.max(x, min + radius), max - radius)
    const ry = Math.min(Math.max(y, min + radius), max - radius)
    const dx = x - rx
    const dy = y - ry
    return dx * dx + dy * dy <= radius * radius
  }
  const inGlyph = (x: number, y: number): boolean => {
    if (!withGlyph) return false
    const left = size * 0.26
    const right = size * 0.74
    const top = size * 0.26
    const bottom = size * 0.74
    const stem = Math.max(1.2, stroke * 0.85)
    const t = (y - top) / (bottom - top)
    if (t < 0 || t > 1) return false
    const center = size / 2
    const arm = (1 - Math.abs(t - 0.45) * 1.05) * (right - left) * 0.5
    const targetX1 = center - arm
    const targetX2 = center + arm
    const lineY = y
    return Math.abs(x - targetX1) <= stem || Math.abs(x - targetX2) <= stem
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 4
      if (!inRounded(x, y)) continue
      pixels[offset] = r
      pixels[offset + 1] = g
      pixels[offset + 2] = b
      pixels[offset + 3] = 255
      if (inGlyph(x, y)) {
        pixels[offset] = 255
        pixels[offset + 1] = 255
        pixels[offset + 2] = 255
      }
    }
  }

  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}
