/**
 * `render-kit halftone <photo>` turns a photo into one-ink dots for a transfer. Every pixel is
 * either full ink or nothing, and no inked spot is thinner than the minimum dot.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DPI, planScreen, stampDpi } from './halftone.mjs'
import { dataUrl, inPage } from './mockup-cmd.mjs'

export function printHalftoneHelp() {
  console.log(`
render-kit halftone — turn a photo into one-ink dots for DTF

Usage:
  render-kit halftone <photo> --width-in <inches> --ink <#hex> --on <dark|light> --out <file.png>

Options:
  --width-in   Print width in inches. The file is written at ${DPI} DPI
  --ink        Ink color, as hex
  --on         Garment tone. dark: ink prints the bright parts. light: ink prints the dark parts
  --lpi        Dots per inch along a row (default 20). Lower is coarser and bolder
  --angle      Angle of the dot rows in degrees (default 45)
  --min-dot    Smallest inked spot in inches (default 0.02)
  --gamma      Above 1 prints less ink in the midtones, below 1 prints more (default 1)
  --cutoff     Tones needing less ink than this stay bare, from 0.02 to 0.9 (default 0.1).
               Raise it to clear speckle out of a dark background

Details and limits: docs/halftone.md
`)
}

/** Runs in the browser page, so it must not use anything outside itself. */
async function halftoneInPage({ src, cell, radius, floor, angle, gamma, cutoff, ink, on, width: W }) {
  const img = new Image(); img.src = src; await img.decode()
  const H = Math.round(W * img.naturalHeight / img.naturalWidth), N = W * H
  if (H > 18000 || N > 60e6) throw new Error('the print would be too large; use a smaller width or crop the photo')
  const c = new OffscreenCanvas(W, H), x = c.getContext('2d', { willReadFrequently: true })
  x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, W, H)
  const d = x.getImageData(0, 0, W, H), p = d.data

  // Tone: how much ink each spot wants, stretched so the photo uses the whole range.
  const tone = new Float32Array(N), hist = new Uint32Array(256)
  let seen = 0
  for (let k = 0; k < N; k++) {
    const y = 0.2126 * p[k * 4] + 0.7152 * p[k * 4 + 1] + 0.0722 * p[k * 4 + 2]
    tone[k] = on === 'dark' ? y : 255 - y
    if (p[k * 4 + 3] > 127) { hist[Math.round(tone[k])]++; seen++ }
  }
  if (!seen) throw new Error('the photo is completely transparent')
  const at = (q) => { let s = 0; for (let i = 0; i < 256; i++) { s += hist[i]; if (s >= q * seen) return i } return 255 }
  const lo = at(0.02), hi = at(0.98)
  if (hi - lo < 8) throw new Error('the photo is one flat tone, so there is nothing to turn into dots')

  // Rank the round-dot pattern so that a 30% tone inks 30% of the area.
  const rad = angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad), f = 2 * Math.PI / cell
  const spot = (u, v) => 0.5 - 0.25 * (Math.cos(f * u) + Math.cos(f * v))
  const ranks = []
  for (let i = 0; i < 200; i++) for (let j = 0; j < 200; j++) ranks.push(spot((i + 0.5) / 200 * cell, (j + 0.5) / 200 * cell))
  ranks.sort((a, b) => a - b)
  const rank = new Float32Array(1025)
  for (let i = 0, j = 0; i <= 1024; i++) { while (j < ranks.length && ranks[j] < i / 1024) j++; rank[i] = j / ranks.length }

  const dots = new Uint8Array(N)
  for (let k = 0; k < N; k++) {
    if (p[k * 4 + 3] < 128) continue
    const t = Math.min(1, Math.max(0, (tone[k] - lo) / (hi - lo))) ** gamma
    if (t < cutoff) continue // bare garment, rather than dots too small to hold
    const kx = k % W, ky = (k - kx) / W
    if (rank[Math.round(spot(kx * cos + ky * sin, ky * cos - kx * sin) * 1024)] < floor + t * (1 - floor)) dots[k] = 1
  }

  // Keep only ink that a disc of the minimum size fits inside. Slivers and crumbs go.
  const disc = []
  for (let j = -radius; j <= radius; j++) for (let i = -radius; i <= radius; i++) if (i * i + j * j <= (radius + 0.3) ** 2) disc.push(j * W + i)
  const keep = new Uint8Array(N)
  let inked = 0
  for (let y = radius; y < H - radius; y++) for (let q = radius; q < W - radius; q++) {
    const k = y * W + q
    if (dots[k] && disc.every((o) => dots[k + o])) for (const o of disc) keep[k + o] = 1
  }
  const rgb = [1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16))
  for (let k = 0; k < N; k++) {
    p[k * 4] = rgb[0]; p[k * 4 + 1] = rgb[1]; p[k * 4 + 2] = rgb[2]; p[k * 4 + 3] = keep[k] ? 255 : 0
    inked += keep[k]
  }
  if (!inked) throw new Error('no ink is left; try a lower --gamma or the other --on value')
  x.putImageData(d, 0, 0)
  const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
  let bin = ''; for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return { png: btoa(bin), height: H, coverage: inked / N, sourceWidth: img.naturalWidth }
}

export async function halftone(file, out, options) {
  const screen = planScreen(options)
  if (!existsSync(file)) throw new Error(`file not found: ${file}`)
  let made
  try { made = await inPage((page) => page.evaluate(halftoneInPage, { src: dataUrl(file), ...screen })) } catch (e) {
    throw new Error(e.message.replace(/^page\.evaluate: (Error: )?/, '').split('\n')[0])
  }
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, stampDpi(Buffer.from(made.png, 'base64')))
  const notes = []
  const perDot = made.sourceWidth / (screen.width / screen.cell)
  if (perDot < 1.5) notes.push(`the photo is small for this width (${perDot.toFixed(1)} pixels per dot), so detail will be soft`)
  return { widthInches: screen.width / DPI, heightInches: made.height / DPI, coverage: made.coverage, notes }
}

export async function runHalftone(args) {
  if (!args.length || args.includes('--help')) { printHalftoneHelp(); return }
  const numbers = { '--width-in': 'widthInches', '--lpi': 'lpi', '--angle': 'angle', '--min-dot': 'minDot', '--gamma': 'gamma', '--cutoff': 'cutoff' }
  const words = { '--ink': 'ink', '--on': 'on', '--out': 'out' }
  const opts = {}
  let file
  for (let i = 0; i < args.length; i++) {
    const key = numbers[args[i]] ?? words[args[i]]
    if (key) {
      const value = args[i + 1]
      if (value === undefined) throw new Error(`${args[i]} needs a value`)
      opts[key] = numbers[args[i]] ? Number(value) : value
      i++
    } else if (args[i].startsWith('-') || file) throw new Error(`unknown halftone option: ${args[i]}`)
    else file = args[i]
  }
  if (!file) throw new Error('a photo is required')
  if (!opts.out?.toLowerCase().endsWith('.png')) throw new Error('--out must be a .png file')
  const { out, ...options } = opts
  const made = await halftone(file, out, options)
  console.log(`✓ ${out}\n    ${made.widthInches.toFixed(2)} x ${made.heightInches.toFixed(2)} in, ${Math.round(made.coverage * 100)}% ink`)
  for (const n of made.notes) console.log(`    ! ${n}`)
}
