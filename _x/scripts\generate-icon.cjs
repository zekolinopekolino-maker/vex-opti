const { deflateSync } = require('node:zlib')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const SIZE = 256
const SCALE = 4
const W = SIZE * SCALE
const H = SIZE * SCALE

function hex(value) {
  const clean = value.replace('#', '')
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)]
}

const BG = hex('#0a0a11')
const EDGE = hex('#2a2a38')
const PURPLE = hex('#8b5cf6')
const PURPLE_DEEP = hex('#6d3fe0')
const WHITE = hex('#f2f2f7')

function roundedRectDistance(x, y, left, top, right, bottom, radius) {
  const cx = (left + right) / 2
  const cy = (top + bottom) / 2
  const hx = (right - left) / 2 - radius
  const hy = (bottom - top) / 2 - radius
  const qx = Math.abs(x - cx) - hx
  const qy = Math.abs(y - cy) - hy
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const lengthSq = dx * dx + dy * dy
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

const buffer = Buffer.alloc(W * H * 4)

function blend(index, color, alpha) {
  if (alpha <= 0) return
  const srcA = Math.min(1, alpha)
  const dstA = buffer[index + 3] / 255
  const outA = srcA + dstA * (1 - srcA)
  if (outA <= 0) return
  for (let channel = 0; channel < 3; channel++) {
    buffer[index + channel] = Math.round(
      (color[channel] * srcA + buffer[index + channel] * dstA * (1 - srcA)) / outA
    )
  }
  buffer[index + 3] = Math.round(outA * 255)
}

function drawRoundedRect(left, top, right, bottom, radius, color, alpha = 1) {
  for (let y = Math.floor(top - 2); y < Math.ceil(bottom + 2); y++) {
    for (let x = Math.floor(left - 2); x < Math.ceil(right + 2); x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue
      const distance = roundedRectDistance(x + 0.5, y + 0.5, left, top, right, bottom, radius)
      const coverage = Math.max(0, Math.min(1, 0.5 - distance))
      if (coverage > 0) blend((y * W + x) * 4, color, coverage * alpha)
    }
  }
}

function drawRing(cx, cy, outer, inner, color) {
  const minX = Math.max(0, Math.floor(cx - outer - 2))
  const maxX = Math.min(W, Math.ceil(cx + outer + 2))
  const minY = Math.max(0, Math.floor(cy - outer - 2))
  const maxY = Math.min(H, Math.ceil(cy + outer + 2))
  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      const distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      const outerCoverage = Math.max(0, Math.min(1, outer - distance + 0.5))
      const innerCoverage = Math.max(0, Math.min(1, distance - inner + 0.5))
      const coverage = Math.min(outerCoverage, innerCoverage)
      if (coverage > 0) blend((y * W + x) * 4, color, coverage)
    }
  }
}

function drawSegment(ax, ay, bx, by, width, color) {
  const radius = width / 2
  const minX = Math.max(0, Math.floor(Math.min(ax, bx) - radius - 2))
  const maxX = Math.min(W, Math.ceil(Math.max(ax, bx) + radius + 2))
  const minY = Math.max(0, Math.floor(Math.min(ay, by) - radius - 2))
  const maxY = Math.min(H, Math.ceil(Math.max(ay, by) + radius + 2))
  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      const distance = segmentDistance(x + 0.5, y + 0.5, ax, ay, bx, by)
      const coverage = Math.max(0, Math.min(1, radius - distance + 0.5))
      if (coverage > 0) blend((y * W + x) * 4, color, coverage)
    }
  }
}

const pad = 10 * SCALE
drawRoundedRect(pad, pad, W - pad, H - pad, 54 * SCALE, BG)
drawRoundedRect(pad + 3 * SCALE, pad + 3 * SCALE, W - pad - 3 * SCALE, H - pad - 3 * SCALE, 51 * SCALE, EDGE, 0.55)

drawRing(W / 2, H / 2, 86 * SCALE, 70 * SCALE, PURPLE_DEEP)
drawRing(W / 2, H / 2, 83 * SCALE, 70 * SCALE, PURPLE)

// Dial tick marks: four short purple ticks around the upper ring.
for (const angle of [-135, -90, -45, 45, 90, 135]) {
  const radians = (angle * Math.PI) / 180
  const x1 = W / 2 + Math.cos(radians) * 54 * SCALE
  const y1 = H / 2 + Math.sin(radians) * 54 * SCALE
  const x2 = W / 2 + Math.cos(radians) * 62 * SCALE
  const y2 = H / 2 + Math.sin(radians) * 62 * SCALE
  drawSegment(x1, y1, x2, y2, 4 * SCALE, PURPLE)
}

// Bold V mark.
drawSegment(W / 2 - 42 * SCALE, H / 2 - 32 * SCALE, W / 2, H / 2 + 36 * SCALE, 17 * SCALE, WHITE)
drawSegment(W / 2, H / 2 + 36 * SCALE, W / 2 + 42 * SCALE, H / 2 - 32 * SCALE, 17 * SCALE, WHITE)

// Small accent dot at the top of the ring.
for (let y = Math.floor(H / 2 - 104 * SCALE); y < Math.ceil(H / 2 - 90 * SCALE); y++) {
  for (let x = Math.floor(W / 2 - 7 * SCALE); x < Math.ceil(W / 2 + 7 * SCALE); x++) {
    const distance = Math.hypot(x + 0.5 - W / 2, y + 0.5 - (H / 2 - 97 * SCALE))
    const coverage = Math.max(0, Math.min(1, 5.5 * SCALE - distance + 0.5))
    if (coverage > 0) blend((y * W + x) * 4, WHITE, coverage)
  }
}

// Downsample with a box filter.
const out = Buffer.alloc(SIZE * SIZE * 4)
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    for (let sy = 0; sy < SCALE; sy++) {
      for (let sx = 0; sx < SCALE; sx++) {
        const index = ((y * SCALE + sy) * W + (x * SCALE + sx)) * 4
        const alpha = buffer[index + 3] / 255
        r += buffer[index] * alpha
        g += buffer[index + 1] * alpha
        b += buffer[index + 2] * alpha
        a += alpha
      }
    }
    const count = SCALE * SCALE
    const alpha = a / count
    const outIndex = (y * SIZE + x) * 4
    if (alpha > 0) {
      out[outIndex] = Math.round(r / a)
      out[outIndex + 1] = Math.round(g / a)
      out[outIndex + 2] = Math.round(b / a)
    }
    out[outIndex + 3] = Math.round(alpha * 255)
  }
}

function crc32(input) {
  let crc = 0xffffffff
  for (let index = 0; index < input.length; index++) {
    crc ^= input[index]
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuffer = Buffer.from(type, 'ascii')
  const crcBuffer = Buffer.alloc(4)
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)
  return Buffer.concat([length, typeBuffer, data, crcBuffer])
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8
ihdr[9] = 6
ihdr[10] = 0
ihdr[11] = 0
ihdr[12] = 0

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0
  out.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4)
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
])

const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(1, 4)

const entry = Buffer.alloc(16)
entry[0] = 0
entry[1] = 0
entry[2] = 0
entry[3] = 0
entry.writeUInt16LE(1, 4)
entry.writeUInt16LE(32, 6)
entry.writeUInt32LE(png.length, 8)
entry.writeUInt32LE(22, 12)

const build = join(__dirname, '..', 'build')
mkdirSync(build, { recursive: true })
writeFileSync(join(build, 'icon.ico'), Buffer.concat([header, entry, png]))
writeFileSync(join(build, 'icon.png'), png)
console.log(`Wrote build/icon.ico and build/icon.png (${png.length} byte PNG, 256x256).`)
