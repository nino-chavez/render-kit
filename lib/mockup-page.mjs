/**
 * Browser half of `render-kit mockup`. These functions are serialized into a Playwright page, so
 * each one is self-contained: no imports and no outer variables.
 */

/** Cut a white garment off a green background and measure it. */
export async function prepInPage({ src }) {
  const img = new Image(); img.src = src; await img.decode()
  const W = img.naturalWidth, H = img.naturalHeight
  const c = new OffscreenCanvas(W, H), x = c.getContext('2d')
  x.drawImage(img, 0, 0)
  const d = x.getImageData(0, 0, W, H), p = d.data
  const sat = (i) => (p[i + 1] ? Math.max(0, p[i + 1] - Math.max(p[i], p[i + 2])) / p[i + 1] : 0)
  const corners = [0, W - 1, (H - 1) * W, H * W - 1].map((k) => sat(k * 4)).sort((a, b) => a - b)
  if (corners[0] < 0.3) throw new Error('the background is not green in every corner')
  const bg = corners[1], alpha = new Float32Array(W * H)
  for (let k = 0; k < W * H; k++) alpha[k] = 1 - Math.min(1, Math.max(0, (sat(k * 4) / bg - 0.12) / 0.3))

  // Keep only the largest connected shape, so stray specks never print.
  const label = new Int32Array(W * H), stack = []
  let best = 0, bestN = 0, id = 0
  for (let s = 0; s < W * H; s++) {
    if (label[s] || alpha[s] < 0.5) continue
    let n = 0; label[s] = ++id; stack.push(s)
    while (stack.length) {
      const k = stack.pop(), kx = k % W; n++
      for (const q of [kx ? k - 1 : -1, kx < W - 1 ? k + 1 : -1, k - W, k + W]) {
        if (q >= 0 && q < W * H && !label[q] && alpha[q] >= 0.5) { label[q] = id; stack.push(q) }
      }
    }
    if (n > bestN) { bestN = n; best = id }
  }
  const near = (k) => { for (const o of [0, 1, -1, W, -W]) if (label[k + o] === best) return true; return false }
  let top = H, bottom = 0, left = W, right = 0
  for (let k = 0; k < W * H; k++) {
    // Red and blue only: green carries the background's spill.
    const v = (p[k * 4] + p[k * 4 + 2]) / 2, a = near(k) ? alpha[k] : 0
    p[k * 4] = p[k * 4 + 1] = p[k * 4 + 2] = v; p[k * 4 + 3] = Math.round(a * 255)
    if (label[k] === best) {
      const kx = k % W, ky = (k - kx) / W
      top = Math.min(top, ky); bottom = Math.max(bottom, ky); left = Math.min(left, kx); right = Math.max(right, kx)
    }
  }
  if (!top || !left || right === W - 1 || bottom === H - 1) throw new Error('the garment touches the edge of the photo')
  x.putImageData(d, 0, 0)

  // Walk up from the hem. The body's width is steady until the sleeves join it at the armpits.
  const span = (y, cx) => {
    let l = cx, r = cx
    while (l > 0 && label[y * W + l - 1] === best) l--
    while (r < W - 1 && label[y * W + r + 1] === best) r++
    return [l, r]
  }
  const mid = Math.round((left + right) / 2), low = bottom - Math.round((bottom - top) * 0.25)
  const [bl, br] = span(low, mid), bodyW = br - bl
  let armpit = low
  while (armpit > top) { const [l, r] = span(armpit, mid); if (r - l > bodyW * 1.12) break; armpit-- }
  const chestY = armpit + Math.round(bodyW / 22) // about one inch below the armpit
  const [cl, cr] = span(chestY, mid)
  const blob = await c.convertToBlob({ type: 'image/webp', quality: 0.94 })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''; for (const b of bytes) bin += String.fromCharCode(b)
  return { image: btoa(bin), width: W, height: H, chest: { y: chestY, left: cl, right: cr + 1 }, centerX: (cl + cr + 1) / 2 }
}

/** Color the garment, lay the prints on it, and return a PNG. */
export async function renderInPage({ garmentSrc, garment, scale, color, background, prints }) {
  const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i }
  const W = Math.round(garment.width * scale), H = Math.round(garment.height * scale), N = W * H
  const canvas = () => { const c = new OffscreenCanvas(W, H), x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; return [c, x] }
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  const photo = await load(garmentSrc)
  const [gc, gx] = canvas()
  gx.drawImage(photo, 0, 0, W, H)
  const gd = gx.getImageData(0, 0, W, H).data

  // Shade: 1.0 is the middle tone of the chest, so flat cloth shows the exact color asked for.
  const { chest } = garment, sample = []
  const y0 = Math.round(chest.y * scale), y1 = Math.round((chest.y + (chest.right - chest.left) * 0.5) * scale)
  for (let y = y0; y < Math.min(H, y1); y += 3) for (let x = Math.round(chest.left * scale); x < chest.right * scale; x += 3) {
    if (gd[(y * W + x) * 4 + 3] > 250) sample.push(gd[(y * W + x) * 4])
  }
  sample.sort((a, b) => a - b)
  const middle = sample[sample.length >> 1]
  const shade = new Float32Array(N)
  for (let k = 0; k < N; k++) shade[k] = gd[k * 4 + 3] ? gd[k * 4] / middle : 1

  // Folds: the shade with the weave blurred away. Its slope bends the print.
  const blur = (src, r) => {
    const tmp = new Float32Array(N), out = new Float32Array(N)
    for (let y = 0; y < H; y++) { let s = 0; for (let x = -r; x <= r; x++) s += src[y * W + Math.min(W - 1, Math.max(0, x))]
      for (let x = 0; x < W; x++) { tmp[y * W + x] = s / (2 * r + 1); s += src[y * W + Math.min(W - 1, x + r + 1)] - src[y * W + Math.max(0, x - r)] } }
    for (let x = 0; x < W; x++) { let s = 0; for (let y = -r; y <= r; y++) s += tmp[Math.min(H - 1, Math.max(0, y)) * W + x]
      for (let y = 0; y < H; y++) { out[y * W + x] = s / (2 * r + 1); s += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x] } }
    return out
  }
  const r = Math.max(1, Math.round(garment.width * scale * 0.005))
  const folds = blur(blur(shade, r), r)

  const [ac, ax] = canvas()
  for (const pr of prints) {
    // Refuse a print that hangs off the cloth: a real press cannot do that, so the picture must not.
    const [oc, ox] = canvas()
    ox.drawImage(await load(pr.src), pr.x * scale, pr.y * scale, pr.w * scale, pr.h * scale)
    const o = ox.getImageData(0, 0, W, H).data
    let ink = 0, off = 0
    for (let k = 0; k < N; k++) if (o[k * 4 + 3] > 127) { ink++; if (gd[k * 4 + 3] < 128) off++ }
    if (!ink) throw new Error(`${pr.name} has no visible artwork on the garment`)
    const beyond = pr.x < 0 || pr.y < 0 || pr.x + pr.w > garment.width || pr.y + pr.h > garment.height
    if (off || beyond) throw new Error(`${pr.name} runs off the garment`)
    ax.drawImage(oc, 0, 0)
  }
  const art = ax.getImageData(0, 0, W, H).data

  const [out, x] = canvas()
  x.fillStyle = background; x.fillRect(0, 0, W, H)
  const u = garment.width * scale / 100
  for (const [dy, b, a] of [[0.25, 0.5, 0.28], [1.1, 2.6, 0.2]]) {
    x.save(); x.shadowColor = `rgba(20,16,12,${a})`; x.shadowBlur = b * u; x.shadowOffsetX = dy * u * 0.5; x.shadowOffsetY = dy * u
    x.drawImage(gc, 0, 0); x.restore()
  }
  const [bc, bx] = canvas(), body = bx.createImageData(W, H), q = body.data
  const base = rgb(color), lum = (0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2]) / 255
  // White cloth bounces light into its own folds; dark cloth does not. So dark colors need deeper
  // folds, plus a little sheen, or they turn into a flat silhouette.
  const depth = 1.3 + 0.9 * (1 - lum), sheen = 110 * (1 - lum) ** 2
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), bend = garment.width * scale * 0.05
  for (let k = 0; k < N; k++) {
    const a = gd[k * 4 + 3]
    if (!a) continue
    const s = shade[k], cloth = s ** depth, lift = sheen * (s > 1 ? s - 1 : (s - 1) * 0.25)
    for (let i = 0; i < 3; i++) q[k * 4 + i] = base[i] * cloth + lift
    q[k * 4 + 3] = a
    const px = k % W, py = (k - px) / W
    if (px < 2 || py < 2 || px > W - 3 || py > H - 3) continue
    const lim = garment.width * scale * 0.0025
    const sx = px + clamp((folds[k + 2] - folds[k - 2]) * bend, -lim, lim)
    const sy = py + clamp((folds[k + 2 * W] - folds[k - 2 * W]) * bend, -lim, lim)
    const ix = clamp(Math.floor(sx), 0, W - 2), iy = clamp(Math.floor(sy), 0, H - 2), fx = sx - ix, fy = sy - iy
    let A = 0; const C = [0, 0, 0]
    for (const [ox, oy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const j = ((iy + oy) * W + ix + ox) * 4, wa = w * art[j + 3] / 255
      A += wa; for (let i = 0; i < 3; i++) C[i] += art[j + i] * wa
    }
    if (A <= 0.003) continue
    // The film hides the weave but still follows the folds, and dark ink picks up a little sheen.
    const f = folds[k] * 0.75 + s * 0.25
    for (let i = 0; i < 3; i++) {
      const v = C[i] / A, ink = v * f + 40 * (1 - v / 255) * (f - 1)
      q[k * 4 + i] = q[k * 4 + i] * (1 - A) + ink * A
    }
  }
  bx.putImageData(body, 0, 0)
  x.drawImage(bc, 0, 0)
  const bytes = new Uint8Array(await (await out.convertToBlob({ type: 'image/png' })).arrayBuffer())
  let bin = ''; for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(bin)
}
