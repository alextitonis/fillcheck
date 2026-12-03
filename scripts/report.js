// Command line: npm run report -- <wallet> [maxSwaps] [--sample name "Label"]
// Prints a summary. With --sample, saves the report to samples/<name>.json for the "Try a sample" buttons.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeWallet } from '../src/report.js';
import { isAddress } from '../src/solana.js';
import { ROOT } from '../src/config.js';

const args = process.argv.slice(2);
const address = args[0];
if (!isAddress(address)) {
  console.error('usage: npm run report -- <solana wallet> [maxSwaps] [--sample name "Label"]');
  process.exit(1);
}
const max = Number(args[1]) > 0 ? Number(args[1]) : 40;
const si = args.indexOf('--sample');

let last = '';
const r = await analyzeWallet(address, {
  maxSwaps: max,
  onProgress: (p) => {
    const line = `${p.step} ${p.done}/${p.total}`;
    if (line !== last) process.stderr.write(`\r${line}        `);
    last = line;
  },
});
process.stderr.write('\n');

const t = r.totals;
const bps = (x) => (x == null ? '-' : `${x.toFixed(0)} bps`);
console.log(`${t.swapsFound} swaps, ${t.priced} priced, $${t.volumeUsd.toFixed(2)} traded`);
console.log(`hidden cost $${t.costUsd.toFixed(2)} (${bps(t.costBps)}), fees+tips $${t.feesUsd.toFixed(2)} (${bps(t.feesBps)}), all-in ${bps(t.allInBps)}`);
for (const g of r.byRoute) console.log(`  ${g.key}: ${g.count} fills, $${g.volumeUsd.toFixed(0)}, all-in ${bps(g.allInBps)}`);
for (const f of r.fixes) console.log('- ' + f);

if (si >= 0) {
  const name = args[si + 1];
  if (!/^[a-z0-9-]+$/.test(name || '')) {
    console.error('sample name must be lowercase letters, digits and dashes');
    process.exit(1);
  }
  r.sampleLabel = args[si + 2] || name;
  const file = join(ROOT, 'samples', `${name}.json`);
  writeFileSync(file, JSON.stringify(r));
  console.log('saved', file);
}
