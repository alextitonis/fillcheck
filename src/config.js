// Settings from the environment, with a tiny .env reader so `npm start` works without extra packages.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv() {
  const file = join(ROOT, '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^['"]|['"]$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
loadDotEnv();

const key = (process.env.COINGECKO_API_KEY || '').trim();
const plan = (process.env.COINGECKO_PLAN || (key ? 'pro' : 'public')).toLowerCase();

// CoinGecko onchain endpoints share the same paths on all three hosts.
const SOURCES = {
  pro: { base: 'https://pro-api.coingecko.com/api/v3/onchain', header: 'x-cg-pro-api-key', rpm: 450, label: 'CoinGecko API (paid plan)' },
  demo: { base: 'https://api.coingecko.com/api/v3/onchain', header: 'x-cg-demo-api-key', rpm: 28, label: 'CoinGecko API (Demo plan)' },
  public: { base: 'https://api.geckoterminal.com/api/v2', header: null, rpm: 10, label: 'CoinGecko onchain data (keyless public endpoint)' },
};
const source = SOURCES[plan] || SOURCES.public;

export const config = {
  port: Number(process.env.PORT || 8787),
  coingecko: {
    plan: SOURCES[plan] ? plan : 'public',
    key,
    base: source.base,
    header: source.header,
    label: source.label,
    rpm: Number(process.env.COINGECKO_RPM || source.rpm),
  },
  solanaRpc: process.env.SOLANA_RPC_URL || 'https://solana-rpc.publicnode.com',
  rpcConcurrency: Number(process.env.SOLANA_RPC_CONCURRENCY || 4),
  cacheDir: process.env.CACHE_DIR || join(ROOT, '.cache'),
  maxSwaps: Number(process.env.MAX_SWAPS || 40),
  maxSwapsCap: 100,
};
