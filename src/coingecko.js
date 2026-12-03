// CoinGecko onchain API client (Solana network). Same paths on the paid, Demo and keyless hosts.
import { config } from './config.js';
import { RateLimiter, cached, fetchJson, HttpError } from './http.js';

const cg = config.coingecko;
const limiter = new RateLimiter(cg.rpm, 6);
export const NETWORK = 'solana';
export let callCount = 0;

async function get(path, params = {}, ttlSec = 0) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null)).toString();
  const url = `${cg.base}${path}${qs ? '?' + qs : ''}`;
  // The cache key leaves out the host so a cache made with one plan works with another.
  return cached(`cg:${path}?${qs}`, ttlSec, async () => {
    callCount++;
    return fetchJson(url, { headers: cg.header ? { [cg.header]: cg.key } : {}, limiter });
  });
}

/** Pools for a token, most liquid/active first. Cached a day. */
export async function tokenPools(mint) {
  try {
    const res = await get(`/networks/${NETWORK}/tokens/${mint}/pools`, { page: 1 }, 86400);
    return res.data || [];
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return [];
    throw e;
  }
}

/** Token info: name, symbol, gt_score, holders, mint/freeze authority, honeypot flag. Cached 6 h. */
export async function tokenInfo(mint) {
  try {
    const res = await get(`/networks/${NETWORK}/tokens/${mint}/info`, {}, 21600);
    return res.data?.attributes || null;
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  }
}

/**
 * OHLCV candles for `mint` priced in USD in one pool: [[ts, o, h, l, c, v], ...] newest first.
 * Windows that ended over 2 hours ago never change, so they are cached forever.
 */
export async function poolOhlcv(pool, mint, timeframe, beforeTs, limit) {
  const done = beforeTs < Date.now() / 1000 - 7200;
  try {
    const res = await get(
      `/networks/${NETWORK}/pools/${pool}/ohlcv/${timeframe}`,
      { aggregate: 1, before_timestamp: beforeTs, limit, currency: 'usd', token: mint },
      done ? Infinity : 60,
    );
    return res.data?.attributes?.ohlcv_list || [];
  } catch (e) {
    if (e instanceof HttpError && (e.status === 404 || e.status === 400)) return [];
    throw e;
  }
}

/** A pool's latest trades (CoinGecko keeps the most recent ones, about a day). Cached 2 min. */
export async function poolTrades(pool) {
  try {
    const res = await get(`/networks/${NETWORK}/pools/${pool}/trades`, {}, 120);
    return (res.data || []).map((t) => t.attributes);
  } catch (e) {
    if (e instanceof HttpError) return [];
    throw e;
  }
}

/** Current USD prices for up to 30 tokens per call. Cached 2 min. */
export async function currentPrices(mints) {
  const out = {};
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    try {
      const res = await get(`/simple/networks/${NETWORK}/token_price/${chunk.join(',')}`, {}, 120);
      const prices = res.data?.attributes?.token_prices || {};
      for (const [k, v] of Object.entries(prices)) if (v != null) out[k] = Number(v);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
    }
  }
  return out;
}

export function sourceLabel() {
  return cg.label;
}
