// HTTP server: static web app + a small job API so long reports can show progress.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { config, ROOT } from './config.js';
import { analyzeWallet } from './report.js';
import { isAddress } from './solana.js';
import { sourceLabel } from './coingecko.js';

const PUBLIC = join(ROOT, 'public');
const SAMPLES = join(ROOT, 'samples');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon' };

const jobs = new Map(); // id -> job
const MAX_QUEUE = 20; // reports waiting at once
const PER_IP_PER_HOUR = Number(process.env.REPORTS_PER_IP_PER_HOUR || 12);
const ipHits = new Map(); // ip -> [timestamps]

function clientIp(req) {
  // Fly.io puts the visitor's address in Fly-Client-IP.
  return String(req.headers['fly-client-ip'] || req.socket.remoteAddress || 'unknown');
}

/** True if this visitor may start another (uncached) report. */
function allowReport(ip) {
  const now = Date.now();
  const hits = (ipHits.get(ip) || []).filter((t) => now - t < 3600_000);
  if (hits.length >= PER_IP_PER_HOUR) {
    ipHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  ipHits.set(ip, hits);
  return true;
}

function queued() {
  let n = 0;
  for (const j of jobs.values()) if (j.status === 'queued' || j.status === 'running') n++;
  return n;
}
const REPORT_TTL_MS = 10 * 60 * 1000;
let queue = Promise.resolve(); // one report at a time keeps us inside API rate limits

function startJob(address, limit) {
  const id = `${address}:${limit}`;
  const existing = jobs.get(id);
  if (existing && (existing.status === 'queued' || existing.status === 'running')) return existing;
  if (existing && existing.status === 'done' && Date.now() - existing.finishedAt < REPORT_TTL_MS) return existing;
  const job = { id, address, limit, status: 'queued', progress: { step: 'Waiting for a free slot', done: 0, total: 0 }, createdAt: Date.now() };
  jobs.set(id, job);
  queue = queue.then(async () => {
    job.status = 'running';
    try {
      job.result = await analyzeWallet(address, { maxSwaps: limit, onProgress: (p) => { job.progress = p; } });
      job.status = 'done';
    } catch (err) {
      console.error('report failed', address, err);
      job.status = 'error';
      job.error = String(err.message || err).replace(/https?:\/\/\S+/g, '[api]');
    }
    job.finishedAt = Date.now();
  });
  return job;
}

// Drop old jobs so memory stays flat.
setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, j] of jobs) if ((j.finishedAt || j.createdAt) < cutoff) jobs.delete(id);
  for (const [ip, hits] of ipHits) if (!hits.some((t) => t > cutoff)) ipHits.delete(ip);
}, 10 * 60 * 1000).unref();

function send(res, status, body, type = 'application/json') {
  const data = type === 'application/json' && typeof body !== 'string' ? JSON.stringify(body) : body;
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(data);
}

async function readBody(req) {
  let s = '';
  for await (const chunk of req) {
    s += chunk;
    if (s.length > 10000) throw new Error('body too large');
  }
  return s ? JSON.parse(s) : {};
}

function jobView(job) {
  return { id: job.id, status: job.status, progress: job.progress, error: job.error, result: job.status === 'done' ? job.result : undefined };
}

async function listSamples() {
  if (!existsSync(SAMPLES)) return [];
  const files = (await readdir(SAMPLES)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    try {
      const r = JSON.parse(await readFile(join(SAMPLES, f), 'utf8'));
      out.push({ id: f.replace(/\.json$/, ''), label: r.sampleLabel || r.address, address: r.address, swaps: r.totals?.swapsFound });
    } catch { /* skip bad sample */ }
  }
  return out;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;

    if (path === '/healthz') return send(res, 200, { ok: true });
    if (path === '/api/config' && req.method === 'GET') {
      return send(res, 200, { dataSource: sourceLabel(), maxSwaps: config.maxSwaps, maxSwapsCap: config.maxSwapsCap, samples: await listSamples() });
    }
    if (path === '/api/report' && req.method === 'POST') {
      const body = await readBody(req);
      const address = String(body.address || '').trim();
      if (!isAddress(address)) return send(res, 400, { error: 'That is not a Solana address.' });
      const limit = Math.max(5, Math.min(config.maxSwapsCap, Number(body.limit) || config.maxSwaps));
      const existing = jobs.get(`${address}:${limit}`);
      const reuse = existing && existing.status !== 'error' && (existing.status !== 'done' || Date.now() - existing.finishedAt < REPORT_TTL_MS);
      if (!reuse) {
        if (queued() >= MAX_QUEUE) return send(res, 503, { error: 'Fill Check is busy right now. Try again in a few minutes, or open a sample.' });
        if (!allowReport(clientIp(req))) return send(res, 429, { error: 'That is the hourly limit for new reports from your connection. Try again later, or open a sample.' });
      }
      return send(res, 202, jobView(startJob(address, limit)));
    }
    const m = path.match(/^\/api\/report\/([^/]+)$/);
    if (m && req.method === 'GET') {
      const job = jobs.get(decodeURIComponent(m[1]));
      if (!job) return send(res, 404, { error: 'No such report. Start it again.' });
      return send(res, 200, jobView(job));
    }
    const s = path.match(/^\/api\/sample\/([a-z0-9-]+)$/);
    if (s && req.method === 'GET') {
      const file = join(SAMPLES, s[1] + '.json');
      if (!existsSync(file)) return send(res, 404, { error: 'No such sample.' });
      return send(res, 200, await readFile(file, 'utf8'), 'application/json');
    }
    if (path.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

    // Static files
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    const rel = normalize(decodeURIComponent(path === '/' ? '/index.html' : path)).replace(/^([/\\])+/, '');
    const file = join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC) || !existsSync(file)) {
      return send(res, 200, await readFile(join(PUBLIC, 'index.html')), TYPES['.html']); // single-page app
    }
    const type = TYPES[extname(file)] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache','x-content-type-options': 'nosniff' });
    res.end(await readFile(file));
  } catch (err) {
    console.error(err);
    send(res, 500, { error: 'Something went wrong.' });
  }
});

server.listen(config.port, () => {
  console.log(`Fill Check on http://localhost:${config.port}  (data: ${sourceLabel()}, Solana RPC: ${new URL(config.solanaRpc).host})`);
});
