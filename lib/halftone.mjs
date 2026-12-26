/**
 * Pure half of `render-kit halftone`: option checks, the dot math, and the PNG DPI stamp.
 *
 *   node lib/halftone.mjs --selftest
 */
import { fileURLToPath } from 'node:url'
import { readPrint } from './mockup.mjs'

export const DPI = 300
const fail = (msg) => { throw new Error(msg) }

/**
 * Check the options and work out the dot screen in pixels.
 * `radius` is the disc that every inked spot must be able to hold, so nothing prints thinner than
 * `minDot`. `floor` is the lightest tint whose dots still hold that disc.
 */
export function planScreen({ widthInches, ink, on, lpi = 20, angle = 45, minDot = 0.02, gamma = 1, cutoff = 0.1 }) {
  const range = (v, lo, hi, what) => (Number.isFinite(v) && v >= lo && v <= hi ? v : fail(`${what} must be a number from ${lo} to ${hi}`))
  range(widthInches, 0.5, 22, '--width-in'); range(lpi, 5, 60, '--lpi'); range(angle, 0, 90, '--angle')
  range(minDot, 0.005, 0.1, '--min-dot'); range(gamma, 0.2, 5, '--gamma')
  range(cutoff, 0.02, 0.9, '--cutoff')
  if (!/^#[0-9a-f]{6}$/i.test(ink ?? '')) fail('--ink must be a hex color like #ffffff')
  if (on !== 'dark' && on !== 'light') fail('--on must be dark or light: the garment color decides whether ink prints the bright or the dark parts of the photo')
  const cell = DPI / lpi
  const radius = Math.max(1, Math.ceil((minDot * DPI - 1) / 2))
  const floor = Math.PI * (radius + 1) ** 2 / cell ** 2
  if (floor > 0.45) {
    fail(`--lpi ${lpi} is too fine for a ${minDot} in minimum dot; use --lpi ${Math.floor(DPI * Math.sqrt(0.45 / Math.PI) / (radius + 1))} or lower`)
  }
  return { cell, radius, floor, angle, gamma, cutoff, ink, on, width: Math.round(widthInches * DPI) }
}

function crc32(buf) {
  let c = ~0
  for (const b of buf) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0) }
  return ~c >>> 0
}

/** Record the print density, so printers and `render-kit mockup` read the right size. */
export function stampDpi(png, dpi = DPI) {
  const chunk = Buffer.alloc(21), ppm = Math.round(dpi / 0.0254)
  chunk.writeUInt32BE(9, 0); chunk.write('pHYs', 4, 'latin1')
  chunk.writeUInt32BE(ppm, 8); chunk.writeUInt32BE(ppm, 12); chunk[16] = 1
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 17)), 17)
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)])
}

function selftest() {
  let n = 0
  const ok = (cond, what) => { n++; if (!cond) fail(`selftest: ${what}`) }
  const throws = (o, re, what) => { let e; try { planScreen(o) } catch (x) { e = x } ok(e && re.test(e.message), `${what} (got: ${e?.message})`) }
  const good = { widthInches: 10, ink: '#ffffff', on: 'dark' }
  const s = planScreen(good)
  ok(s.width === 3000 && s.cell === 15, '10 in is 3000 px, 20 lpi is a 15 px cell')
  ok((2 * s.radius + 1) / DPI >= 0.02, 'smallest disc is at least 0.02 in')
  ok(s.floor > 0 && s.floor < 0.45, 'lightest tint is a usable fraction')
  throws({ ...good, widthInches: undefined }, /--width-in/, 'missing width refused')
  throws({ ...good, widthInches: 30 }, /--width-in/, 'wider than the film refused')
  throws({ ...good, ink: 'white' }, /hex/, 'ink name refused')
  throws({ ...good, on: undefined }, /dark or light/, 'missing garment tone refused')
  throws({ ...good, cutoff: 10 }, /--cutoff/, 'cutoff given as a percent refused')
  throws({ ...good, lpi: 45 }, /too fine/, 'dots below the minimum refused')
  let e; try { planScreen({ ...good, lpi: 45 }) } catch (x) { e = x }
  ok(planScreen({ ...good, lpi: Number(e.message.match(/use --lpi (\d+)/)[1]) }), 'the suggested lpi is accepted')
  ok(crc32(Buffer.from('IEND')) === 0xae426082, 'CRC matches the PNG IEND constant')
  const png = Buffer.alloc(45); png.write('\x89PNG\r\n\x1a\n', 0, 'latin1'); png.writeUInt32BE(13, 8); png.writeUInt32BE(3000, 16); png.writeUInt32BE(9, 20); png.write('IEND', 37)
  ok(Math.abs(readPrint(stampDpi(png)).inches - 10) < 0.001, 'stamped file reads back as 10 in')
  console.log(`halftone selftest: ${n} checks passed`)
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes('--selftest')) selftest()
