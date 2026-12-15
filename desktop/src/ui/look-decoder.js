'use strict';
// Web Worker that decodes an uploaded logo image off the main thread and draws the PNG variants.
// Messages in:  { id, op: 'decode', buffer }            -> { id, ok, width, height, hasAlpha, type, preview }
//               { id, op: 'render', params, sizes }       -> { id, ok, variants: { 32: dataUrl, ... } }
//               { id, op: 'drop' }                        -> frees the decoded image
// Every failure answers { id, ok: false, error }. The page keeps its old logo until a render
// succeeds and the person presses Apply, so nothing is ever applied halfway.
/* global importScripts, LookCheck, OffscreenCanvas, FileReaderSync */
importScripts('look-check.js');

let current = null; // { bitmap, width, height, hasAlpha }

const fail = (id, error) => self.postMessage({ id, ok: false, error });

async function decode(id, buffer) {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return fail(id, 'This browser cannot decode images in the background.');
  const bytes = new Uint8Array(buffer);
  const check = LookCheck.checkImage(bytes);
  if (!check.ok) return fail(id, check.error);
  let bitmap;
  try { bitmap = await createImageBitmap(new Blob([bytes], { type: check.mime })); } catch (e) { return fail(id, `The image could not be decoded: ${(e && e.message) || 'unknown error'}.`); }
  if (bitmap.width !== check.width || bitmap.height !== check.height) {
    const msg = LookCheck.checkSize(bitmap.width, bitmap.height);
    if (msg) { bitmap.close(); return fail(id, msg); }
  }
  // Look for real transparency on a copy no larger than 1024 px.
  let hasAlpha = false;
  if (check.hasAlpha) {
    const k = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * k)); const h = Math.max(1, Math.round(bitmap.height * k));
    const c = new OffscreenCanvas(w, h); const ctx = c.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    for (let i = 3; i < px.length; i += 4) if (px[i] < 255) { hasAlpha = true; break; }
  }
  if (current) current.bitmap.close();
  current = { bitmap, width: bitmap.width, height: bitmap.height, hasAlpha };
  const pk = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
  const preview = await createImageBitmap(bitmap, { resizeWidth: Math.max(1, Math.round(bitmap.width * pk)), resizeHeight: Math.max(1, Math.round(bitmap.height * pk)), resizeQuality: 'high' });
  self.postMessage({ id, ok: true, width: bitmap.width, height: bitmap.height, hasAlpha, type: check.type, preview }, [preview]);
}

async function render(id, params, sizes) {
  if (!current) return fail(id, 'There is no decoded image to draw.');
  const variants = {};
  for (const size of sizes || LookCheck.LOGO_SIZES) {
    const g = LookCheck.layout(current.width, current.height, size, params);
    const c = new OffscreenCanvas(size, size); const ctx = c.getContext('2d');
    if (params.background && params.background !== 'transparent') { ctx.fillStyle = params.background; ctx.fillRect(0, 0, size, size); }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const rw = Math.max(1, Math.round(g.dw)); const rh = Math.max(1, Math.round(g.dh));
    if (rw * rh <= 40e6 && (rw < current.width || rh < current.height)) {
      // Step down with a high quality resize first so small sizes do not shimmer.
      const scaled = await createImageBitmap(current.bitmap, { resizeWidth: rw, resizeHeight: rh, resizeQuality: 'high' });
      ctx.drawImage(scaled, g.dx, g.dy, g.dw, g.dh);
      scaled.close();
    } else ctx.drawImage(current.bitmap, g.dx, g.dy, g.dw, g.dh);
    const blob = await c.convertToBlob({ type: 'image/png' });
    variants[size] = new FileReaderSync().readAsDataURL(blob);
  }
  self.postMessage({ id, ok: true, variants });
}

self.onmessage = async (e) => {
  const { id, op } = e.data || {};
  try {
    if (op === 'decode') await decode(id, e.data.buffer);
    else if (op === 'render') await render(id, e.data.params || {}, e.data.sizes);
    else if (op === 'drop') { if (current) current.bitmap.close(); current = null; self.postMessage({ id, ok: true }); }
    else fail(id, `Unknown request "${op}".`);
  } catch (err) { fail(id, `The image could not be processed: ${(err && err.message) || err}.`); }
};
