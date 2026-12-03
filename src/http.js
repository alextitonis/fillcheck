// Fetch with a rate limiter, retries and a disk cache for data that never changes (old candles, final transactions).
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { config } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Spaces out calls so we stay under `rpm` requests per minute. */
export class RateLimiter {
  constructor(rpm, concurrency = 8) {
    this.gap = 60000 / Math.max(1, rpm);
    this.next = 0;
    this.active = 0;
    this.concurrency = concurrency;
    this.waiting = [];
  }
  async run(fn) {
    while (this.active >= this.concurrency) await new Promise((r) => this.waiting.push(r));
    this.active++;
    try {
      const now = Date.now();
      const start = Math.max(now, this.next);
      this.next = start + this.gap;
      if (start > now) await sleep(start - now);
      return await fn();
    } finally {
      this.active--;
      const w = this.waiting.shift();
      if (w) w();
    }
  }
}

mkdirSync(config.cacheDir, { recursive: true });

function cachePath(key) {
  return join(config.cacheDir, createHash('sha1').update(key).digest('hex') + '.json');
}

/**
 * Read-through disk cache. `ttlSec` = Infinity for data that can't change.
 * Returns the cached value or calls `load()` and stores its result.
 */
export async function cached(key, ttlSec, load) {
  const file = cachePath(key);
  if (ttlSec > 0 && existsSync(file)) {
    try {
      const { at, value } = JSON.parse(readFileSync(file, 'utf8'));
      if (ttlSec === Infinity || Date.now() - at < ttlSec * 1000) return value;
    } catch { /* corrupt cache entry: refetch */ }
  }
  const value = await load();
  if (ttlSec > 0 && value !== undefined) {
    const tmp = file + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify({ at: Date.now(), value }));
    renameSync(tmp, file);
  }
  return value;
}

export class HttpError extends Error {
  constructor(status, url, body) {
    super(`HTTP ${status} for ${url.replace(/\?.*/, '')}: ${String(body).slice(0, 200)}`);
    this.status = status;
  }
}

/** fetch JSON with retries on 429 / 5xx / network errors. */
export async function fetchJson(url, { headers = {}, method = 'GET', body, limiter, retries = 7 } = {}) {
  let delay = 2000;
  for (let attempt = 0; ; attempt++) {
    try {
      const doFetch = () => fetch(url, { method, headers: { accept: 'application/json', ...headers }, body, signal: AbortSignal.timeout(30000) });
      const res = limiter ? await limiter.run(doFetch) : await doFetch();
      if (res.ok) return await res.json();
      const text = await res.text();
      if (res.status === 404) throw new HttpError(404, url, text);
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const ra = Number(res.headers.get('retry-after'));
        await sleep(ra > 0 ? ra * 1000 : delay);
        delay = Math.min(delay * 2, 60000);
        continue;
      }
      throw new HttpError(res.status, url, text);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (attempt >= retries) throw err;
      await sleep(delay);
      delay *= 2;
    }
  }
}
