import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(), 'rk-video-render-test-'))
const bin = resolve('bin/render-kit.mjs')
const run = (cmd, args) => {
  const result = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 })
  if (result.error) throw result.error
  return result
}
try {
  const stills = join(dir, 'stills')
  mkdirSync(stills)
  // Generate a valid image without relying on any checked-in fixture.
  const image = run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x36', '-frames:v', '1', '-threads', '1', join(stills, 'good.png')])
  assert.equal(image.status, 0, image.stderr)
  writeFileSync(join(stills, 'corrupt.png'), 'not a PNG')
  const manifest = join(dir, 'manifest.json')
  const template = join(dir, 'template.html')
  const out = join(dir, 'out.mp4')
  const body = (extra = '', seek = '') => `<!doctype html><html><head></head><body><img id="still"><script>
    document.querySelector('#still').src = RENDER_DATA.frame; ${extra}
    window.__seek = p => { ${seek} }; window.__ready = Promise.resolve();
    </script></body></html>`
  // `cause` is the text a failure must report: without it, any crash would pass as a caught defect.
  const runCase = (name, frames, html, cause = null) => {
    const success = cause === null
    for (const file of ['out.mp4', 'out.timeline.json', 'out.sheet.png']) rmSync(join(dir, file), { force: true })
    writeFileSync(manifest, JSON.stringify({ label: 'stills', width: 64, height: 36,
      steps: frames.map(frame => ({ frame, caption: 'Test' })) }))
    writeFileSync(template, html)
    const result = run(process.execPath, [bin, 'walkthrough', manifest, '--emit', 'video', '--out', out,
      '--fps', '2', '--template', template])
    assert.equal(result.status === 0, success, `${name}: ${result.stdout}\n${result.stderr}`)
    assert.equal(existsSync(out), success, `${name}: mp4`)
    assert.ok(!readdirSync(dir).some(x => x.startsWith('_rk_video_tmp_')), `${name}: temp dir remains`)
    if (!success) {
      assert.ok(!existsSync(join(dir, 'out.timeline.json')) && !existsSync(join(dir, 'out.sheet.png')), `${name}: sidecar exists`)
    }
    if (cause) assert.ok(result.stderr.includes(cause), `${name}: expected "${cause}" in: ${result.stderr}`)
    console.log(`✓ ${name}`)
  }
  runCase('good two-step render', ['good.png', 'good.png'], body())
  const video = run('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'json', out])
  assert.equal(Number(JSON.parse(video.stdout).streams[0].nb_read_frames), 10)
  const sheet = run('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', join(dir, 'out.sheet.png')])
  assert.deepEqual(JSON.parse(sheet.stdout).streams[0], { width: 136, height: 36 })
  assert.ok(existsSync(join(dir, 'out.timeline.json')))
  runCase('missing still', ['missing.png'], body(), 'step 1: missing.png')
  runCase('corrupt still', ['corrupt.png'], body(), 'step 1 (corrupt.png): image did not decode')
  runCase('script error at load', ['good.png'], body('throw new Error("load failure");'), 'page error: load failure')
  runCase('script error in seek', ['good.png'], body('', 'throw new Error("seek failure");'), 'seek failure')
  runCase('missing template image', ['good.png'], body("document.body.insertAdjacentHTML('beforeend', '<img src=missing.png>');"), 'request failed: ')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
