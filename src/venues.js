// Solana program IDs for DEXes and aggregators, used to label where a swap was routed.
// `kind: 'agg'` = an aggregator/router that picks venues for you; `kind: 'dex'` = the pool program itself.
export const PROGRAMS = {
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: { name: 'Jupiter', kind: 'agg' },
  JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB: { name: 'Jupiter', kind: 'agg' },
  j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X: { name: 'Jupiter Limit', kind: 'agg' },
  DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M: { name: 'Jupiter DCA', kind: 'agg' },
  '6m2CDdhRgxpH4WjvdzxAYbGxwdGUz5MziiL5jek2kBma': { name: 'OKX DEX', kind: 'agg' },
  proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u: { name: 'OKX DEX', kind: 'agg' },
  DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH: { name: 'DFlow', kind: 'agg' },
  routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS: { name: 'Raydium Router', kind: 'agg' },
  T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT: { name: 'Titan', kind: 'agg' },
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': { name: 'Raydium AMM', kind: 'dex' },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { name: 'Raydium CLMM', kind: 'dex' },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { name: 'Raydium CPMM', kind: 'dex' },
  LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: { name: 'Raydium LaunchLab', kind: 'dex' },
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: { name: 'Orca Whirlpool', kind: 'dex' },
  '9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP': { name: 'Orca', kind: 'dex' },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: { name: 'Meteora DLMM', kind: 'dex' },
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: { name: 'Meteora Pools', kind: 'dex' },
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: { name: 'Meteora DAMM v2', kind: 'dex' },
  dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: { name: 'Meteora DBC', kind: 'dex' },
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': { name: 'Pump.fun', kind: 'dex' },
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: { name: 'PumpSwap', kind: 'dex' },
  PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY: { name: 'Phoenix', kind: 'dex' },
  opnb2LAfJYbRMAHHvqjCwQxanZn7ReEHp1k81EohpZb: { name: 'OpenBook v2', kind: 'dex' },
  srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX: { name: 'OpenBook', kind: 'dex' },
  '2wT8Yq49kHgDzXuPxZSaeLaH1qbmGXtEyPy64bL7aD3c': { name: 'Lifinity', kind: 'dex' },
  SoLFiHG9TfgtdUXUjWAxi3LtvYuFyDLVhBWxdMZxyCe: { name: 'SolFi', kind: 'dex' },
  '9H6tua7jkLhdm3w8BvgpTn5LZNU7g4ZynDmCiNN3q6Rp': { name: 'HumidiFi', kind: 'dex' },
  ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY: { name: 'ZeroFi', kind: 'dex' },
  swapNyd8XiQwJ6ianp9snpu4brUqFxadzvHebnAXjJZ: { name: 'Stabble', kind: 'dex' },
  obriQD1zbpyLz95G5n7nJe6a4DPjpFwa5XYPoNm113y: { name: 'Obric', kind: 'dex' },
  SSwpkEEcbUqx4vtoEByFjSkhKdCT862DNVb52nZg1UZ: { name: 'Saber', kind: 'dex' },
  HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq: { name: 'PancakeSwap', kind: 'dex' },
};

// System, token and budget programs that show up in any transaction.
const PLUMBING = new Set([
  '11111111111111111111111111111111',
  'ComputeBudget111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxNgYdQ',
  'AddressLookupTab1e1111111111111111111111111',
]);

/** Collects every program a transaction ran (top level and inner) and names the route. */
export function detectVenue(tx) {
  const ids = new Set();
  for (const ix of tx.transaction?.message?.instructions || []) if (ix.programId) ids.add(ix.programId);
  for (const inner of tx.meta?.innerInstructions || []) for (const ix of inner.instructions || []) if (ix.programId) ids.add(ix.programId);
  const hits = [...ids].map((id) => PROGRAMS[id]).filter(Boolean);
  if (!hits.length) return null;
  const agg = hits.find((h) => h.kind === 'agg');
  const dexes = [...new Set(hits.filter((h) => h.kind === 'dex').map((h) => h.name))];
  // A top-level program we don't know that calls the DEXes is a trading bot or private router.
  const topUnknown = (tx.transaction?.message?.instructions || [])
    .map((ix) => ix.programId)
    .find((id) => id && !PROGRAMS[id] && !PLUMBING.has(id));
  const router = agg ? agg.name : topUnknown ? `Router ${topUnknown.slice(0, 4)}…${topUnknown.slice(-4)}` : null;
  return {
    route: router || (dexes.length > 1 ? dexes.join(' + ') : dexes[0]),
    aggregator: router,
    routerProgram: agg ? null : topUnknown || null,
    dexes,
  };
}
