// Fill Check web app: start a report, show progress, render the result.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isAddress = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

// ---------- formatting ----------
function usd(x, signed = false) {
  if (x == null || !isFinite(x)) return '–';
  const a = Math.abs(x);
  const s = a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (a / 1e3).toFixed(1) + 'k' : a >= 100 ? a.toFixed(0) : a >= 1 ? a.toFixed(2) : a.toFixed(3);
  const sign = x < 0 ? '-' : signed && x > 0 ? '+' : '';
  return `${sign}$${s}`;
}
function bps(x, signed = false) {
  if (x == null || !isFinite(x)) return '–';
  const r = Math.round(x);
  return `${signed && r > 0 ? '+' : ''}${r.toLocaleString('en-US')} bps`;
}
function pctFromBps(x) {
  if (x == null || !isFinite(x)) return '';
  return `${(x / 100).toFixed(2)}%`;
}
function amount(x) {
  if (x == null) return '–';
  const a = Math.abs(x);
  if (a >= 1e9) return (x / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (x / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (x / 1e3).toFixed(1) + 'k';
  if (a >= 1) return x.toFixed(2);
  return x.toPrecision(3);
}
function price(x) {
  if (x == null || !isFinite(x)) return '–';
  if (x >= 1) return '$' + x.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return '$' + x.toPrecision(4);
}
function when(ts) {
  const d = new Date(ts * 1000);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '');
const solscan = (sig) => `https://solscan.io/tx/${encodeURIComponent(sig)}`;

// ---------- tooltip ----------
const tip = $('#tip');
function showTip(el, x, y) {
  tip.innerHTML = el.dataset.tip;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let left = x + 14;
  let top = y + 14;
  if (left + r.width > innerWidth - 8) left = x - r.width - 14;
  if (top + r.height > innerHeight - 8) top = y - r.height - 14;
  tip.style.left = Math.max(8, left) + 'px';
  tip.style.top = Math.max(8, top) + 'px';
}
document.addEventListener('pointermove', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (el) showTip(el, e.clientX, e.clientY);
  else tip.hidden = true;
});
document.addEventListener('focusin', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (el) { const r = el.getBoundingClientRect(); showTip(el, r.right, r.top); }
});
document.addEventListener('focusout', () => { tip.hidden = true; });

// ---------- wallet connect (Wallet Standard, with injected-provider fallback) ----------
const standardWallets = [];
function registerWallet(w) {
  if (w?.chains?.some((c) => c.startsWith('solana:')) && w.features?.['standard:connect'] && !standardWallets.includes(w)) standardWallets.push(w);
}
window.addEventListener('wallet-standard:register-wallet', (e) => {
  try { e.detail({ register: (...ws) => { ws.forEach(registerWallet); return () => {}; } }); } catch { /* ignore */ }
});
try {
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register: (...ws) => { ws.forEach(registerWallet); return () => {}; } } }));
} catch { /* ignore */ }

async function connectWallet() {
  if (standardWallets.length) {
    const w = standardWallets[0];
    const res = await w.features['standard:connect'].connect();
    const acct = (res?.accounts || w.accounts || [])[0];
    if (acct?.address) return acct.address;
  }
  const injected = window.phantom?.solana || window.solflare || window.backpack || window.solana;
  if (injected?.connect) {
    const r = await injected.connect();
    const pk = r?.publicKey || injected.publicKey;
    if (pk) return pk.toString();
  }
  throw new Error('No Solana wallet found in this browser. Paste an address instead.');
}

$('#connect').addEventListener('click', async () => {
  try {
    const addr = await connectWallet();
    $('#address').value = addr;
    start(addr);
  } catch (e) {
    showError(e.message || String(e));
  }
});

// ---------- running a report ----------
let polling = null;
function showError(msg) {
  const el = $('#error');
  el.textContent = msg;
  el.hidden = !msg;
}
function setProgress(p) {
  $('#progress').hidden = false;
  const frac = p?.total ? Math.min(1, p.done / p.total) : 0;
  // Reading swaps is the first ~30%, pricing ~65%, token checks the rest.
  const base = /Reading/.test(p?.step) ? 0.03 + frac * 0.3 : /Pricing/.test(p?.step) ? 0.33 + frac * 0.62 : /risk/.test(p?.step) ? 0.96 : 0.02;
  $('#progress-fill').style.width = `${Math.round(base * 100)}%`;
  $('#progress-text').textContent = p?.total ? `${p.step}: ${p.done} of ${p.total}` : p?.step || 'Working…';
}

async function start(address) {
  showError('');
  if (!isAddress(address)) return showError('That does not look like a Solana address.');
  clearInterval(polling);
  $('#go').disabled = true;
  $('#report').hidden = true;
  setProgress({ step: 'Starting' });
  const url = new URL(location.href);
  url.searchParams.set('wallet', address);
  url.searchParams.delete('sample');
  history.replaceState(null, '', url);
  try {
    const res = await fetch('/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address, limit: Number($('#limit').value) }) });
    const job = await res.json();
    if (!res.ok) throw new Error(job.error || 'Could not start the report.');
    await poll(job.id);
  } catch (e) {
    $('#progress').hidden = true;
    $('#go').disabled = false;
    showError(e.message || String(e));
  }
}

function poll(id) {
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const res = await fetch(`/api/report/${encodeURIComponent(id)}`);
        const job = await res.json();
        if (!res.ok) throw new Error(job.error || 'Report lost.');
        if (job.status === 'done') {
          clearInterval(polling);
          $('#progress').hidden = true;
          $('#go').disabled = false;
          render(job.result);
          resolve();
        } else if (job.status === 'error') {
          throw new Error(`The report failed: ${job.error}`);
        } else setProgress(job.progress);
      } catch (e) {
        clearInterval(polling);
        reject(e);
      }
    };
    polling = setInterval(tick, 1500);
    tick();
  });
}

$('#form').addEventListener('submit', (e) => {
  e.preventDefault();
  start($('#address').value.trim());
});

async function loadSample(id) {
  showError('');
  const res = await fetch(`/api/sample/${encodeURIComponent(id)}`);
  if (!res.ok) return showError('That sample is missing.');
  const r = await res.json();
  const url = new URL(location.href);
  url.searchParams.set('sample', id);
  url.searchParams.delete('wallet');
  history.replaceState(null, '', url);
  render(r);
}

// ---------- charts ----------
const ICON = {
  fix: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M13 6l6 6-6 6"/></svg>',
  bad: '<svg width="14" height="14" viewBox="0 0 24 24" aria-label="Serious risk" role="img"><circle cx="12" cy="12" r="10" fill="var(--critical)"/><path d="M12 7v6M12 16.5v.5" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>',
  warn: '<svg width="14" height="14" viewBox="0 0 24 24" aria-label="Warning" role="img"><path d="M12 3l10 18H2z" fill="var(--warning)"/><path d="M12 10v5M12 18v.3" stroke="#3a2a00" stroke-width="2.4" stroke-linecap="round"/></svg>',
  ok: '<svg width="14" height="14" viewBox="0 0 24 24" aria-label="No flags" role="img"><circle cx="12" cy="12" r="10" fill="var(--good)"/><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/** Horizontal bars of all-in cost (bps) per group, with a zero line when some are negative. */
function hbars(groups) {
  const rows = groups.filter((g) => g.allInBps != null);
  if (!rows.length) return '<p class="empty">Not enough priced fills.</p>';
  const lo = Math.min(0, ...rows.map((g) => g.allInBps));
  const hi = Math.max(0, ...rows.map((g) => g.allInBps));
  const span = hi - lo || 1;
  const zero = ((0 - lo) / span) * 100;
  return `<div class="hbars">${rows.map((g) => {
    const v = g.allInBps;
    const w = (Math.abs(v) / span) * 100 * 0.78; // leave room for the value label
    const left = v >= 0 ? zero * 0.78 + (zero ? 0 : 0) : zero * 0.78 - w;
    const tipHtml = `<b>${esc(g.key)}</b>${g.count} fill${g.count > 1 ? 's' : ''}, ${usd(g.volumeUsd)} traded<br>Price cost ${bps(g.costBps)} (${usd(g.costUsd)})<br>Fees and tips ${usd(g.feesUsd)}<br>All-in ${bps(v)} · median fill ${bps(g.medianBps)}${g.cleanCount ? `<br>Typical fill in a calm minute: ${bps(g.cleanMedianAllInBps)} (${g.cleanCount})` : ''}`;
    const valLeft = v >= 0 ? left + w + 1.5 : left - 1.5;
    return `<div class="hbar hit" tabindex="0" data-tip="${esc(tipHtml)}">
      <span class="lab" title="${esc(g.key)}">${esc(g.key)} <span class="muted">· ${g.count}</span></span>
      <span class="track">
        ${lo < 0 ? `<span class="zero" style="left:${zero * 0.78}%"></span>` : ''}
        <span class="fill${v < 0 ? ' neg' : ''}" style="left:${left}%;width:${Math.max(w, 0.4)}%"></span>
        <span class="val num" style="${v >= 0 ? `left:${valLeft}%` : `right:${100 - valLeft}%`}">${bps(v)}</span>
      </span>
    </div>`;
  }).join('')}</div>`;
}

/** Diverging columns: average move after trades at each horizon, from the trader's side. */
function markoutChart(title, summary, horizons, kind) {
  // Median: one memecoin that doubles in 5 minutes would swamp an average.
  const MIN_N = 3; // a median of one or two trades says nothing
  const vals = horizons.map((h) => ((summary?.[h.key]?.n || 0) >= MIN_N ? summary[h.key].median : null));
  const has = vals.some((v) => v != null);
  if (!has) return `<div><h4>${esc(title)}</h4><p class="empty">No ${kind} with enough time passed yet.</p></div>`;
  const W = 300, H = 190, padL = 8, padR = 8, top = 22, bottom = 30;
  const maxAbs = Math.max(50, ...vals.filter((v) => v != null).map(Math.abs));
  const plotH = H - top - bottom;
  const y0 = top + plotH / 2;
  const scale = (plotH / 2 - 18) / maxAbs; // room for the value label past the bar end
  const bw = (W - padL - padR) / horizons.length;
  const bars = horizons.map((h, i) => {
    const s = summary[h.key];
    const v = vals[i];
    const cx = padL + bw * i + bw / 2;
    const label = `<text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(h.label)}</text>`;
    if (v == null) return `${label}<text x="${cx}" y="${y0 - 6}" text-anchor="middle">${s?.n ? `only ${s.n}` : 'not yet'}</text>`;
    const hgt = Math.max(1.5, Math.abs(v) * scale);
    const w = Math.min(46, bw * 0.5);
    const x = cx - w / 2;
    const yTop = v >= 0 ? y0 - hgt : y0;
    const r = 4;
    // Rounded end away from the zero line.
    const path = v >= 0
      ? `M${x},${y0} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + w - r} Q${x + w},${yTop} ${x + w},${yTop + r} V${y0} Z`
      : `M${x},${y0} V${y0 + hgt - r} Q${x},${y0 + hgt} ${x + r},${y0 + hgt} H${x + w - r} Q${x + w},${y0 + hgt} ${x + w},${y0 + hgt - r} V${y0} Z`;
    const tipHtml = `<b>${esc(title)} · after ${esc(h.label)}</b>Median ${bps(v, true)} (${pctFromBps(v)})<br>Average ${bps(s.mean, true)}<br>Went your way in ${Math.round((s.wentYourWay || 0) * 100)}% of ${s.n}`;
    const ty = v >= 0 ? yTop - 6 : y0 + hgt + 14;
    return `<g class="hit" tabindex="0" data-tip="${esc(tipHtml)}">
      <rect x="${cx - bw / 2}" y="${top}" width="${bw}" height="${plotH}" fill="transparent"/>
      <path d="${path}" class="${v >= 0 ? 'bar-good' : 'bar-bad'}"/>
      <text class="v num" x="${cx}" y="${ty}" text-anchor="middle">${bps(v, true)}</text>
    </g>${label}`;
  }).join('');
  return `<div><h4>${esc(title)} <span class="muted" style="font-weight:400">· ${summary[horizons[0].key]?.n || 0} trade${(summary[horizons[0].key]?.n || 0) === 1 ? '' : 's'}</span></h4>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}: average price move after the trade">
      <line class="gridline" x1="${padL}" x2="${W - padR}" y1="${top}" y2="${top}"/>
      <line class="gridline" x1="${padL}" x2="${W - padR}" y1="${top + plotH}" y2="${top + plotH}"/>
      <line class="axis" x1="${padL}" x2="${W - padR}" y1="${y0}" y2="${y0}"/>
      ${bars}
    </svg></div>`;
}

// ---------- report ----------
function flagList(t) {
  if (!t.flags.length) return `<li>${ICON.ok}<span class="ok">No risk flags</span></li>`;
  return t.flags.map((f) => `<li>${f.level === 'bad' ? ICON.bad : ICON.warn}<span>${esc(f.text)}</span></li>`).join('');
}

function tokenCard(t) {
  const img = t.image && /^https:\/\//.test(t.image) ? `<img src="${esc(t.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="ph"></span>';
  const change = t.changeSinceFirstBuyPct;
  const facts = [
    t.boughtUsd ? `bought ${usd(t.boughtUsd)}` : 'sold only',
    t.gtScore != null ? `trust ${Math.round(t.gtScore)}/100` : null,
    t.holders != null ? `${t.holders.toLocaleString('en-US')} holders` : null,
  ].filter(Boolean).join(' · ');
  return `<div class="tok">
    <div class="t">${img}<div style="min-width:0">
      <div class="name">${esc(t.symbol)} ${change != null ? `<span class="num ${change >= 0 ? 'pos' : 'negv'}" style="font-weight:500;font-size:13px">${change >= 0 ? '+' : ''}${change.toFixed(0)}% since first buy</span>` : ''}</div>
      <div class="m">${esc(facts)}</div>
    </div></div>
    <ul>${flagList(t)}</ul>
  </div>`;
}

function fillRow(f, worstSet) {
  const sideLabel = { buy: 'Buy', sell: 'Sell', swap: 'Swap', convert: 'Convert' }[f.side] || f.side;
  const mo = (k) => {
    const v = f.markouts?.[k];
    return v == null ? '<span class="muted">–</span>' : `<span class="${v >= 0 ? 'pos' : 'negv'}">${bps(v, true)}</span>`;
  };
  const cost = !f.priced ? '<span class="muted">no price</span>'
    : f.outlier ? `<span class="muted" title="Price data doesn't match this trade, left out of totals">${bps(f.costBps)}?</span>`
      : `<span class="${f.costBps > 0 ? '' : 'pos'}">${f.check ? '<span class="ok" aria-label="Checked against CoinGecko trade record">✓ </span>' : ''}${f.volatile || f.stale ? '~' : ''}${bps(f.costBps)}</span>`;
  const tipHtml = f.arrivalPrice != null
    ? `<b>${esc(sideLabel)} ${esc(f.side === 'sell' ? f.paid.symbol : f.got.symbol)}</b>Market just before: ${price(f.arrivalPrice)}<br>Your fill: ${price(f.fillPrice)}${f.minuteRange ? `<br>That minute traded ${price(f.minuteRange.low)} to ${price(f.minuteRange.high)}` : ''}${f.stale ? '<br>Thin market: last price was over 30 min old' : ''}${f.volatile ? `<br>That minute moved ${((f.minuteRange.high / f.minuteRange.low - 1) * 100).toFixed(0)}%, so this cost is rough` : ''}${f.check ? `<br><br><b>✓ Found in CoinGecko's trade record</b>CoinGecko valued this trade at ${usd(f.check.cgTradeUsd)}.<br>Inside the pool (price move + impact): ${bps(f.check.inPoolBps)}<br>Taken on top (router or bot fee, extra hops): ${bps(f.check.onTopBps)}` : ''}`
    : `<b>${esc(sideLabel)}</b>No market price for this fill`;
  return `<tr class="${worstSet.has(f.signature) ? 'worst' : ''}">
    <td class="num">${when(f.time)}</td>
    <td><span class="pill">${esc(sideLabel)}</span></td>
    <td class="r num">${amount(f.paid.amount)} ${esc(f.paid.symbol)}</td>
    <td class="r num">${amount(f.got.amount)} ${esc(f.got.symbol)}</td>
    <td class="r num">${f.valuePaid != null ? usd(f.valuePaid) : '–'}</td>
    <td>${esc(f.route)}</td>
    <td class="r num hit" tabindex="0" data-tip="${esc(tipHtml)}">${cost}</td>
    <td class="r num">${f.priced ? usd(f.costUsd) : '–'}</td>
    <td class="r num">${f.priced ? usd(f.feesUsd) : '–'}</td>
    <td class="r num">${mo('m5')}</td>
    <td class="r num">${mo('h1')}</td>
    <td class="r num">${mo('h24')}</td>
    <td><a href="${solscan(f.signature)}" target="_blank" rel="noopener" aria-label="Open on Solscan">${esc(short(f.signature))}</a></td>
  </tr>`;
}

function render(r) {
  const t = r.totals;
  const el = $('#report');
  const worstSet = new Set(r.worst || []);
  const range = t.from ? `${when(t.from)} to ${when(t.to)}` : '';
  const skippedN = Object.values(r.skipped || {}).reduce((a, b) => a + b, 0);

  el.innerHTML = `
    <div class="rhead">
      <div>
        <h2>${r.sampleLabel ? esc(r.sampleLabel) : 'Fill report'}</h2>
        <div class="who">${esc(r.address)}</div>
        <div class="meta">${esc(range)} · ${t.swapsFound} swaps read from ${r.scanned} transactions · made ${esc(new Date(r.generatedAt).toLocaleString())}</div>
      </div>
      <div class="actions">
        <button class="ghost" id="copy-link" type="button">Copy link</button>
        <button class="ghost" id="dl" type="button">Download JSON</button>
      </div>
    </div>

    ${t.swapsFound === 0 ? `<div class="card"><h3>No swaps found</h3><p class="sub">We read ${r.scanned} recent transactions and none was a DEX swap from this wallet${skippedN ? ` (${skippedN} skipped: transfers, failed or other)` : ''}.</p></div>` : `
    <div class="tiles">
      <div class="tile hero-tile"><div class="k">Hidden cost, all-in</div><div class="v num">${usd(t.costUsd + t.feesUsd)}</div><div class="s">${bps(t.allInBps)} of ${usd(t.volumeUsd)} traded</div></div>
      <div class="tile"><div class="k">Price cost (slippage, routing, bot fees)</div><div class="v num">${usd(t.costUsd)}</div><div class="s">${bps(t.costBps)} · median fill ${bps(t.medianCostBps)}</div></div>
      <div class="tile"><div class="k">Network fees and tips</div><div class="v num">${usd(t.feesUsd)}</div><div class="s">${bps(t.feesBps)}</div></div>
      <div class="tile"><div class="k">Swaps checked</div><div class="v num">${t.priced}</div><div class="s">${[t.unpriced + t.outliers ? `${t.unpriced + t.outliers} without a reliable price` : 'all priced', t.volatile ? `${t.volatile} in a wild minute (~)` : ''].filter(Boolean).join(' · ')}</div></div>
    </div>

    <div class="card">
      <h3>What to change</h3>
      <p class="sub">Only what this wallet's own fills show.</p>
      ${r.fixes.length ? `<ul class="fixes">${r.fixes.map((x) => `<li>${ICON.fix}<span>${esc(x)}</span></li>`).join('')}</ul>` : '<p class="empty">Nothing stands out. Your fills are close to the market.</p>'}
    </div>

    <div class="grid2" style="margin-bottom:16px">
      <div class="card"><h3>Cost by route</h3><p class="sub">All-in cost per route, as basis points of the amount traded. 100 bps = 1%.</p>${hbars(r.byRoute)}</div>
      <div class="card"><h3>Cost by trade size</h3><p class="sub">Small trades pay more of their size in fixed fees.</p>${hbars(r.bySize)}</div>
    </div>

    <div class="card">
      <h3>What the price did next</h3>
      <p class="sub">Median price move after your trades, from your side: up after a buy or down after a sell counts as your way.</p>
      <div class="mo">
        ${markoutChart('After buys', r.markouts.buys, r.horizons, 'buys')}
        ${markoutChart('After sells', r.markouts.sells, r.horizons, 'sells')}
      </div>
      <div class="legend"><span><i style="background:var(--div-good)"></i>Went your way</span><span><i style="background:var(--div-bad)"></i>Went against you</span></div>
    </div>

    <div class="card">
      <h3>Tokens you traded</h3>
      <p class="sub">Security and holder checks from CoinGecko, as of today.</p>
      ${r.tokens.length ? `<div class="tokens">${r.tokens.map(tokenCard).join('')}</div>` : '<p class="empty">Only SOL and stablecoins.</p>'}
    </div>

    <div class="card">
      <h3>Every fill</h3>
      <p class="sub">Cost = what you paid minus what you got, both valued at the market price the minute before. Hover a cost for the prices. The 5 most expensive fills are marked.${t.checked?.count ? ` <b>✓ ${t.checked.count} fill${t.checked.count > 1 ? 's' : ''}</b> were found in CoinGecko's own trade records: on those, ${bps(t.checked.inPoolBps)} went to the pool (price move + impact) and ${bps(t.checked.onTopBps)} was taken on top by routers or bots.` : ''}</p>
      <div class="tabs" role="group" aria-label="Filter fills">
        <button type="button" data-f="all" aria-pressed="true">All</button>
        <button type="button" data-f="worst" aria-pressed="false">Most expensive</button>
        <button type="button" data-f="buy" aria-pressed="false">Buys</button>
        <button type="button" data-f="sell" aria-pressed="false">Sells</button>
      </div>
      <div class="tablewrap"><table>
        <thead><tr><th>Time</th><th>Side</th><th class="r">Paid</th><th class="r">Got</th><th class="r">Size</th><th>Route</th><th class="r">Cost</th><th class="r">Cost $</th><th class="r">Fees $</th><th class="r">5 min</th><th class="r">1 hour</th><th class="r">24 h</th><th>Tx</th></tr></thead>
        <tbody id="fills"></tbody>
      </table></div>
    </div>`}

    <div class="card method">
      <details>
        <summary>How this is worked out</summary>
        <p><b>Swaps</b> are read from Solana: the wallet's recent transactions, keeping successful ones that ran a known DEX or aggregator and moved exactly one asset out and one in. SOL and wrapped SOL count as one. Rent for opening token accounts is a refundable deposit, so it is not counted as cost.</p>
        <p><b>Market price</b> for each asset is the close of the last CoinGecko minute candle before the trade's minute, in the busiest pool against SOL, USDC or USDT that traded then. Thin markets with no candle in 30 minutes fall back to the hour candle and are marked. Stablecoins count as $1.</p>
        <p><b>Cost</b> = value of what you paid minus value of what you got, both at those prices. It includes price impact, pool fees, and fees a trading bot or router takes. Network fees and tips are shown on their own. A "cost" over 50% means the data doesn't match the trade, so it's left out of totals. When the trade's own minute moved more than 5%, or the last price was old, the cost is marked ~ (rough): it stays in the totals, since you paid it, but route advice uses only calm fills.</p>
        <p><b>Checked fills (✓)</b>: for fills from the last day, Fill Check looks the transaction up in CoinGecko's trade record for that pool. CoinGecko's USD value of the trade splits the cost into what happened inside the pool (price move and impact) and what was taken on top of it (a router or bot fee, extra hops).</p>
        <p><b>After the trade</b>: the same pool's price 5 minutes, 1 hour and 24 hours later. <b>Token checks</b> come from CoinGecko's token info: mint and freeze authority, honeypot flag, holder spread and trust score, as of today.</p>
        <p>Data: ${esc(r.dataSource)}. Report took ${(r.tookMs / 1000).toFixed(0)} s.</p>
      </details>
    </div>`;

  el.hidden = false;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const body = $('#fills');
  const drawFills = (mode) => {
    if (!body) return;
    let list = r.fills;
    if (mode === 'worst') list = r.fills.filter((f) => worstSet.has(f.signature)).sort((a, b) => b.costUsd - a.costUsd);
    if (mode === 'buy') list = r.fills.filter((f) => f.side === 'buy' || f.side === 'swap');
    if (mode === 'sell') list = r.fills.filter((f) => f.side === 'sell');
    body.innerHTML = list.length ? list.map((f) => fillRow(f, worstSet)).join('') : '<tr><td colspan="13" class="muted">None.</td></tr>';
  };
  drawFills('all');
  el.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    el.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    drawFills(b.dataset.f);
  }));
  $('#copy-link').addEventListener('click', async (e) => {
    try { await navigator.clipboard.writeText(location.href); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy failed'; }
    setTimeout(() => { e.target.textContent = 'Copy link'; }, 1500);
  });
  $('#dl').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fillcheck-${r.address.slice(0, 8)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}

// ---------- boot ----------
(async () => {
  try {
    const cfg = await (await fetch('/api/config')).json();
    $('#source').textContent = `Source: ${cfg.dataSource}.`;
    if (cfg.samples?.length) {
      $('#samples').innerHTML = 'Or try a sample: ' + cfg.samples.map((s) => `<button type="button" class="link" data-sample="${esc(s.id)}">${esc(s.label)}</button>`).join('');
      $('#samples').querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => loadSample(b.dataset.sample)));
    }
  } catch { /* server config is optional */ }
  const q = new URLSearchParams(location.search);
  if (q.get('sample')) loadSample(q.get('sample'));
  else if (q.get('wallet')) {
    $('#address').value = q.get('wallet');
    start(q.get('wallet'));
  }
})();
