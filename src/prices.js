// Market prices for a token at a moment in time, from CoinGecko pool candles.
import { tokenPools, poolOhlcv } from './coingecko.js';
import { SOL } from './solana.js';

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
export const STABLES = new Set([USDC, USDT]);
// Assets people pay with. Used to call a swap a buy or a sell.
export const QUOTES = new Set([
  SOL, USDC, USDT,
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH', // USDG
]);
export const KNOWN_SYMBOLS = { [SOL]: 'SOL', [USDC]: 'USDC', [USDT]: 'USDT' };

const MIN = 60;
const HOUR = 3600;
const DAY = 86400;
const ceilTo = (t, step) => Math.ceil(t / step) * step;

function tokenId(rel) {
  return (rel?.data?.id || '').replace(/^solana_/, '');
}

/**
 * Pools to price a token from, best first. Fake pools with made-up reserves exist, so we take the median
 * price across pools, drop pools more than 3% off it, prefer pools against SOL/USDC/USDT and rank by 24 h volume.
 */
export async function pricingPools(mint) {
  const pools = await tokenPools(mint);
  const rows = [];
  for (const p of pools) {
    const a = p.attributes;
    const base = tokenId(p.relationships?.base_token);
    const quote = tokenId(p.relationships?.quote_token);
    const isBase = base === mint;
    if (!isBase && quote !== mint) continue;
    const price = Number(isBase ? a.base_token_price_usd : a.quote_token_price_usd);
    if (!(price > 0)) continue;
    rows.push({
      address: a.address,
      name: a.name,
      dex: p.relationships?.dex?.data?.id || '',
      other: isBase ? quote : base,
      price,
      volume: Number(a.volume_usd?.h24 || 0),
    });
  }
  if (!rows.length) return [];
  // Reference price: the busiest pool against SOL/USDC/USDT. Small pools against other memecoins are often
  // mispriced, and there can be dozens of them, so a plain median is not safe.
  const quoted = rows.filter((r) => QUOTES.has(r.other) && r.other !== mint).sort((a, b) => b.volume - a.volume);
  const ref = quoted.length ? quoted[0].price : volumeWeightedMedian(rows);
  const sane = quoted.filter((r) => Math.abs(r.price / ref - 1) < 0.05);
  // Pools with no volume today still matter for old trades (dead tokens), so keep a few of the rest at the end.
  const rest = rows.filter((r) => !sane.includes(r) && Math.abs(r.price / ref - 1) < 0.25).sort((a, b) => b.volume - a.volume);
  return [...sane, ...rest].slice(0, 4);
}

function volumeWeightedMedian(rows) {
  const s = [...rows].sort((a, b) => a.price - b.price);
  const total = s.reduce((a, r) => a + r.volume, 0);
  if (!(total > 0)) return s[Math.floor(s.length / 2)].price;
  let acc = 0;
  for (const r of s) {
    acc += r.volume;
    if (acc >= total / 2) return r.price;
  }
  return s[s.length - 1].price;
}

function toCandles(list) {
  return list.map(([ts, o, h, l, c, v]) => ({ ts, o, h, l, c, v })).sort((a, b) => a.ts - b.ts);
}

/** Per-report price lookups with in-memory memo on top of the disk cache. */
export class PriceBook {
  constructor() {
    this.poolMemo = new Map();
    this.memo = new Map();
  }

  pools(mint) {
    if (!this.poolMemo.has(mint)) {
      const p = pricingPools(mint);
      p.catch(() => this.poolMemo.delete(mint));
      this.poolMemo.set(mint, p);
    }
    return this.poolMemo.get(mint);
  }

  // Minute candles covering about 2-3 h before `t` to at least 1 h after.
  minute(pool, mint, t) {
    const before = ceilTo(t + HOUR + MIN, HOUR);
    return this.window(pool, mint, 'minute', before, 240);
  }

  // Hour candles covering about 1 day before `t` to at least 25 h after.
  hour(pool, mint, t) {
    const before = ceilTo(t + DAY + HOUR, DAY);
    return this.window(pool, mint, 'hour', before, 72);
  }

  window(pool, mint, tf, before, limit) {
    const key = `${pool}|${mint}|${tf}|${before}`;
    if (!this.memo.has(key)) {
      const p = poolOhlcv(pool, mint, tf, before, limit).then(toCandles);
      p.catch(() => this.memo.delete(key)); // don't remember failures
      this.memo.set(key, p);
    }
    return this.memo.get(key);
  }

  /**
   * The market price just before a trade at `t`: close of the last minute candle before the trade's minute
   * (within 30 min), else the last hour candle (within 6 h). Also returns the trade minute's own range.
   */
  async arrival(mint, t) {
    if (STABLES.has(mint)) return { price: 1, source: 'stable', stale: false };
    const pools = await this.pools(mint);
    const minuteStart = Math.floor(t / MIN) * MIN;
    // Today's busiest pool may not have existed or traded then, so first look for any pool with a fresh
    // minute candle, and only then accept an older price.
    for (const pool of pools) {
      const m = await this.minute(pool.address, mint, t);
      const prior = m.filter((c) => c.ts < minuteStart);
      const last = prior[prior.length - 1];
      const own = m.find((c) => c.ts === minuteStart) || null;
      if (last && t - last.ts <= 1800) {
        return { price: last.c, at: last.ts, source: '1m', stale: false, pool, range: own ? { low: own.l, high: own.h } : null };
      }
    }
    for (const pool of pools) {
      const m = await this.minute(pool.address, mint, t);
      const prior = m.filter((c) => c.ts < minuteStart);
      const own = m.find((c) => c.ts === minuteStart) || null;
      const h = await this.hour(pool.address, mint, t);
      const lastH = h.filter((c) => c.ts + HOUR <= t).pop();
      if (lastH && t - lastH.ts <= 6 * HOUR) {
        return { price: lastH.c, at: lastH.ts, source: '1h', stale: true, pool, range: own ? { low: own.l, high: own.h } : null };
      }
      // First trades in a brand-new pool: nothing before, so use the trade minute's open.
      if (own && !prior.length) return { price: own.o, at: own.ts, source: '1m-open', stale: true, pool, range: { low: own.l, high: own.h } };
    }
    return null;
  }

  /** Price `after` seconds past `t` in the given pool (last close at or before that moment). */
  async after(mint, pool, t, after) {
    if (STABLES.has(mint)) return 1;
    const target = t + after;
    if (target > Date.now() / 1000) return null;
    if (after <= HOUR) {
      const m = await this.minute(pool.address, mint, t);
      const c = m.filter((x) => x.ts + MIN <= target).pop();
      if (c && c.ts >= t - 1800) return c.c;
    }
    const h = await this.hour(pool.address, mint, t);
    const c = h.filter((x) => x.ts + HOUR <= target).pop();
    return c ? c.c : null;
  }
}
