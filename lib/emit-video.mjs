/**
 * video emitter — motion over the captured stills, no live app, no HyperFrames.
 *
 * The mechanism is the same one HyperFrames uses and that any deterministic renderer can:
 * author a composition whose timeline is a pure function of a normalized progress `p`, then
 * a real headless browser SEEKS that timeline to N points per second and screenshots each —
 * so every frame is an exact, reproducible state, never a live recording. The frames are
 * ffmpeg-encoded into an mp4.
 *
 * One clip per step (hard cuts, matching the demo-reel pipeline this supersedes); the motion
 * WITHIN each step — a legible push toward the target, a spotlight dim, a caption reveal, a
 * click ripple — is what carries it. Silent by design: narration is the marketing-video lane.
 *
 * Writes a timeline and a contact sheet beside the mp4. Page failures stop the render.
 */
import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync, rmSync, mkdtempSync, copyFileSync, renameSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { hotspotToMotion, hotspotToCanvas, motionForCanvas } from './hotspot-motion.mjs'
import { planTimeline, captionInForFrames } from './video-timeline.mjs'
import { readTokens, applyTokens } from './tokens.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TEMPLATE = join(HERE, '..', 'templates', 'walkthrough', 'motion.html')
const PORTRAIT_TEMPLATE = join(HERE, '..', 'templates', 'walkthrough', 'motion-portrait.html')

/** `out/name.mp4` → `out/name.timeline.json`, beside the video it describes. */
export function timelinePathFor(out) {
  return out.replace(/\.[^./\\]+$/, '') + '.timeline.json'
}

/** Dimensions for the contact sheet; tiles retain the canvas aspect ratio. */
export function sheetLayout(count, width, height) {
  const columns = Math.min(5, count)
  const rows = Math.ceil(count / columns)
  const tileWidth = Math.min(width, height > width ? 240 : 320)
  const tileHeight = Math.max(1, Math.round(tileWidth * height / width))
  const gap = 8
  return { columns, rows, tileWidth, tileHeight, gap,
    width: columns * tileWidth + (columns - 1) * gap,
    height: rows * tileHeight + (rows - 1) * gap }
}

/**
 * @param {ReturnType<import('./manifest.mjs').loadManifest>} manifest
 * @param {{ out:string, fps?:number, scale?:number, canvasW?:number, canvasH?:number }} opts
 */
export async function emitVideo(manifest, opts) {
  const out = opts.out
  const fps = opts.fps || 30
  const scale = opts.scale || 1
  const canvasW = opts.canvasW || manifest.width
  const canvasH = opts.canvasH || manifest.height

  if (!hasFfmpeg()) {
    throw new Error('ffmpeg not found on PATH — required to encode the video (brew install ffmpeg)')
  }

  // An app may supply its own motion template (brand type, caption layout) as long as it
  // keeps the same seek interface: reads window.RENDER_DATA, exposes window.__seek(p) and
  // window.__ready. Default is the shared templates/walkthrough/motion.html.
  // `--template portrait` selects the stock phone-tutorial look by name; anything else is
  // still treated as a path, so the default (no --template, no --tokens) code path is
  // byte-for-byte unchanged.
  const templatePath = opts.template === 'portrait' ? PORTRAIT_TEMPLATE : (opts.template || TEMPLATE)
  let template = readFileSync(templatePath, 'utf8')
  if (opts.tokens) {
    template = applyTokens(template, readTokens(opts.tokens), templatePath)
  }
  // Timing is planned once, up front: the frame loop renders it and the sidecar records it.
  const timeline = planTimeline(manifest.steps, fps)
  mkdirSync(dirname(out), { recursive: true })
  const tmpDir = mkdtempSync(join(dirname(out), '_rk_video_tmp_'))
  const framesDir = join(tmpDir, 'frames')
  mkdirSync(framesDir, { recursive: true })

  let browser
  let frameNo = 0
  try {
    browser = await chromium.launch()
    const page = await browser.newPage({
      viewport: { width: canvasW, height: canvasH },
      deviceScaleFactor: scale,
    })

    for (let si = 0; si < manifest.steps.length; si++) {
      const step = manifest.steps[si]
      const totalFrames = timeline.steps[si].frames
      const problems = []
      const onPageError = (err) => problems.push(`page error: ${err.message}`)
      const onRequestFailed = (request) => problems.push(`request failed: ${request.url()} (${request.failure()?.errorText || 'unknown'})`)
      const onResponse = (response) => { if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${response.url()}`) }
      page.on('pageerror', onPageError)
      page.on('requestfailed', onRequestFailed)
      page.on('response', onResponse)
      const checkPage = async () => {
        const broken = await page.evaluate(() => Array.from(document.images)
          .filter((img) => img.getAttribute('src') && img.complete && img.naturalWidth === 0)
          .map((img) => `image did not decode: ${img.src}`))
        problems.push(...broken)
        if (problems.length) throw new Error(`step ${si + 1} (${step.frame}): ${[...new Set(problems)].join('; ')}`)
      }
      const frameSize = { width: manifest.width, height: manifest.height }
      const canvasSize = { width: canvasW, height: canvasH }
      // `motion` stays in logical percent: right for a template that fits the still into a box of
      // the still's own aspect (motion-portrait.html) and for existing custom templates.
      // `coverMotion` / `hotspotCanvas` are for a template whose still fills the whole canvas with
      // object-fit: cover (motion.html), where a differing aspect crops and shifts the target.
      const motion = hotspotToMotion(step.hotspot, step.kind, frameSize)
      const coverMotion = motionForCanvas(step.hotspot, step.kind, frameSize, canvasSize)
      const hotspotCanvas = hotspotToCanvas(step.hotspot, frameSize, canvasSize)
      const stillUrl = pathToFileURL(join(manifest.srcDir, step.frame)).href
      const stepData = {
        frame: stillUrl,
        caption: step.caption,
        captionIn: captionInForFrames(timeline.steps[si].frames, fps),
        hotspot: step.hotspot,
        motion,
        coverMotion,
        hotspotCanvas,
        width: manifest.width,
        height: manifest.height,
        canvasW,
        canvasH,
        // For templates that show progress or a title; the default template ignores them.
        stepIndex: si,
        stepCount: manifest.steps.length,
        title: manifest.title,
      }

      const html = template.replace(
        '</head>',
        `<script>window.RENDER_DATA = ${JSON.stringify(stepData)};</script></head>`
      )
      const tmpHtml = join(tmpDir, `step-${si}.html`)
      writeFileSync(tmpHtml, html)

      try {
        await page.goto(pathToFileURL(tmpHtml).href, { waitUntil: 'networkidle' })
        await page.evaluate(() => window.__ready)
        await checkPage()

        for (let f = 0; f < totalFrames; f++) {
          const p = totalFrames === 1 ? 1 : f / (totalFrames - 1)
          await page.evaluate((prog) => window.__seek(prog), p)
          await page.screenshot({
            path: join(framesDir, String(frameNo).padStart(6, '0') + '.png'),
            clip: { x: 0, y: 0, width: canvasW, height: canvasH },
          })
          frameNo++
        }
        await checkPage()
      } catch (err) {
        if (err.message.startsWith(`step ${si + 1} (`)) throw err
        throw new Error(`step ${si + 1} (${step.frame}): ${[...new Set([...problems, err.message])].join('; ')}`)
      } finally {
        page.off('pageerror', onPageError)
        page.off('requestfailed', onRequestFailed)
        page.off('response', onResponse)
      }
      // eslint-disable-next-line no-console
      console.log(`  step ${si + 1}/${manifest.steps.length} — ${totalFrames} frames (${step.kind})`)
    }
    await page.close()
    if (frameNo !== timeline.frames) {
      throw new Error(`rendered ${frameNo} frames but the timeline planned ${timeline.frames}`)
    }

    const sheetFrames = join(tmpDir, 'sheet-frames')
    mkdirSync(sheetFrames)
    for (const step of timeline.steps) {
      copyFileSync(join(framesDir, String(step.startFrame + step.frames - 1).padStart(6, '0') + '.png'),
        join(sheetFrames, String(step.step - 1).padStart(6, '0') + '.png'))
    }
    // Gray gaps and empty cells, so a black tile always means a black frame.
    const layout = sheetLayout(manifest.steps.length, canvasW, canvasH)
    const tempSheet = join(tmpDir, 'sheet.png')
    execFileSync('ffmpeg', ['-y', '-framerate', '1', '-i', join(sheetFrames, '%06d.png'),
      '-vf', `scale=${layout.tileWidth}:${layout.tileHeight},tile=${layout.columns}x${layout.rows}:padding=${layout.gap}:margin=0:color=gray`,
      '-frames:v', '1', '-update', '1', tempSheet], { stdio: ['ignore', 'ignore', 'inherit'] })
    const tempVideo = join(tmpDir, 'video.mp4')
    execFileSync('ffmpeg', ['-y', '-framerate', String(fps), '-i', join(framesDir, '%06d.png'),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tempVideo],
      { stdio: ['ignore', 'ignore', 'inherit'] })
    const timelinePath = timelinePathFor(out)
    const sheet = out.replace(/\.[^./\\]+$/, '') + '.sheet.png'
    renameSync(tempVideo, out)
    renameSync(tempSheet, sheet)
    writeFileSync(timelinePath, JSON.stringify({
      label: manifest.label, title: manifest.title, video: basename(out),
      canvas: { width: canvasW, height: canvasH }, ...timeline,
    }, null, 2) + '\n')
    return { out, timeline: timelinePath, sheet, frames: frameNo, seconds: (frameNo / fps).toFixed(1), steps: manifest.steps.length }
  } finally {
    try { if (browser) await browser.close() } finally { rmSync(tmpDir, { recursive: true, force: true }) }
  }
}

// node lib/emit-video.mjs --selftest
if (process.argv[1]?.endsWith('emit-video.mjs') && process.argv.includes('--selftest')) {
  for (const [w, h] of [[1920, 1080], [1080, 1920]]) {
    for (const count of [1, 5, 6, 17]) {
      const l = sheetLayout(count, w, h)
      if (l.columns !== Math.min(5, count) || l.rows !== Math.ceil(count / 5) ||
          l.tileWidth !== (w > h ? 320 : 240) || l.width !== l.columns * l.tileWidth + (l.columns - 1) * l.gap ||
          l.height !== l.rows * l.tileHeight + (l.rows - 1) * l.gap || Math.abs(l.tileHeight / l.tileWidth - h / w) > 1 / l.tileWidth) {
        throw new Error(`bad sheet layout: ${count}, ${w}x${h}`)
      }
      console.log(`✓ sheet layout ${count} steps at ${w}x${h}`)
    }
  }
}

function hasFfmpeg() {
  const r = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' })
  return r.status === 0
}
