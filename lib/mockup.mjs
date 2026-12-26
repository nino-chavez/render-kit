/**
 * Pure half of `render-kit mockup`: read a print file's physical size, and turn inches on a real
 * garment into pixels on a garment photo. No browser here, so every refusal is unit-tested.
 *
 *   node lib/mockup.mjs --selftest
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const fail = (msg) => { throw new Error(msg) }

/** Pixel size and, when the PNG declares one, the physical size it prints at. */
export function readPrint(buf) {
  if (buf.length < 33 || buf.toString('latin1', 1, 4) !== 'PNG') fail('print art must be a PNG')
  const out = { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), dpi: null, inches: null }
  for (let at = 8; at + 12 <= buf.length;) {
    const len = buf.readUInt32BE(at)
    const type = buf.toString('latin1', at + 4, at + 8)
    if (type === 'pHYs' && buf[at + 16] === 1) {
      const x = buf.readUInt32BE(at + 8), y = buf.readUInt32BE(at + 12)
      if (x !== y) fail('print art has different horizontal and vertical DPI; fix the file first')
      if (x > 0) { out.dpi = x * 0.0254; out.inches = out.width / out.dpi }
    }
    if (type === 'IDAT' || type === 'IEND') break
    at += 12 + len
  }
  return out
}

const positive = (v, what) => (Number.isFinite(v) && v > 0 ? v : fail(`${what} must be a number above 0`))
const finite = (v, what) => (Number.isFinite(v) ? v : fail(`${what} must be a number`))

/**
 * Place one print. `garment` is the calibration JSON (pixels in the photo); `chestInches` is the
 * real garment laid flat, armpit to armpit. That one measurement sets the scale for everything.
 */
export function placePrint(garment, chestInches, print, spec) {
  if (chestInches === undefined) {
    fail('chestInches is required: lay the real garment flat and measure armpit to armpit. A size letter is not enough, because each maker cuts differently')
  }
  positive(chestInches, 'chestInches')
  if (chestInches > 40) fail(`chestInches is ${chestInches}; that looks like the measurement around the body. Use the flat width, armpit to armpit`)
  const ppi = (garment.chest.right - garment.chest.left) / chestInches
  const widthInches = spec.widthInches === undefined
    ? print.inches ?? fail(`${spec.art} does not record its DPI, so its print size is unknown. Set widthInches`)
    : positive(spec.widthInches, 'widthInches')
  const topInches = finite(spec.topInches ?? fail('topInches is required: the distance from the collar down to the top of the print'), 'topInches')
  const offsetInches = finite(spec.offsetInches ?? 0, 'offsetInches')
  const w = widthInches * ppi
  const h = w * print.height / print.width
  const x = garment.centerX + offsetInches * ppi - w / 2
  // Sleeves lie at an angle the photo does not calibrate, so a print must stay between the side seams.
  if (x < garment.chest.left || x + w > garment.chest.right) {
    fail(`${spec.art} crosses a side seam: ${widthInches.toFixed(2)} in wide, ${offsetInches} in off center, on a ${chestInches} in chest`)
  }
  const notes = []
  if (print.inches && Math.abs(print.inches - widthInches) / print.inches > 0.01) {
    notes.push(`the file prints at ${print.inches.toFixed(2)} in wide but is shown at ${widthInches} in`)
  }
  const effective = print.width / widthInches
  if (effective < 299) notes.push(`only ${Math.round(effective)} DPI at this size`)
  return {
    x, y: garment.collarY + topInches * ppi, w, h,
    ppi, widthInches, heightInches: h / ppi, notes,
  }
}

export function validateSpec(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) fail('spec must be a JSON object')
  if (typeof spec.garment !== 'string') fail('garment is required')
  if (!Array.isArray(spec.mockups) || !spec.mockups.length) fail('mockups must be a list with at least one entry')
  const hex = (v, what) => { if (!/^#[0-9a-f]{6}$/i.test(v ?? '')) fail(`${what} must be a hex color like #171719`) }
  if (spec.background !== undefined) hex(spec.background, 'background')
  const seen = new Set()
  for (const m of spec.mockups) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(m.name ?? '')) fail('each mockup needs a name usable as a file name')
    if (seen.has(m.name)) fail(`two mockups are named "${m.name}"`)
    seen.add(m.name)
    hex(m.color, `${m.name}: color`)
    if (!Array.isArray(m.prints) || !m.prints.length) fail(`${m.name}: prints must list at least one print`)
    for (const p of m.prints) if (typeof p.art !== 'string') fail(`${m.name}: each print needs art, a PNG path`)
  }
  return spec
}

/** Minimal decoder for the 8-bit non-interlaced RGB/RGBA PNGs Playwright and canvas write (tests only). */
export function decodePng(buf) {
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20), type = buf[25]
  if (buf[24] !== 8 || (type !== 6 && type !== 2) || buf[28]) fail('unsupported PNG')
  const n = type === 6 ? 4 : 3, idat = []
  for (let at = 8; at < buf.length;) {
    const len = buf.readUInt32BE(at)
    if (buf.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(buf.subarray(at + 8, at + 8 + len))
    at += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * n, px = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    for (let i = 0; i < stride; i++) {
      const a = i >= n ? px[y * stride + i - n] : 0, b = y ? px[(y - 1) * stride + i] : 0
      const c = y && i >= n ? px[(y - 1) * stride + i - n] : 0
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]
      px[y * stride + i] = raw[y * (stride + 1) + 1 + i] + pred
    }
  }
  return { width, height, channels: n, px }
}

function selftest() {
  let n = 0
  const ok = (cond, what) => { n++; if (!cond) fail(`selftest: ${what}`) }
  const throws = (fn, re, what) => { let e; try { fn() } catch (x) { e = x } ok(e && re.test(e.message), `${what} (got: ${e?.message})`) }
  const png = (w, h, ppm) => {
    const b = Buffer.alloc(33 + (ppm ? 21 : 0) + 12)
    b.write('\x89PNG\r\n\x1a\n', 0, 'latin1'); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20)
    if (ppm) { b.writeUInt32BE(9, 33); b.write('pHYs', 37); b.writeUInt32BE(ppm[0], 41); b.writeUInt32BE(ppm[1], 45); b[49] = 1 }
    b.write('IEND', b.length - 8)
    return b
  }
  const p300 = readPrint(png(2400, 1320, [11811, 11811]))
  ok(Math.abs(p300.inches - 8) < 0.001, '2400 px at 300 DPI is 8 in')
  ok(readPrint(png(10, 10)).inches === null, 'no DPI means unknown size')
  throws(() => readPrint(png(10, 10, [11811, 5905])), /different/, 'uneven DPI refused')
  throws(() => readPrint(Buffer.from('not a png, just text that is long enough')), /must be a PNG/, 'non-PNG refused')

  const g = { chest: { left: 100, right: 580 }, centerX: 340, collarY: 200 }
  const at = placePrint(g, 24, p300, { art: 'a.png', topInches: 3 })
  ok(at.ppi === 20 && Math.abs(at.w - 160) < 0.01 && Math.abs(at.x - 260) < 0.01 && at.y === 260, '8 in print on a 24 in chest')
  ok(at.notes.length === 0, 'true size carries no note')
  ok(placePrint(g, 20, p300, { art: 'a', topInches: 3 }).w > at.w, 'the same print looks larger on a smaller garment')
  ok(Math.abs(placePrint(g, 24, p300, { art: 'a', topInches: 3, offsetInches: 4 }).x - at.x - 80) < 0.01, 'offset moves right')
  ok(placePrint(g, 24, p300, { art: 'a', topInches: 3, widthInches: 10 }).notes.length === 2, 'resizing is called out, with its DPI')
  throws(() => placePrint(g, undefined, p300, { topInches: 3 }), /armpit to armpit/, 'missing chest refused')
  throws(() => placePrint(g, 48, p300, { topInches: 3 }), /around the body/, 'circumference refused')
  throws(() => placePrint(g, 24, readPrint(png(10, 10)), { art: 'a', topInches: 3 }), /DPI/, 'unknown print size refused')
  throws(() => placePrint(g, 24, p300, { art: 'a' }), /topInches/, 'missing top refused')
  throws(() => placePrint(g, 24, p300, { art: 'a', topInches: 3, offsetInches: 9 }), /side seam/, 'print crossing onto a sleeve refused')
  const m = (o) => ({ garment: 'tee-front', mockups: [{ name: 'a', color: '#000000', prints: [{ art: 'a.png' }], ...o }] })
  ok(validateSpec(m({})), 'valid spec')
  throws(() => validateSpec(m({ color: 'black' })), /hex/, 'color name refused')
  throws(() => validateSpec(m({ name: '../x' })), /file name/, 'path in name refused')
  throws(() => validateSpec(m({ prints: [] })), /at least one/, 'empty prints refused')
  throws(() => validateSpec({ garment: 't', mockups: [m({}).mockups[0], m({}).mockups[0]] }), /two mockups/, 'duplicate name refused')
  console.log(`mockup selftest: ${n} checks passed`)
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes('--selftest')) selftest()
