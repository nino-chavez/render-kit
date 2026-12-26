/**
 * Runs real halftones and measures the pixels: hard edges only, nothing thinner than the minimum
 * dot, tone in the right order, and the right print size. Needs Chromium. Run: npm run test:render
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { halftone } from '../lib/halftone-cmd.mjs'
import { decodePng, readPrint } from '../lib/mockup.mjs'

const dir = mkdtempSync(join(tmpdir(), 'halftone-test-'))
let n = 0
const ok = (cond, what) => { n++; if (!cond) throw new Error(`FAIL: ${what}`); console.log(`  ok  ${what}`) }
const base = { widthInches: 3, ink: '#b01c2e', on: 'dark' }

try {
  const b = await chromium.launch(), page = await b.newPage({ viewport: { width: 600, height: 400 } })
  const shot = async (name, css) => { await page.setContent(`<body style="margin:0;${css}">`); await page.screenshot({ path: join(dir, name), omitBackground: true }) }
  // Ten grey steps, black at the left to white at the right.
  await shot('steps.png', `background:linear-gradient(90deg,${Array.from({ length: 10 }, (_, i) => { const v = Math.round(i / 9 * 255); return `rgb(${v},${v},${v}) ${i * 10}% ${i * 10 + 10}%` })})`)
  await shot('flat.png', 'background:#808080')
  await shot('clear.png', 'background:transparent')
  await b.close()

  const run = async (name, extra = {}) => {
    const out = join(dir, `${name}.png`)
    const made = await halftone(join(dir, 'steps.png'), out, { ...base, ...extra })
    const buf = readFileSync(out)
    return { made, print: readPrint(buf), ...decodePng(buf) }
  }
  const inkAt = (r, x, y) => x >= 0 && y >= 0 && x < r.width && y < r.height && r.px[(y * r.width + x) * 4 + 3] === 255
  const tint = (r, step) => {
    let ink = 0, all = 0
    for (let y = 60; y < r.height - 60; y++) for (let x = Math.round((step + 0.2) * r.width / 10); x < (step + 0.8) * r.width / 10; x++) { all++; ink += inkAt(r, x, y) }
    return ink / all
  }
  const [dark, light, fine] = await Promise.all([run('dark'), run('light', { on: 'light' }), run('fine', { lpi: 25, angle: 22.5, minDot: 0.015 })])

  ok(Math.abs(dark.print.inches - 3) < 0.001 && dark.width === 900, 'file records 3 in at 300 DPI')
  ok(Math.abs(dark.height / dark.width - 400 / 600) < 0.002, 'photo proportions hold')
  for (const [name, r, minDot] of [['default', dark, 0.02], ['fine screen', fine, 0.015]]) {
    const alphas = new Set(), colors = new Set()
    for (let i = 0; i < r.px.length; i += 4) { alphas.add(r.px[i + 3]); if (r.px[i + 3]) colors.add(r.px.readUIntBE(i, 3)) }
    ok([...alphas].sort().join() === '0,255', `${name}: every pixel is full ink or none`)
    ok(colors.size === 1 && colors.has(0xb01c2e), `${name}: exactly one ink color`)
    // Independent thickness check: every inked pixel must sit beside a solid block of ink that fits
    // inside the minimum dot. A line or crumb thinner than that has no such block.
    const d = Math.ceil(minDot * 300), half = Math.floor(d / Math.SQRT2 / 2), reach = Math.ceil(d / 2)
    const solid = new Uint8Array(r.width * r.height)
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
      let full = 1
      for (let j = -half; full && j <= half; j++) for (let i = -half; i <= half; i++) if (!inkAt(r, x + i, y + j)) { full = 0; break }
      solid[y * r.width + x] = full
    }
    let thin = 0
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
      if (!inkAt(r, x, y)) continue
      let held = false
      for (let j = -reach; !held && j <= reach; j++) for (let i = -reach; i <= reach; i++) {
        const q = x + i, w = y + j
        if (q >= 0 && w >= 0 && q < r.width && w < r.height && solid[w * r.width + q]) { held = true; break }
      }
      if (!held) thin++
    }
    ok(thin === 0, `${name}: no slivers or crumbs (${thin} thin pixels)`)
  }
  // Smallest isolated dot: measure connected ink in the lightest printed step.
  const lightest = [...Array(10).keys()].find((s) => tint(dark, s) > 0), spots = [], seen = new Uint8Array(dark.width * dark.height)
  for (let y = 40; y < dark.height - 40; y++) for (let x = Math.round((lightest + 0.25) * 90); x < (lightest + 0.75) * 90; x++) {
    if (!inkAt(dark, x, y) || seen[y * dark.width + x]) continue
    let l = x, r = x, t = y, bot = y; const todo = [[x, y]]; seen[y * dark.width + x] = 1
    while (todo.length) {
      const [i, j] = todo.pop(); l = Math.min(l, i); r = Math.max(r, i); t = Math.min(t, j); bot = Math.max(bot, j)
      for (const [q, w] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) if (inkAt(dark, q, w) && !seen[w * dark.width + q]) { seen[w * dark.width + q] = 1; todo.push([q, w]) }
    }
    spots.push(Math.min(r - l, bot - t) + 1)
  }
  ok(spots.length > 10 && Math.min(...spots) / 300 >= 0.02, `smallest of ${spots.length} dots is ${(Math.min(...spots) / 300).toFixed(3)} in`)

  const tints = [...Array(10).keys()].map((s) => tint(dark, s))
  ok(tints[0] === 0, 'black prints nothing on a dark garment')
  ok(tints[9] > 0.99, 'white prints solid on a dark garment')
  ok(tints.every((v, i) => !i || v > tints[i - 1]), `lighter tones print more ink (${tints.map((v) => Math.round(v * 100)).join(' ')}%)`)
  const flipped = [...Array(10).keys()].map((s) => tint(light, s))
  ok(flipped[9] === 0 && flipped[0] > 0.99, 'a light garment reverses it')

  for (const [src, extra, re, what] of [
    ['flat.png', {}, /one flat tone/, 'flat photo'], ['clear.png', {}, /transparent/, 'empty photo'],
    ['none.png', {}, /not found/, 'missing file'], ['steps.png', { lpi: 45 }, /too fine/, 'dots too fine to hold'],
  ]) {
    const out = join(dir, `no-${n}.png`)
    let err; try { await halftone(join(dir, src), out, { ...base, ...extra }) } catch (e) { err = e }
    ok(err && re.test(err.message) && !existsSync(out), `refuses ${what}: ${err?.message ?? 'was not refused'}`)
  }
  console.log(`halftone render: ${n} checks passed`)
} finally { rmSync(dir, { recursive: true, force: true }) }
