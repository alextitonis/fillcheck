// Builds the Fill Check report: what each swap cost against the market, what happened after, and token risk.
import { getSwaps, SOL } from './solana.js';
import { PriceBook, QUOTES, STABLES, KNOWN_SYMBOLS } from './prices.js';
import { tokenInfo, currentPrices, sourceLabel, poolTrades } from './coingecko.js';

const HORIZONS = [
  { key: 'm5', label: '5 min', sec: 300 },
  { key: 'h1', label: '1 hour', sec: 3600 },
  { key: 'h24', label: '24 hours', sec: 86400 },
];
const OUTLIER_BPS = 5000; // a "cost" over 50% means the price data doesn't match the trade: kept out of totals
const VOLATILE_RANGE = 0.05; // trade minute's high/low spread above this = benchmark is rough
const isClean = (f) => !f.stale && !f.volatile;

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}

/** Which asset the trade was about and whether it was a buy or a sell of it. */
export function classify(swap) {
  const pq = QUOTES.has(swap.paid.mint);
  const gq = QUOTES.has(swap.got.mint);
  if (pq && !gq) return { side: 'buy', subject: swap.got.mint };
  if (gq && !pq) return { side: 'sell', subject: swap.paid.mint };
  if (pq && gq) {
    if (swap.got.mint === SOL) return { side: 'buy', subject: SOL };
    if (swap.paid.mint === SOL) return { side: 'sell', subject: SOL };
    return { side: 'convert', subject: null };
  }
  return { side: 'swap', subject: swap.got.mint };
}

/** Cost of one fill against arrival prices, in USD and basis points of what was paid. */
export function fillCost({ paidAmount, paidPrice, gotAmount, gotPrice, feeLamports, solPrice }) {
  const valuePaid = paidAmount * paidPrice;
  const valueGot = gotAmount * gotPrice;
  const costUsd = valuePaid - valueGot;
  const feesUsd = (feeLamports / 1e9) * (solPrice || 0);
  return {
    valuePaid,
    valueGot,
    costUsd,
    costBps: valuePaid > 0 ? (costUsd / valuePaid) * 1e4 : null,
    feesUsd,
    feesBps: valuePaid > 0 ? (feesUsd / valuePaid) * 1e4 : null,
  };
}

/** Move after the trade from the trader's side: positive = the market went your way. */
export function markoutBps(side, arrivalPrice, laterPrice) {
  if (!(arrivalPrice > 0) || !(laterPrice > 0)) return null;
  const move = (laterPrice / arrivalPrice - 1) * 1e4;
  return side === 'sell' ? -move : move;
}

function sizeBucket(usd) {
  if (usd < 100) return 'Under $100';
  if (usd < 1000) return '$100 to $1k';
  if (usd < 10000) return '$1k to $10k';
  return '$10k and up';
}

function group(fills, keyFn) {
  const m = new Map();
  for (const f of fills) {
    const k = keyFn(f);
    const g = m.get(k) || { key: k, count: 0, volumeUsd: 0, costUsd: 0, feesUsd: 0, bps: [], clean: [] };
    g.count++;
    g.volumeUsd += f.valuePaid;
    g.costUsd += f.costUsd;
    g.feesUsd += f.feesUsd;
    g.bps.push(f.costBps);
    if (isClean(f)) g.clean.push(f.costBps + f.feesBps);
    m.set(k, g);
  }
  return [...m.values()].map((g) => ({
    key: g.key,
    count: g.count,
    volumeUsd: g.volumeUsd,
    costUsd: g.costUsd,
    feesUsd: g.feesUsd,
    costBps: g.volumeUsd > 0 ? (g.costUsd / g.volumeUsd) * 1e4 : null,
    allInBps: g.volumeUsd > 0 ? ((g.costUsd + g.feesUsd) / g.volumeUsd) * 1e4 : null,
    medianBps: median(g.bps),
    cleanCount: g.clean.length,
    cleanMedianAllInBps: median(g.clean),
  })).sort((a, b) => b.volumeUsd - a.volumeUsd);
}

function riskFlags(info, dropPct) {
  const flags = [];
  if (!info) return [{ level: 'warn', text: 'No CoinGecko token data' }];
  if (info.is_honeypot === 'yes') flags.push({ level: 'bad', text: 'Flagged as a honeypot' });
  if (info.mint_authority === 'yes') flags.push({ level: 'bad', text: 'Mint authority on: more can be printed' });
  if (info.freeze_authority === 'yes') flags.push({ level: 'bad', text: 'Freeze authority on: holdings can be frozen' });
  const top10 = Number(info.holders?.distribution_percentage?.top_10);
  if (top10 > 50) flags.push({ level: top10 > 80 ? 'bad' : 'warn', text: `Top 10 holders own ${top10.toFixed(0)}%` });
  const dev = Number(info.developer_holding_percentage);
  if (dev > 10) flags.push({ level: 'warn', text: `Developer holds ${dev.toFixed(0)}%` });
  if (info.gt_score != null && info.gt_score < 30) flags.push({ level: 'warn', text: `Low trust score ${Number(info.gt_score).toFixed(0)}/100` });
  if (dropPct != null && dropPct <= -90) flags.push({ level: 'bad', text: `Down ${Math.abs(dropPct).toFixed(0)}% since your first buy` });
  else if (dropPct != null && dropPct <= -50) flags.push({ level: 'warn', text: `Down ${Math.abs(dropPct).toFixed(0)}% since your first buy` });
  return flags;
}

function fmtUsd(x) {
  const a = Math.abs(x);
  return (x < 0 ? '-' : '') + '$' + (a >= 100 ? a.toFixed(0) : a.toFixed(2));
}

/** Plain-language things to change, only where the wallet's own data backs them up. */
function buildFixes({ byRoute, bySize, totals, tokens, buys }) {
  const fixes = [];
  // Compare routes on calm fills only (median), so one fill in a wild minute can't decide it.
  const routes = byRoute.filter((r) => r.cleanCount >= 3 && r.cleanMedianAllInBps != null);
  if (routes.length >= 2) {
    const best = routes.reduce((a, b) => (a.cleanMedianAllInBps < b.cleanMedianAllInBps ? a : b));
    const worst = routes.reduce((a, b) => (a.cleanMedianAllInBps > b.cleanMedianAllInBps ? a : b));
    const gap = worst.cleanMedianAllInBps - best.cleanMedianAllInBps;
    if (gap > 50) {
      const saved = (gap / 1e4) * worst.volumeUsd;
      fixes.push(`A typical fill through ${worst.key} cost ${worst.cleanMedianAllInBps.toFixed(0)} bps all-in vs ${best.cleanMedianAllInBps.toFixed(0)} bps through ${best.key} (median of ${worst.cleanCount} and ${best.cleanCount} fills in calm minutes). At that gap, your ${fmtUsd(worst.volumeUsd)} through ${worst.key} cost about ${fmtUsd(saved)} more. Few fills, so treat it as a lead, not proof.`);
    }
  }
  const small = bySize.find((b) => b.key === 'Under $100');
  if (small && small.count >= 3 && small.allInBps > 150 && (small.feesUsd / small.volumeUsd) * 1e4 > 50) {
    fixes.push(`Trades under $100 cost ${small.allInBps.toFixed(0)} bps all-in, of which ${((small.feesUsd / small.volumeUsd) * 1e4).toFixed(0)} bps is network fees and tips. Fewer, larger trades cut that.`);
  }
  if (totals.feesUsd > 0 && totals.costUsd > 0 && totals.feesUsd > totals.costUsd) {
    fixes.push(`You paid more in network fees and tips (${fmtUsd(totals.feesUsd)}) than in price impact (${fmtUsd(totals.costUsd)}). Check your priority fee and tip settings.`);
  }
  const risky = tokens.filter((t) => t.bought && t.flags.some((f) => f.level === 'bad'));
  if (risky.length) {
    const vol = risky.reduce((a, t) => a + t.boughtUsd, 0);
    fixes.push(`${risky.length} token${risky.length > 1 ? 's' : ''} you bought (${fmtUsd(vol)}) ${risky.length > 1 ? 'carry' : 'carries'} a serious risk flag today: ${risky.slice(0, 4).map((t) => t.symbol).join(', ')}${risky.length > 4 ? '…' : ''}.`);
  }
  const m5 = buys.map((f) => f.markouts?.m5).filter((x) => x != null);
  if (m5.length >= 5) {
    const mid = median(m5);
    const down = m5.filter((x) => x < 0).length / m5.length;
    if (mid < -50 && down >= 0.6) fixes.push(`After ${Math.round(down * 100)}% of your buys the price was lower 5 minutes later (median ${Math.abs(mid).toFixed(0)} bps): you tend to buy the top of short spikes. Waiting a few minutes or using limit orders would help.`);
  }
  return fixes;
}

/** Runs the whole analysis for one wallet. `onProgress({step, done, total})` reports progress. */
export async function analyzeWallet(address, { maxSwaps = 40, onProgress = () => {} } = {}) {
  const started = Date.now();
  const { swaps, scanned, skipped } = await getSwaps(address, { maxSwaps, onProgress });
  const book = new PriceBook();

  let done = 0;
  onProgress({ step: 'Pricing each fill with CoinGecko data', done, total: swaps.length });
  const fills = await pool(swaps, 6, async (s) => {
    const cls = classify(s);
    // One fill whose data can't be fetched shouldn't sink the whole report.
    const safe = (p) => p.catch((e) => { console.warn('price lookup failed:', e.message); return null; });
    const [pa, ga, sa] = await Promise.all([
      safe(book.arrival(s.paid.mint, s.time)),
      safe(book.arrival(s.got.mint, s.time)),
      safe(book.arrival(SOL, s.time)),
    ]);
    const row = {
      signature: s.signature,
      time: s.time,
      route: s.route,
      dexes: s.dexes,
      side: cls.side,
      subject: cls.subject,
      paid: { ...s.paid, price: pa?.price ?? null, pool: pa?.pool?.address ?? null },
      got: { ...s.got, price: ga?.price ?? null, pool: ga?.pool?.address ?? null },
      networkFeeLamports: s.networkFeeLamports,
      extraSolLamports: s.extraSolLamports,
      stale: !!(pa?.stale || ga?.stale),
      priced: !!(pa && ga),
    };
    if (row.priced) {
      Object.assign(row, fillCost({
        paidAmount: s.paid.amount, paidPrice: pa.price, gotAmount: s.got.amount, gotPrice: ga.price,
        feeLamports: s.networkFeeLamports + s.extraSolLamports, solPrice: sa?.price,
      }));
      row.outlier = Math.abs(row.costBps) > OUTLIER_BPS;
      // Effective price paid per subject token vs the market just before.
      if (cls.subject && cls.subject === s.got.mint) row.fillPrice = row.valuePaid / s.got.amount;
      if (cls.subject && cls.subject === s.paid.mint) row.fillPrice = row.valueGot / s.paid.amount;
      const subj = cls.subject === s.got.mint ? ga : cls.subject === s.paid.mint ? pa : null;
      if (subj && subj.pool) {
        row.arrivalPrice = subj.price;
        row.minuteRange = subj.range || null;
        // A minute that traded over a 5% range makes the "price before" a rough benchmark.
        row.volatile = !!(row.minuteRange && row.minuteRange.low > 0 && row.minuteRange.high / row.minuteRange.low - 1 > VOLATILE_RANGE);
        row.markouts = {};
        for (const h of HORIZONS) {
          const later = await book.after(cls.subject, subj.pool, s.time, h.sec).catch(() => null);
          row.markouts[h.key] = markoutBps(cls.side, subj.price, later);
        }
      }
    }
    onProgress({ step: 'Pricing each fill with CoinGecko data', done: ++done, total: swaps.length });
    return row;
  });

  // Recent fills: look the transaction up in CoinGecko's own trade record for the pricing pool. When it is
  // there, CoinGecko's USD value of the trade splits our cost into what happened inside the pool (price move
  // + impact) and what was taken on top before or after it (router or bot fee, extra hops).
  onProgress({ step: 'Checking against CoinGecko trade records', done: 0, total: 1 });
  const recent = fills.filter((f) => f.priced && !f.outlier && f.subject && Date.now() / 1000 - f.time < 86400);
  const tradePools = [...new Set(recent.map((f) => (f.side === 'sell' ? f.paid.pool : f.got.pool)).filter(Boolean))];
  const bySig = new Map();
  await pool(tradePools, 4, async (p) => {
    for (const t of await poolTrades(p).catch(() => [])) {
      if (!bySig.has(t.tx_hash)) bySig.set(t.tx_hash, []);
      bySig.get(t.tx_hash).push(t);
    }
  });
  for (const f of recent) {
    const subj = f.side === 'sell' ? f.paid : f.got;
    const t = (bySig.get(f.signature) || []).find((x) => x.from_token_address === subj.mint || x.to_token_address === subj.mint);
    const cgUsd = Number(t?.volume_in_usd);
    if (!(cgUsd > 0) || t?.is_anomalous) continue;
    const inPool = f.side === 'sell' ? f.valuePaid - cgUsd : cgUsd - f.valueGot;
    const onTop = f.side === 'sell' ? cgUsd - f.valueGot : f.valuePaid - cgUsd;
    f.check = {
      cgTradeUsd: cgUsd,
      inPoolBps: (inPool / f.valuePaid) * 1e4,
      onTopBps: (onTop / f.valuePaid) * 1e4,
    };
  }

  // Tokens: names, risk checks, price today.
  onProgress({ step: 'Checking token risk', done: 0, total: 1 });
  const mints = [...new Set(fills.flatMap((f) => [f.paid.mint, f.got.mint]))];
  const infos = {};
  await pool(mints.filter((m) => !KNOWN_SYMBOLS[m]), 4, async (m) => { infos[m] = await tokenInfo(m).catch(() => null); });
  const nowPrices = await currentPrices(mints.filter((m) => !STABLES.has(m))).catch(() => ({}));
  const symbol = (m) => KNOWN_SYMBOLS[m] || infos[m]?.symbol || m.slice(0, 4) + '…';
  for (const f of fills) {
    f.paid.symbol = symbol(f.paid.mint);
    f.got.symbol = symbol(f.got.mint);
  }

  const good = fills.filter((f) => f.priced && !f.outlier);
  const tokens = mints.filter((m) => !QUOTES.has(m)).map((m) => {
    const buysOf = good.filter((f) => f.side !== 'sell' && f.got.mint === m);
    const first = [...buysOf].sort((a, b) => a.time - b.time)[0];
    const now = nowPrices[m] ?? null;
    const dropPct = first?.arrivalPrice && now != null ? (now / first.arrivalPrice - 1) * 100 : null;
    const info = infos[m];
    return {
      mint: m,
      symbol: symbol(m),
      name: info?.name || null,
      image: info?.image_url && info.image_url !== 'missing.png' ? info.image_url : null,
      bought: buysOf.length > 0,
      boughtUsd: buysOf.reduce((a, f) => a + f.valuePaid, 0),
      trades: fills.filter((f) => f.paid.mint === m || f.got.mint === m).length,
      priceNow: now,
      firstBuyPrice: first?.arrivalPrice ?? null,
      changeSinceFirstBuyPct: dropPct,
      gtScore: info?.gt_score ?? null,
      holders: info?.holders?.count ?? null,
      top10Pct: info?.holders?.distribution_percentage?.top_10 != null ? Number(info.holders.distribution_percentage.top_10) : null,
      mintAuthority: info?.mint_authority ?? null,
      freezeAuthority: info?.freeze_authority ?? null,
      honeypot: info?.is_honeypot ?? null,
      flags: riskFlags(info, dropPct),
    };
  }).sort((a, b) => b.boughtUsd - a.boughtUsd);

  const vol = good.reduce((a, f) => a + f.valuePaid, 0);
  const cost = good.reduce((a, f) => a + f.costUsd, 0);
  const fees = good.reduce((a, f) => a + f.feesUsd, 0);
  const totals = {
    swapsFound: swaps.length,
    priced: good.length,
    unpriced: fills.filter((f) => !f.priced).length,
    outliers: fills.filter((f) => f.outlier).length,
    volumeUsd: vol,
    costUsd: cost,
    feesUsd: fees,
    costBps: vol > 0 ? (cost / vol) * 1e4 : null,
    feesBps: vol > 0 ? (fees / vol) * 1e4 : null,
    allInBps: vol > 0 ? ((cost + fees) / vol) * 1e4 : null,
    medianCostBps: median(good.map((f) => f.costBps)),
    volatile: good.filter((f) => !isClean(f)).length,
    from: swaps.length ? Math.min(...swaps.map((s) => s.time)) : null,
    to: swaps.length ? Math.max(...swaps.map((s) => s.time)) : null,
  };

  const buys = good.filter((f) => f.side === 'buy' || f.side === 'swap');
  const sells = good.filter((f) => f.side === 'sell');
  const markoutSummary = (list) => Object.fromEntries(HORIZONS.map((h) => {
    const xs = list.map((f) => f.markouts?.[h.key]).filter((x) => x != null);
    return [h.key, { mean: mean(xs), median: median(xs), n: xs.length, wentYourWay: xs.length ? xs.filter((x) => x > 0).length / xs.length : null }];
  }));

  const checked = good.filter((f) => f.check);
  const checkedVol = checked.reduce((a, f) => a + f.valuePaid, 0);
  totals.checked = {
    count: checked.length,
    volumeUsd: checkedVol,
    onTopBps: checkedVol > 0 ? (checked.reduce((a, f) => a + (f.check.onTopBps / 1e4) * f.valuePaid, 0) / checkedVol) * 1e4 : null,
    inPoolBps: checkedVol > 0 ? (checked.reduce((a, f) => a + (f.check.inPoolBps / 1e4) * f.valuePaid, 0) / checkedVol) * 1e4 : null,
  };

  const byRoute = group(good, (f) => f.route);
  const bySize = group(good, (f) => sizeBucket(f.valuePaid));
  const report = {
    address,
    generatedAt: new Date().toISOString(),
    dataSource: sourceLabel(),
    tookMs: Date.now() - started,
    scanned,
    skipped,
    totals,
    byRoute,
    bySize,
    horizons: HORIZONS.map(({ key, label }) => ({ key, label })),
    markouts: { buys: markoutSummary(buys), sells: markoutSummary(sells) },
    worst: [...good].sort((a, b) => b.costUsd - a.costUsd).slice(0, 5).map((f) => f.signature),
    tokens,
    fills,
  };
  report.fixes = buildFixes({ byRoute, bySize, totals, tokens, buys });
  return report;
}
