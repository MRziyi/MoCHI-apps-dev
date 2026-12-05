/** Shared UTC-day budget for model calls and live voice starts. Each slot is claimed atomically on disk. */
import { createHash } from 'node:crypto';
import { mkdir, readdir, rmdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { profilesFile } from './profiles.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_ACCOUNT = 30;
const DEFAULT_APP = 500;

function limit(value, fallback) {
  if (value == null || String(value).trim() === '') return fallback;
  const number = Number(value);
  // A bad deployment setting disables paid work instead of silently allowing more.
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

async function claim(directory, cap) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const occupied = new Set(await readdir(directory));
  for (let slot = 0; slot < cap; slot += 1) {
    if (occupied.has(String(slot))) continue;
    const path = join(directory, String(slot));
    try {
      await mkdir(path, { mode: 0o700 });
      return path;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  return null;
}

const quotaError = (scope, resetAt) => Object.assign(new Error(
  scope === 'account' ? 'You’ve reached your daily AI limit.' : 'MoCHI has reached its daily AI limit.',
), { status: 429, details: { code: 'ai_quota_exceeded', scope, resetAt } });

const pruned = new Map();
async function prune(root, today, now) {
  if (pruned.get(root) === today) return;
  pruned.set(root, today);
  const yesterday = new Date(now - DAY_MS).toISOString().slice(0, 10);
  try {
    for (const entry of await readdir(root)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(entry) && entry < yesterday) {
        await rm(join(root, entry), { recursive: true, force: true });
      }
    }
  } catch {
    pruned.delete(root);
  }
}

/** Used only with an ORCID from a verified session. A reserved slot is counted even if the provider fails. */
export async function reserveAiUsage(orcid, env = process.env, now = Date.now()) {
  if (!orcid) throw Object.assign(new Error('Sign in with ORCID to use AI features.'), { status: 401 });
  const accountCap = limit(env.MOCHI_AI_DAILY_PER_ACCOUNT, DEFAULT_ACCOUNT);
  const appCap = limit(env.MOCHI_AI_DAILY_APP, DEFAULT_APP);
  const day = new Date(now).toISOString().slice(0, 10);
  const resetAt = new Date(Date.parse(day) + DAY_MS).toISOString();
  if (appCap === 0) throw quotaError('app', resetAt);
  if (accountCap === 0) throw quotaError('account', resetAt);

  const root = join(dirname(profilesFile(env)), 'ai-usage');
  const account = createHash('sha256').update(orcid).digest('hex');
  try {
    const slot = await claim(join(root, day, 'accounts', account), Math.min(accountCap, appCap));
    if (!slot) throw quotaError(accountCap <= appCap ? 'account' : 'app', resetAt);
    if (await claim(join(root, day, 'app'), appCap)) {
      await prune(root, day, now);
      return;
    }
    await rmdir(slot);
    throw quotaError('app', resetAt);
  } catch (err) {
    if (err.status === 429) throw err;
    throw Object.assign(new Error('AI usage limits are temporarily unavailable.'), {
      status: 503, details: { code: 'ai_quota_unavailable' },
    });
  }
}
