/**
 * `render-kit mockup <spec.json> --out-dir <dir>` puts real print files on a garment photo at true
 * size. `render-kit mockup prep <photo>` turns a photo of a white blank into a new garment.
 * Placement and refusals are in mockup.mjs; pixels are in mockup-page.mjs.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { placePrint, readPrint, validateSpec } from './mockup.mjs'
import { prepInPage, renderInPage } from './mockup-page.mjs'

const GARMENTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'mockup', 'garments')
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
export const dataUrl = (path) => `data:${MIME[extname(path).toLowerCase()] ?? 'image/png'};base64,${readFileSync(path).toString('base64')}`

export function printMockupHelp() {
  console.log(`
render-kit mockup — put real print files on a garment photo at true size

Usage:
  render-kit mockup <spec.json> --out-dir <dir> [--scale <N>]
  render-kit mockup prep <photo> --name <name> --collar-y <px> --out-dir <dir>

The spec format, the bundled garments and how to add one: templates/mockup/README.md
`)
}

function parse(args) {
  const opts = { file: null }
  const flags = { '--out-dir': 'outDir', '--scale': 'scale', '--name': 'name', '--collar-y': 'collarY' }
  for (let i = 0; i < args.length; i++) {
    if (flags[args[i]]) {
      if (args[i + 1] === undefined) throw new Error(`${args[i]} needs a value`)
      opts[flags[args[i]]] = args[++i]
    } else if (args[i].startsWith('-') || opts.file) throw new Error(`unknown mockup option: ${args[i]}`)
    else opts.file = args[i]
  }
  if (!opts.file) throw new Error('a file is required (see render-kit mockup --help)')
  if (!existsSync(opts.file)) throw new Error(`file not found: ${opts.file}`)
  if (!opts.outDir) throw new Error('--out-dir is required')
  return opts
}

export async function inPage(work) {
  const browser = await chromium.launch()
  try { return await work(await browser.newPage()) } finally { await browser.close() }
}

async function prep(args) {
  const opts = parse(args)
  const collarY = Number(opts.collarY)
  if (!/^[a-z0-9-]+$/.test(opts.name ?? '')) throw new Error('--name is required: lowercase letters, numbers and hyphens')
  if (!(collarY > 0)) throw new Error('--collar-y is required: the pixel row where the collar meets the body at the center')
  const { image, ...measured } = await inPage((page) => page.evaluate(prepInPage, { src: dataUrl(opts.file) }))
  mkdirSync(opts.outDir, { recursive: true })
  writeFileSync(join(opts.outDir, `${opts.name}.webp`), Buffer.from(image, 'base64'))
  const json = { image: `${opts.name}.webp`, ...measured, collarY }
  writeFileSync(join(opts.outDir, `${opts.name}.json`), `${JSON.stringify(json, null, 2)}\n`)
  console.log(`✓ ${opts.name}: chest ${json.chest.right - json.chest.left} px wide at row ${json.chest.y}`)
}

/** Place and render every mockup in a spec. Returns the placements for callers and tests. */
export async function renderMockups(spec, { specDir, outDir, scale = 2 }) {
  validateSpec(spec)
  if (!(scale >= 1 && scale <= 4)) throw new Error('--scale must be from 1 to 4')
  const from = (p) => (isAbsolute(p) ? p : resolve(specDir, p))
  const garmentFile = spec.garment.endsWith('.json') ? from(spec.garment) : join(GARMENTS, `${spec.garment}.json`)
  if (!existsSync(garmentFile)) throw new Error(`garment not found: ${garmentFile}`)
  const garment = JSON.parse(readFileSync(garmentFile, 'utf8'))
  const garmentSrc = dataUrl(join(dirname(garmentFile), garment.image))

  // Place everything first, so one bad entry stops the run before any file is written.
  const jobs = spec.mockups.map((m) => ({
    ...m,
    prints: m.prints.map((p) => {
      const file = from(p.art)
      if (!existsSync(file)) throw new Error(`${m.name}: print art not found: ${file}`)
      try {
        return { name: p.art, src: dataUrl(file), ...placePrint(garment, spec.chestInches, readPrint(readFileSync(file)), p) }
      } catch (e) { throw new Error(`${m.name}: ${e.message}`) }
    }),
  }))
  const rendered = await inPage(async (page) => {
    const out = []
    for (const job of jobs) {
      try {
        out.push(await page.evaluate(renderInPage, {
          garmentSrc, garment, scale, color: job.color, background: spec.background ?? '#f1efeb', prints: job.prints,
        }))
      } catch (e) { throw new Error(`${job.name}: ${e.message.replace(/^page\.evaluate: (Error: )?/, '').split('\n')[0]}`) }
    }
    return out
  })
  mkdirSync(outDir, { recursive: true })
  return jobs.map((job, i) => {
    const file = join(outDir, `${job.name}.png`)
    writeFileSync(file, Buffer.from(rendered[i], 'base64'))
    return { file, name: job.name, garment, scale, prints: job.prints.map(({ src, ...p }) => p) }
  })
}

export async function runMockup(args) {
  if (!args.length || args.includes('--help')) { printMockupHelp(); return }
  if (args[0] === 'prep') { await prep(args.slice(1)); return }
  const opts = parse(args)
  const spec = JSON.parse(readFileSync(opts.file, 'utf8'))
  const done = await renderMockups(spec, { specDir: dirname(resolve(opts.file)), outDir: opts.outDir, scale: Number(opts.scale ?? 2) })
  for (const m of done) {
    console.log(`✓ ${m.file}`)
    for (const p of m.prints) {
      console.log(`    ${p.widthInches.toFixed(2)} x ${p.heightInches.toFixed(2)} in on a ${spec.chestInches} in chest — ${p.name}`)
      for (const n of p.notes) console.log(`    ! ${n}`)
    }
  }
}
