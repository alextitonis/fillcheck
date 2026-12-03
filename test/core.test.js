import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSwap, SOL } from '../src/solana.js';
import { classify, fillCost, markoutBps } from '../src/report.js';
import { detectVenue } from '../src/venues.js';

const OWNER = 'Own1111111111111111111111111111111111111111';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MEME = 'Meme111111111111111111111111111111111111pump';
const JUP = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';

function bal(accountIndex, mint, amount, decimals, owner = OWNER) {
  return { accountIndex, mint, owner, uiTokenAmount: { amount: String(amount), decimals } };
}

function tx({ pre, post, preTok = [], postTok = [], fee = 5000, programs = [JUP], payer = OWNER, err = null, extraKeys = [], inner = [] }) {
  return {
    slot: 1,
    blockTime: 1_700_000_000,
    transaction: {
      signatures: ['sig1'],
      message: {
        accountKeys: [{ pubkey: payer }, ...(payer === OWNER ? [] : [{ pubkey: OWNER }]), ...extraKeys.map((pubkey) => ({ pubkey }))],
        instructions: programs.map((programId) => ({ programId })),
      },
    },
    meta: { err, fee, preBalances: pre, postBalances: post, preTokenBalances: preTok, postTokenBalances: postTok, innerInstructions: [{ index: 0, instructions: inner }] },
  };
}

const RENT = 1_488_440; // today's rent for a 165-byte token account; read from the transaction, never assumed
const ATA = 'Ata1111111111111111111111111111111111111111';

test('SOL -> token buy opens a token account: rent is not counted as cost', () => {
  const t = tx({
    extraKeys: [ATA],
    pre: [10_000_000_000, 0],
    // paid 1 SOL + fee + rent for the new token account
    post: [10_000_000_000 - 1_000_000_000 - 5000 - RENT, RENT],
    postTok: [bal(1, MEME, 123_000_000, 6)],
    inner: [{ program: 'system', programId: '11111111111111111111111111111111', parsed: { type: 'createAccount', info: { source: OWNER, newAccount: ATA, lamports: RENT, space: 165 } } }],
  });
  const s = parseSwap(t, OWNER);
  assert.equal(s.paid.mint, SOL);
  assert.equal(s.paid.amount, 1);
  assert.equal(s.got.mint, MEME);
  assert.equal(s.got.amount, 123);
  assert.equal(s.networkFeeLamports, 5000);
  assert.equal(s.route, 'Jupiter');
});

test('token -> USDC sell with a small SOL tip keeps the tip as extra fee', () => {
  const t = tx({
    pre: [5_000_000_000],
    post: [5_000_000_000 - 5000 - 600_000],
    preTok: [bal(2, MEME, 50_000_000, 6), bal(3, USDC, 0, 6)],
    postTok: [bal(2, MEME, 0, 6), bal(3, USDC, 25_000_000, 6)],
  });
  const s = parseSwap(t, OWNER);
  assert.equal(s.paid.mint, MEME);
  assert.equal(s.paid.amount, 50);
  assert.equal(s.got.mint, USDC);
  assert.equal(s.got.amount, 25);
  assert.equal(s.extraSolLamports, 600_000);
});

test('wrapped SOL and native SOL merge into one leg', () => {
  const t = tx({
    pre: [3_000_000_000],
    post: [3_000_000_000 - 5000],
    preTok: [bal(2, SOL, 2_000_000_000, 9), bal(3, USDC, 0, 6)],
    postTok: [bal(2, SOL, 0, 9), bal(3, USDC, 300_000_000, 6)],
  });
  t.meta.preBalances[2] = 2_000_000_000 + RENT;
  t.meta.postBalances[2] = 2_000_000_000 + RENT; // account kept open (emptied, not closed)
  const s = parseSwap(t, OWNER);
  assert.equal(s.paid.mint, SOL);
  assert.equal(s.paid.amount, 2);
  assert.equal(s.got.amount, 300);
});

test('closing a token account refunds rent: the refund is not counted as proceeds', () => {
  const t = tx({
    extraKeys: [ATA],
    pre: [1_000_000_000, RENT],
    // sold all MEME for 0.5 SOL, closed the empty account and got its rent back
    post: [1_000_000_000 + 500_000_000 - 5000 + RENT, 0],
    preTok: [bal(1, MEME, 7_000_000, 6)],
    postTok: [],
  });
  const s = parseSwap(t, OWNER);
  assert.equal(s.paid.mint, MEME);
  assert.equal(s.got.mint, SOL);
  assert.equal(s.got.amount, 0.5);
});

test('fee paid by someone else is not charged to the wallet', () => {
  const t = tx({
    payer: 'Payer11111111111111111111111111111111111111',
    pre: [1_000_000_000, 2_000_000_000],
    post: [1_000_000_000 - 5000, 1_000_000_000],
    postTok: [bal(2, USDC, 150_000_000, 6)],
    preTok: [bal(2, USDC, 0, 6)],
  });
  const s = parseSwap(t, OWNER);
  assert.equal(s.networkFeeLamports, 0);
  assert.equal(s.paid.amount, 1);
});

test('transfers, failed transactions and non-DEX transactions are skipped', () => {
  assert.equal(parseSwap(tx({ pre: [1], post: [1], err: { x: 1 } }), OWNER), null);
  assert.equal(parseSwap(tx({ pre: [2_000_000_000], post: [1_000_000_000], programs: ['11111111111111111111111111111111'] }), OWNER).skip, 'not-a-dex');
  assert.equal(parseSwap(tx({ pre: [2_000_000_000], post: [1_000_000_000] }), OWNER).skip, 'one-sided');
});

test('unknown top-level program calling a DEX is named as a router', () => {
  const v = detectVenue({
    transaction: { message: { instructions: [{ programId: 'AveaiuA1emN71q9mS2QQ9BEWNAAHmp8sHSvwLFHQjufM' }] } },
    meta: { innerInstructions: [{ instructions: [{ programId: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8' }] }] },
  });
  assert.equal(v.route, 'Router Avea…jufM');
  assert.deepEqual(v.dexes, ['Raydium AMM']);
});

test('classify buy / sell / swap', () => {
  assert.deepEqual(classify({ paid: { mint: SOL }, got: { mint: MEME } }), { side: 'buy', subject: MEME });
  assert.deepEqual(classify({ paid: { mint: MEME }, got: { mint: USDC } }), { side: 'sell', subject: MEME });
  assert.deepEqual(classify({ paid: { mint: USDC }, got: { mint: SOL } }), { side: 'buy', subject: SOL });
  assert.equal(classify({ paid: { mint: MEME }, got: { mint: 'Other1111111111111111111111111111111111111' } }).side, 'swap');
});

test('fill cost in USD and bps', () => {
  // Paid 1 SOL at $200, got 190 tokens worth $1 each: $10 cost = 500 bps. Fee 0.0001 SOL = $0.02 = 1 bps.
  const c = fillCost({ paidAmount: 1, paidPrice: 200, gotAmount: 190, gotPrice: 1, feeLamports: 100_000, solPrice: 200 });
  assert.equal(c.costUsd, 10);
  assert.equal(c.costBps, 500);
  assert.ok(Math.abs(c.feesUsd - 0.02) < 1e-12);
  assert.ok(Math.abs(c.feesBps - 1) < 1e-9);
});

test('markouts are signed from the trader side', () => {
  assert.equal(Math.round(markoutBps('buy', 100, 110)), 1000);
  assert.equal(Math.round(markoutBps('sell', 100, 110)), -1000);
  assert.equal(markoutBps('buy', 100, null), null);
});
