/**
 * Renders real mockups and measures the pixels: is the print the right size, in the right place,
 * in the right color, and do bad jobs get refused? Needs Chromium. Run: npm run test:render
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { renderMockups } from '../lib/mockup-cmd.mjs'
import { decodePng } from '../lib/mockup.mjs'

const dir = mkdtempSync(join(tmpdir(), 'mockup-test-'))
let n = 0
const ok = (cond, what) => { n++; if (!cond) throw new Error(`FAIL: ${what}`); console.log(`  ok  ${what}`) }
const refuses = async (spec, re, what) => {
  const outDir = join(dir, `refused-${n}`)
  let err
  try { await renderMockups(spec, { specDir: dir, outDir }) } catch (e) { err = e }
  ok(err && re.test(err.message) && !existsSync(outDir), `${what}: ${err?.message ?? 'was not refused'}`)
}

try {
  // A plain magenta rectangle: 1200 x 600 px, no recorded DPI, so tests set widthInches.
  const b = await chromium.launch(), page = await b.newPage({ viewport: { width: 1200, height: 600 } })
  await page.setContent('<body style="margin:0;background:#ff00ff">')
  await page.screenshot({ path: join(dir, 'art.png') })
  await page.setContent('<body style="margin:0;background:transparent">')
  await page.screenshot({ path: join(dir, 'empty.png'), omitBackground: true })
  await b.close()

  const print = { art: 'art.png', widthInches: 8, topInches: 3 }
  const spec = (garment, extra = {}, p = {}) => ({
    garment, chestInches: 22, mockups: [{ name: 'm', color: '#404040', prints: [{ ...print, ...p }] }], ...extra,
  })
  // Measure ink independently of the placement math: count magenta pixels in the output file.
  const measure = (file) => {
    const { width, height, channels, px } = decodePng(readFileSync(file))
    let l = width, r = 0, t = height, bot = 0; const reds = []
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels
      if (px[i] - px[i + 1] < 90 || px[i + 2] - px[i + 1] < 90) continue
      l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); bot = Math.max(bot, y + 1); reds.push(px[i])
    }
    return { w: r - l, h: bot - t, cx: (l + r) / 2, t, red: reds.sort((a, c) => a - c)[reds.length >> 1] }
  }

  const garments = readdirSync(new URL('../templates/mockup/garments/', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  await Promise.all(garments.map(async (g) => {
    const [m] = await renderMockups(spec(g), { specDir: dir, outDir: join(dir, g) })
    const got = measure(m.file), body = (m.garment.chest.right - m.garment.chest.left) * m.scale
    const inches = got.w / body * 22
    ok(Math.abs(inches - 8) < 0.12, `${g}: an 8 in print measures ${inches.toFixed(2)} in`)
    ok(Math.abs(got.w / got.h - 2) < 0.04, `${g}: proportions hold (${(got.w / got.h).toFixed(3)}, want 2)`)
    ok(Math.abs(got.cx / m.scale - m.garment.centerX) < 2, `${g}: centered`)
    ok(Math.abs((got.t / m.scale - m.garment.collarY) / (body / m.scale) * 22 - 3) < 0.12, `${g}: starts 3 in below the collar`)
    ok(got.red > 238, `${g}: ink color holds (median red ${got.red} of 255)`)
  }))
  const [small] = await renderMockups(spec('tee-front', { chestInches: 18 }), { specDir: dir, outDir: join(dir, 'small') })
  const [large] = await renderMockups(spec('tee-front', { chestInches: 24 }), { specDir: dir, outDir: join(dir, 'large') })
  ok(Math.abs(measure(small.file).w / measure(large.file).w - 24 / 18) < 0.03, 'the same print covers more of a smaller garment')

  // Cloth color: sample a bare patch low on the body.
  await Promise.all(['#171719', '#ffffff', '#b01c2e'].map(async (color) => {
    const s = spec('crewneck-front'); s.mockups[0].color = color
    const [m] = await renderMockups(s, { specDir: dir, outDir: join(dir, color.slice(1)) })
    const { width, channels, px } = decodePng(readFileSync(m.file)), { chest } = m.garment, v = [[], [], []]
    for (let y = chest.y * 2; y < (chest.y + 200) * 2; y++) for (let x = chest.left * 2 + 40; x < chest.right * 2 - 40; x++) {
      for (let c = 0; c < 3; c++) v[c].push(px[(y * width + x) * channels + c])
    }
    const mid = v.map((a) => a.sort((p, q) => p - q)[a.length >> 1]), want = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    ok(mid.every((c, i) => Math.abs(c - want[i]) <= 8), `cloth ${color} renders as rgb(${mid})`)
  }))

  await refuses(spec('tee-front', {}, { offsetInches: 10 }), /side seam/, 'print crossing onto a sleeve')
  await refuses(spec('tee-front', {}, { topInches: 27 }), /runs off the garment/, 'print below the hem')
  await refuses(spec('tee-front', {}, { art: 'empty.png' }), /no visible artwork/, 'blank art')
  await refuses(spec('tee-front', { chestInches: undefined }), /armpit to armpit/, 'no garment width')
  await refuses(spec('tee-front', {}, { widthInches: undefined }), /DPI/, 'unknown print size')
  await refuses(spec('nope'), /garment not found/, 'unknown garment')
  console.log(`mockup render: ${n} checks passed`)
} finally { rmSync(dir, { recursive: true, force: true }) }
