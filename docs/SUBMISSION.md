# Long Tail submission checklist (Trading & Financial Markets)

Deadline: 15 Dec 2026. Listing: https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data

- [x] Superteam Earn profile: https://superteam.fun/earn/t/alextitonis
- [x] Analyst key claimed (12-03) and saved in `.env` locally. It still needs to go into `fly secrets` on the deploy.
- [x] Samples rebuilt with the key (12-03). Rebuild again just before submitting so 24 h moves fill in: `npm run report -- <wallet> 60 --sample <name> "<label>"`
- [ ] Deploy (`fly apps create fillcheck --org personal`, `fly secrets set COINGECKO_API_KEY=... -a fillcheck`, `fly deploy`) and put https://fillcheck.fly.dev in the README
- [x] Public GitHub repo: https://github.com/alextitonis/fillcheck
- [ ] Add 2 to 4 screenshots to `docs/` and link them in the README
- [ ] Demo video, 3 minutes at most (YouTube, Loom or X, viewable by link)
- [ ] Post progress on X, tagging the CoinGecko API and Superteam accounts
- [ ] Submit on the listing page: live link, repo, video

## 3-minute demo script

1. **0:00–0:20 The problem.** "You swapped $500 and the app said 0.5% slippage. What did it really cost? Bot fees, route hops and price impact don't show anywhere. Fill Check finds them."
2. **0:20–0:50 Run it.** Paste a wallet (or connect one) and press Check fills. While it runs, explain: swaps come straight from Solana, and each one is priced against the CoinGecko minute candle before it.
3. **0:50–1:30 The headline.** Point at the all-in cost tile, then the price-cost and fee split. Open "Cost by route": show the same wallet paying different amounts through different aggregators or bots.
4. **1:30–2:00 What happened next.** Show the after-trade chart. Buys that fall within the hour mean the wallet buys the top of spikes.
5. **2:00–2:30 Risk.** Show the token cards: mint and freeze authority, top-10 holders, trust score, and "down X% since first buy".
6. **2:30–2:50 Proof.** Hover a fill to show the market price, your fill price and the range that minute traded in. Click through to Solscan.
7. **2:50–3:00 Close.** "Fill Check: CoinGecko onchain data plus Solana, so your trading costs are visible."
