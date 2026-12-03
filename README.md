# Fill Check

**What did your Solana trades really cost?**

**Live: https://fillcheck.fly.dev** (try a sample, or paste any Solana wallet) · **Demo video (2:28): https://youtu.be/R9xs91-pDtw**

Paste a Solana wallet, or connect one. Fill Check reads the wallet's recent swaps from Solana and prices each fill against the CoinGecko market price the minute before it. It shows:

- **Hidden cost per fill:** what you paid minus what you got, both valued at the market. This covers price impact, pool fees, and the cut a trading bot or router takes. Network fees and tips are counted separately.
- **Cost by route and by trade size:** which aggregator, bot or DEX costs you the most, and how much small trades lose to fixed fees.
- **What the price did next:** the move 5 minutes, 1 hour and 24 hours after each buy and sell, from your side. This tells bad entries apart from bad luck.
- **Token checks:** CoinGecko security and holder data for every token you bought, including mint and freeze authority, honeypot flag, top-10 holder share, trust score, and how far it has fallen since your first buy.
- **What to change:** a short list drawn only from the wallet's own numbers. For example: *"Fills through ‹route› cost N bps all-in vs M bps through ‹route›. Routing those trades the cheaper way would have saved about $X."*

Built for the **Long Tail** hackathon (CoinGecko API × Superteam), Trading & Financial Markets track.

![Report: hidden cost, what to change, cost by route and size](docs/report.jpg)
![What the price did next, and token checks](docs/after-and-tokens.jpg)
![Every fill, with cost and the price after](docs/fills.jpg)

## Run it

Needs Node 20 or newer. No packages to install.

```bash
git clone <this repo> fillcheck && cd fillcheck
cp .env.example .env      # put your CoinGecko API key in COINGECKO_API_KEY
npm start                 # http://localhost:8787
```

Open http://localhost:8787. Paste a wallet address or click a sample.

Command line:

```bash
npm run report -- <wallet address> 40                  # summary in the terminal
npm run report -- <wallet> 40 --sample my-wallet "Me"  # also save as a sample for the web page
npm test                                               # unit tests (swap parsing, cost math)
```

**Without a key** it uses CoinGecko's keyless public onchain endpoint. That works, but at about 10 calls a minute a 20-swap report takes a few minutes. With an Analyst key it takes seconds. Old candles and finished transactions are cached on disk (`.cache/`), so a second run is fast either way.

| Variable | Default | What it does |
|---|---|---|
| `COINGECKO_API_KEY` | empty | Your CoinGecko API key |
| `COINGECKO_PLAN` | `pro` when a key is set | `pro` for paid plans (Analyst, Lite…), `demo` for a Demo key |
| `SOLANA_RPC_URL` | `https://solana-rpc.publicnode.com` | Any Solana mainnet RPC |
| `PORT` | `8787` | Web server port |
| `MAX_SWAPS` | `40` | Swaps per report (the page allows 20, 40 or 100) |

### Deploy

There is a `Dockerfile` and a `fly.toml` (Fly.io builds the image remotely, so you don't need Docker locally):

```bash
fly apps create fillcheck
fly secrets set COINGECKO_API_KEY=... -a fillcheck
fly deploy
```

The public server allows 12 new reports per visitor per hour (`REPORTS_PER_IP_PER_HOUR`) and 20 waiting at once. Reports for the same wallet within 10 minutes come from memory, and samples don't count. `/healthz` is the health check.

## How CoinGecko API is used

CoinGecko data drives every number in the report. All calls go to the onchain API on the `solana` network:

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/tokens/{token}/pools` | Find the pools to price each token from. We take the busiest pool against SOL, USDC or USDT as the reference and drop pools priced more than 5% off it, because fake pools with made-up reserves exist. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute` (`token=`, `currency=usd`, `before_timestamp=`) | The market price just before each fill (the close of the last minute candle before the trade's minute), the range that minute traded in, and the price 5 minutes and 1 hour later. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | Fallback price for thin markets, and the price 24 hours after the trade. |
| `GET /onchain/networks/solana/tokens/{token}/info` | Token name and symbol, `gt_score`, holder count and distribution, mint and freeze authority, honeypot flag, developer holding. These become the risk flags. |
| `GET /onchain/networks/solana/pools/{pool}/trades` | For fills from the last day, find the same transaction in CoinGecko's trade record. Its USD value splits the cost into what happened inside the pool (price move + impact) and what was taken on top (router or bot fee, extra hops). These fills get a ✓. |
| `GET /onchain/simple/networks/solana/token_price/{tokens}` | Today's price, to show how far each token has moved since you first bought it. |

Dead tokens still have their pool history in CoinGecko, so fills in tokens that have since rugged are priced too. A backtest or wallet review that only uses live tokens misses those.

Data is attributed on the page ("Market data by CoinGecko", with a link to the CoinGecko API) next to the header and in the footer.

## How Solana is used

- **Swaps come straight from Solana.** `getSignaturesForAddress` lists the wallet's transactions, and `getTransaction` (`jsonParsed`) loads each one. Fill Check keeps successful transactions that ran a known DEX or aggregator program (Jupiter, Raydium, Orca, Meteora, Pump.fun, PumpSwap, Phoenix, OKX DEX, DFlow, and 20 more). It then reads the wallet's own balance changes, both native SOL and every token account it owns, to get exactly what went out and what came in.
- **SOL accounting:** native SOL and wrapped SOL count as one leg. Rent for token accounts opened or closed in the swap is a refundable deposit, so it isn't counted as cost. The network fee is reported only when the wallet paid it. A small SOL change next to a token-to-token swap counts as tips.
- **Routes:** the programs a transaction ran give the route (aggregator, DEX, or an unknown router program, usually a trading bot) so costs can be compared per route.
- **Wallet connect:** the page uses the Wallet Standard (Phantom, Solflare, Backpack and others) to read the connected address. It only reads. Nothing is ever signed.

## How the numbers are worked out

For a fill where you paid `a` of asset A and got `b` of asset B at time `t`:

```
pA, pB    = close of the last CoinGecko minute candle before t's minute (USD)
cost      = a·pA − b·pB                    (USD)
cost bps  = cost / (a·pA) × 10,000
fees      = (network fee + tips in SOL) × SOL price at t
after h   = price of the traded token h later vs pA or pB, signed so that "up after a buy" or
            "down after a sell" is positive
```

Guard rails, so the numbers stay right:

- A market with no minute candle in the 30 minutes before the fill falls back to the hour candle and is marked as thin. A token with no pool history at all is listed as unpriced, never guessed.
- A "cost" over 50% means the price data doesn't match the trade (wrong pool, broken token), so it is shown with a `?` and **left out of the totals**.
- Memecoins can move 10 to 40% inside one minute. When the fill's own minute traded over a range wider than 5%, or the last price was old, the fill is marked `~` (rough). It still counts toward the totals, because the wallet really paid it. Route advice ("what to change") compares only the median of calm fills, and only says something when each route has at least 3 of them.
- Stablecoins (USDC, USDT) count as $1.
- Each fill links to Solscan, and hovering a cost shows the market price, your fill price and the range that minute traded in, so every number can be checked by hand.

**Checked against CoinGecko's own trade records.** CoinGecko's pool `trades` endpoint values each onchain trade in USD. Fill Check does this check in the report itself: recent fills found there get a ✓ and their cost split into pool and on-top parts. In every match we looked at, our cost covered CoinGecko's recorded price move and never contradicted it. Example: a wallet sold 710,954 GROKTIMUS for 36.05 USDT through a bot router (GROKTIMUS → SOL → USDT). Fill Check valued the tokens at $36.69 the minute before, so the cost was $0.64. CoinGecko's trade record for the same transaction values the GROKTIMUS → SOL leg at $36.19, which puts price impact at $0.50 and leaves $0.14 for the SOL → USDT hop. The two add up to the same $0.64.

Limits: the reference price is the last trade price in the busiest pool, not a quote for your size. For a large order in a thin pool, part of the "cost" is the real price impact you would pay anywhere. That is still a cost of the trade, but routing alone won't remove it. Token checks are as of today, not as of the day you bought.

## Project layout

```
src/solana.js      read and parse swaps from Solana RPC
src/venues.js      DEX / aggregator program IDs → route names
src/coingecko.js   CoinGecko onchain API client (paid, Demo or keyless host), rate limited + disk cache
src/prices.js      pool choice, price before the fill, price after
src/report.js      cost, markouts, risk flags, grouping, "what to change"
src/server.js      web server + job API (progress while a report runs)
public/            the web page (plain HTML/CSS/JS, no build step)
scripts/report.js  command line report and sample maker
test/              unit tests
```

## Built during the hackathon

All of Fill Check was written from scratch from 3 December 2026, inside the Long Tail build window (1 to 15 December). It is a new project, not an extension of an earlier one.

## License

MIT
