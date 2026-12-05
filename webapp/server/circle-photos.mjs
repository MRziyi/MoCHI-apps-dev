/**
 * One photo per circle, stored as a file next to circles.json (MOCHI_DATA_DIR, else the
 * same persistent directory as profiles). No new Azure resource, no npm dependency.
 * Files are named {id}.jpg|.png|.webp; metadata lives on the circle record.
 */
import { readFile, writeFile, unlink, mkdir, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { profilesFile } from './profiles.mjs';
import { sniffImage, normalizePhotoAlt, PHOTO_MAX_BYTES } from '../public/js/core/circle-photo.js';

export { sniffImage, normalizePhotoAlt, PHOTO_MAX_BYTES };
export const PHOTO_EXTS = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const SAFE_ID = /^[\w-]{6,40}$/;

export function photosDir(env = process.env) {
  return join(dirname(profilesFile(env)), 'circle-photos');
}

export function photoPath(env, id, ext) {
  if (!SAFE_ID.test(id) || !PHOTO_EXTS[ext]) return null;
  return join(photosDir(env), `${id}.${ext}`);
}

export async function writeCirclePhoto(env, id, buf, alt, title) {
  if (!SAFE_ID.test(id)) throw Object.assign(new Error('Not found.'), { status: 404 });
  if (!buf || !buf.length) throw Object.assign(new Error('Choose a photo.'), { status: 400, details: { field: 'photo' } });
  if (buf.length > PHOTO_MAX_BYTES) throw Object.assign(new Error('That photo is too large (max 400 KB).'), { status: 413, details: { field: 'photo' } });
  const kind = sniffImage(buf);
  if (!kind) throw Object.assign(new Error('Use a JPEG, PNG or WebP photo.'), { status: 400, details: { field: 'photo' } });
  const a = normalizePhotoAlt(alt, title);
  if (a.error) throw Object.assign(new Error(a.error), { status: 400, details: { field: a.field } });
  await mkdir(photosDir(env), { recursive: true });
  await removeCirclePhoto(env, id);
  const dest = photoPath(env, id, kind.ext);
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, buf, { mode: 0o600 });
  await rename(tmp, dest);
  return { ext: kind.ext, mime: kind.mime, alt: a.alt, bytes: buf.length };
}

export async function readCirclePhoto(env, rec) {
  const ext = rec?.photo?.ext;
  const file = ext && photoPath(env, rec.id, ext);
  if (!file) return null;
  let buf;
  try { buf = await readFile(file); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
  const kind = sniffImage(buf);
  if (!kind || kind.ext !== ext) return null;
  return { buf, mime: kind.mime };
}

/** Remove any photo file for this circle id (all known extensions). */
export async function removeCirclePhoto(env, id) {
  if (!SAFE_ID.test(id)) return false;
  let had = false;
  for (const ext of Object.keys(PHOTO_EXTS)) {
    const file = photoPath(env, id, ext);
    try { await unlink(file); had = true; } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  return had;
}
