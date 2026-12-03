// Reads a wallet's swaps straight from Solana: signatures -> transactions -> balance changes.
import { config } from './config.js';
import { RateLimiter, cached, fetchJson } from './http.js';
import { detectVenue } from './venues.js';

export const SOL = 'So11111111111111111111111111111111111111112';
const SMALL_SOL = 10_000_000n; // 0.01 SOL: below this, a SOL change beside a token->token swap is tips/fees

const limiter = new RateLimiter(Number(process.env.SOLANA_RPC_RPM || 300), config.rpcConcurrency);
let rpcId = 0;

export async function rpc(method, params) {
  const res = await fetchJson(config.solanaRpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    limiter,
  });
  if (res.error) throw new Error(`Solana RPC ${method}: ${res.error.message || JSON.stringify(res.error)}`);
  return res.result;
}

export function isAddress(s) {
  return typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
}

async function getTransaction(sig) {
  // Finalized transactions never change: cache forever.
  // maxSupportedTransactionVersion 1 also covers legacy and v0 transactions.
  return cached(`tx:${sig}`, Infinity, () =>
    rpc('getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized' }]));
}

function keyOf(k) {
  return typeof k === 'string' ? k : k.pubkey;
}

function allParsed(tx) {
  const out = [...(tx.transaction.message.instructions || [])];
  for (const inner of tx.meta.innerInstructions || []) out.push(...(inner.instructions || []));
  return out.filter((ix) => ix.program === 'system' && ix.parsed);
}

/**
 * Lamports the owner put into rent deposits (accounts created and still open after the transaction),
 * minus rent refunded from the owner's token accounts closed in it. Read from the transaction itself,
 * since rent per account has changed over time.
 */
export function rentDelta(tx, owner, keys, preAccounts, postAccounts) {
  const pre = tx.meta.preBalances;
  const post = tx.meta.postBalances;
  const tokenAmount = (map, idx) => (map.get(idx)?.mint === SOL ? BigInt(map.get(idx).uiTokenAmount.amount) : 0n);
  const sys = allParsed(tx);
  const created = new Set();
  for (const ix of sys) {
    const info = ix.parsed.info || {};
    if ((ix.parsed.type === 'createAccount' || ix.parsed.type === 'createAccountWithSeed') && info.source === owner) created.add(info.newAccount);
  }
  // transfer + allocate/assign to a brand-new account is also account creation.
  const shaped = new Set(sys.filter((ix) => ix.parsed.type === 'allocate' || ix.parsed.type === 'assign').map((ix) => ix.parsed.info.account));
  for (const ix of sys) {
    const info = ix.parsed.info || {};
    if (ix.parsed.type === 'transfer' && info.source === owner && shaped.has(info.destination)) created.add(info.destination);
  }
  let rent = 0n;
  for (const acct of created) {
    const idx = keys.indexOf(acct);
    if (idx < 0 || BigInt(pre[idx]) !== 0n) continue;
    const left = BigInt(post[idx]);
    if (left > 0n) rent += left - tokenAmount(postAccounts, idx); // wrapped SOL inside is counted as SOL already
  }
  // Owner's token accounts closed here refund their rent to the owner.
  for (const [idx] of preAccounts) {
    if (postAccounts.has(idx) || BigInt(post[idx]) !== 0n) continue;
    rent -= BigInt(pre[idx]) - tokenAmount(preAccounts, idx);
  }
  return rent;
}

/**
 * Turns one parsed transaction into a swap from `owner`'s point of view, or null if it isn't a plain swap.
 * Amounts are numbers in whole tokens. SOL and wrapped SOL are merged into one SOL leg.
 */
export function parseSwap(tx, owner) {
  if (!tx || !tx.meta || tx.meta.err) return null;
  const venue = detectVenue(tx);
  if (!venue) return { skip: 'not-a-dex' };

  const keys = (tx.transaction.message.accountKeys || []).map(keyOf);
  const ownerIdx = keys.indexOf(owner);
  const feePayer = keys[0];
  const fee = BigInt(tx.meta.fee || 0);

  let solDelta = 0n;
  if (ownerIdx >= 0) solDelta = BigInt(tx.meta.postBalances[ownerIdx]) - BigInt(tx.meta.preBalances[ownerIdx]);
  const ownerPaysFee = feePayer === owner;
  if (ownerPaysFee) solDelta += fee; // network fee is reported on its own, not as trading cost

  // Token balances owned by the wallet, by mint.
  const deltas = new Map(); // mint -> { raw: BigInt, decimals }
  const preAccounts = new Map();
  const postAccounts = new Map();
  for (const b of tx.meta.preTokenBalances || []) if (b.owner === owner) preAccounts.set(b.accountIndex, b);
  for (const b of tx.meta.postTokenBalances || []) if (b.owner === owner) postAccounts.set(b.accountIndex, b);
  for (const idx of new Set([...preAccounts.keys(), ...postAccounts.keys()])) {
    const pre = preAccounts.get(idx);
    const post = postAccounts.get(idx);
    const ref = post || pre;
    const d = BigInt(post?.uiTokenAmount.amount || '0') - BigInt(pre?.uiTokenAmount.amount || '0');
    const cur = deltas.get(ref.mint) || { raw: 0n, decimals: ref.uiTokenAmount.decimals };
    cur.raw += d;
    deltas.set(ref.mint, cur);
  }

  // Rent for accounts opened or closed in this transaction is a deposit, not a trading cost.
  solDelta += rentDelta(tx, owner, keys, preAccounts, postAccounts);

  // Merge native SOL with wrapped SOL.
  const wsol = deltas.get(SOL);
  deltas.set(SOL, { raw: solDelta + (wsol ? wsol.raw : 0n), decimals: 9 });

  let legs = [...deltas].filter(([, v]) => v.raw !== 0n).map(([mint, v]) => ({ mint, raw: v.raw, decimals: v.decimals }));
  let extraSolLamports = 0n;
  // token -> token with a small SOL change beside it (tips, priority fees paid inside the swap, account rent).
  if (legs.length === 3) {
    const sol = legs.find((l) => l.mint === SOL);
    if (sol && (sol.raw < 0n ? -sol.raw : sol.raw) < SMALL_SOL) {
      if (sol.raw < 0n) extraSolLamports = -sol.raw;
      legs = legs.filter((l) => l !== sol);
    }
  }
  if (legs.length !== 2) return { skip: legs.length < 2 ? 'one-sided' : 'multi-asset' };
  const paid = legs.find((l) => l.raw < 0n);
  const got = legs.find((l) => l.raw > 0n);
  if (!paid || !got) return { skip: 'one-sided' };
  if (got.decimals === 0 && got.raw === 1n) return { skip: 'nft' };

  const amount = (l) => Number(l.raw < 0n ? -l.raw : l.raw) / 10 ** l.decimals;
  return {
    signature: tx.transaction.signatures[0],
    time: tx.blockTime,
    slot: tx.slot,
    paid: { mint: paid.mint, amount: amount(paid), decimals: paid.decimals },
    got: { mint: got.mint, amount: amount(got), decimals: got.decimals },
    networkFeeLamports: ownerPaysFee ? Number(fee) : 0,
    extraSolLamports: Number(extraSolLamports),
    route: venue.route,
    aggregator: venue.aggregator,
    dexes: venue.dexes,
  };
}

/** Newest-first swaps for `owner`, scanning at most `maxScan` signatures. */
export async function getSwaps(owner, { maxSwaps = 40, maxScan = 400, onProgress = () => {} } = {}) {
  const swaps = [];
  const skipped = {};
  let before;
  let scanned = 0;
  while (swaps.length < maxSwaps && scanned < maxScan) {
    const sigs = await rpc('getSignaturesForAddress', [owner, { limit: 100, before, commitment: 'finalized' }]);
    if (!sigs.length) break;
    before = sigs[sigs.length - 1].signature;
    scanned += sigs.length;
    const ok = sigs.filter((s) => !s.err);
    skipped.failed = (skipped.failed || 0) + sigs.length - ok.length;
    // Fetch in small parallel batches, keep order.
    for (let i = 0; i < ok.length && swaps.length < maxSwaps; i += 8) {
      const batch = ok.slice(i, i + 8);
      const txs = await Promise.all(batch.map((s) => getTransaction(s.signature).catch(() => null)));
      for (const tx of txs) {
        const s = parseSwap(tx, owner);
        if (s && !s.skip) {
          if (swaps.length < maxSwaps) swaps.push(s);
        } else {
          const why = s?.skip || 'unreadable';
          skipped[why] = (skipped[why] || 0) + 1;
        }
      }
      onProgress({ step: 'Reading your Solana transactions', done: swaps.length, total: maxSwaps, scanned });
    }
    if (sigs.length < 100) break;
  }
  return { swaps, scanned, skipped };
}
