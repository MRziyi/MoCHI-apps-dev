/**
 * Circle photos: one optional picture on a circle, chosen by the host.
 * Shared rules (limits, magic-byte sniff, alt text) run in the browser and on the server.
 * prepareCirclePhoto is browser-only: it resizes on a canvas (max 1024px) and re-encodes
 * JPEG or WebP, which drops EXIF and GPS.
 */
import { containsContact } from './ribbons.js';

export const PHOTO_MAX_EDGE = 1024;
export const PHOTO_MAX_BYTES = 400 * 1024;
export const PHOTO_ALT_MAX = 80;

const clean = (v) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f<>]/g, '').replace(/[ \t]+/g, ' ').trim();

/** Sniff JPEG / PNG / WebP from the first bytes. Anything else (GIF, SVG, HTML) is rejected. */
export function sniffImage(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

/** Short alt text: caller-supplied, else the circle title, else "Circle photo". */
export function normalizePhotoAlt(input, title = '') {
  let alt = clean(input);
  if (containsContact(alt)) return { error: 'The description cannot contain an email address or phone number.', field: 'alt' };
  if (!alt) alt = clean(title);
  if ([...alt].length > PHOTO_ALT_MAX) alt = [...alt].slice(0, PHOTO_ALT_MAX).join('').trim();
  if (!alt) alt = 'Circle photo';
  return { alt };
}

function canvasToBlob(c, mime, quality) {
  return new Promise((resolve) => c.toBlob((b) => resolve(b), mime, quality));
}

/**
 * Load a picked file, shrink it to PHOTO_MAX_EDGE, re-encode (WebP if the browser can, else JPEG)
 * down to PHOTO_MAX_BYTES. Throws a short Error on a bad type or a photo that will not fit.
 */
export async function prepareCirclePhoto(file) {
  if (!file) throw new Error('Choose a photo.');
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (!sniffImage(head)) throw new Error('Use a JPEG, PNG or WebP photo.');
  let src;
  try {
    src = await createImageBitmap(file);
  } catch {
    throw new Error('That photo could not be read.');
  }
  const w = src.width;
  const h = src.height;
  if (!w || !h) { src.close?.(); throw new Error('That photo could not be read.'); }
  const s = Math.min(1, PHOTO_MAX_EDGE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  src.close?.();
  const tryMime = [];
  // Prefer WebP when the browser can encode it; fall back to JPEG. Re-encoding strips EXIF/GPS.
  const probe = await canvasToBlob(c, 'image/webp', 0.8);
  if (probe && probe.type === 'image/webp') tryMime.push('image/webp');
  tryMime.push('image/jpeg');
  let best = null;
  for (const mime of tryMime) {
    for (const q of [0.84, 0.76, 0.68, 0.58, 0.48]) {
      const blob = await canvasToBlob(c, mime, q);
      if (!blob) continue;
      if (!best || blob.size < best.size) best = blob;
      if (blob.size <= PHOTO_MAX_BYTES) { c.width = 0; return blob; }
    }
  }
  c.width = 0;
  throw new Error('That photo is too large. Try a smaller one.');
}
