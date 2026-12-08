# Liquidity Divergence Lens

![Two price lines start together, then diverge — CEX flat, Solana rising](screenshots/hero.jpg)

**The price you see isn't the price you can trade on Solana.**

For tokenized stocks, ETFs and gold, this dashboard compares what you get
trading on Solana DEXes against centralized exchanges: the premium or
discount in basis points, Solana's share of volume, and how much wider the
bid/ask spread runs on-chain.

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail)
(CoinGecko API x Superteam Earn), **Analytics, Data & Media** track.
Submissions close 15 Dec 2026 23:59 UTC; results 22 Dec 2026.

## Headline findings (snapshot 8 Dec 2026, 20:59 UTC — right at the US market close)

- **Premiums: −32.8 to +33.9 bps.** NVDA +33.9, META −32.8. The series is
  young (one point every 30 minutes) and this snapshot lands on the close,
  which is where the premium is expected to move.
- **Solana spreads run 1.7–27× wider than CEX.** META: 14.5% on Solana vs
  0.54% on CEX (26.7×). AAPL: 7.4% vs 0.36% (20.8×).
- **Solana is a thin slice of every asset: 1.5–11.3% of 24h volume**
  (excluding gold, which has no Solana market). TSLA is the highest at 11.3%.
- **Gold (XAU) has zero Solana presence** — $409.5M of 24h volume, none of
  it on a Solana DEX.

The premium is expected to blow out when US markets close and over weekends,
when CEX reference prices freeze and Solana keeps trading. That is a
hypothesis, not an observation yet: the history charts track it as the
collector runs, and the series does not cover a full close or weekend yet.

## Sharing

Every asset detail has a share bar: download a 1200×675 share card as PNG
or SVG (one big number, the venue colours, source line included) or copy a
pre-written post text for X. The overview has a "Copy headline summary"
button with the same treatment. The hero also shows whether the US market is
open or closed right now, and every view shows the snapshot time and age.

## Screenshots

![Overview — 8 tokenized assets](screenshots/overview.png)

![Asset detail — Meta (META)](screenshots/detail-meta.png)

![Methodology](screenshots/methodology.png)

![Mobile layout, 390 px](screenshots/mobile.png)

## Setup

No build step, no dependencies. The app is static HTML/CSS/vanilla JS and
reads the JSON files in `data/`.

```bash
git clone https://github.com/pikyoe/liquidity-divergence-lens.git
cd liquidity-divergence-lens
python3 -m http.server 8000
```

Open http://localhost:8000/app/ — click any row for the asset detail, or open
`app/?asset=meta-platforms` directly. (Opening `app/index.html` straight
from disk does not work: the browser blocks `fetch` of local files, so
serve the repo over HTTP.)

## Refresh the data

The shipped `data/` files are a snapshot from 8 Dec 2026. To re-snapshot:

```bash
cp .env.example .env   # then put your CoinGecko Pro API key in .env
sh refresh.sh          # runs collector.py: 8 assets, ~10 seconds
```

Or run `python3 collector.py` directly. It appends one timestamped row per
asset to `data/history.jsonl` and overwrites
`data/divergence-snapshot.json`, then reload the page. To keep the history
growing, run it every 30 minutes (cron):

```cron
*/30 * * * * cd /path/to/liquidity-divergence-lens && python3 collector.py >> collector.log 2>&1
```

Never commit `.env` — it is gitignored. A leaked key disqualifies the entry.

## env.example

```text
COINGECKO_API_KEY=your-coingecko-pro-api-key-here
```

Get a key from the [CoinGecko API](https://www.coingecko.com/en/api) (the
hackathon's Analyst plan is free for registered builders until 31 Dec 2026).
The key is only read by `collector.py` / `probe.py` and passed to curl in a
mode-600 temp config file; it never appears in the app, in logs, or in the repo.

## How CoinGecko API is used

Every number in the dashboard comes from the CoinGecko Pro API:

- `/rwas/list` — the universe of tokenized assets (1,912: 1,584 stocks,
  316 ETFs, 12 commodities). The basket is 8 of the largest: NVDA, TSLA,
  AAPL, MSFT, AMZN, GOOGL, META and XAU (gold).
- `/rwas/{id}/tickers` — the workhorse. For each asset it lists every market
  with price, 24h volume and bid/ask spread. CEX and Solana prices, the
  premium, the volume share and the spreads are all computed from this feed.
- `/rwas/{id}/market_chart` — reference price history for the tokenized asset
  (used during the prototype to sanity-check the tickers feed).

CoinGecko data is the product here, not a decoration: remove the API and
there is no dashboard. Attribution ("Powered by CoinGecko API") is shown on
every data view.

## How Solana is used

Solana is the other half of every comparison. A market counts as a Solana DEX
when its identifier contains raydium, orca, meteora, whirlpool, phoenix or
lifinity, or is byreal or pancakeswap-v3-solana; the dashboard shows each asset's Solana VWAP, Solana volume share,
Solana spread and the per-market Solana DEX breakdown (Raydium CLMM, Orca,
Meteora, …). The whole question the project asks — can you actually trade a
tokenized stock on Solana at the quoted price? — is only answerable with
Solana onchain market data.

One thing we checked and deliberately do not use: CoinGecko's onchain token
endpoints do not index RWA mints (both NVDA Solana mints return 404,
including on GeckoTerminal), so there is no onchain pool-depth data for these
assets. Everything here comes from the tickers feed.

## How the numbers are made

- **VWAP.** Each venue's price is the volume-weighted average of
  `converted_last.usd` across its markets, weighted by
  `converted_volume.usd`. The raw `last` field is never used: it is quoted
  in the pair's target currency, so SOL pairs read ~2.17 and would corrupt
  the average.
- **Premium (bps).** (Solana VWAP − CEX VWAP) / CEX VWAP × 10,000. Positive
  means you pay more on Solana.
- **Solana share.** Solana DEX 24h volume / total 24h volume.
- **Spread.** Average `bid_ask_spread_percentage` across the venue's markets.
  Spread ratio = Solana spread / CEX spread.
- **Other venues.** Markets that are neither a named CEX nor a Solana DEX —
  mostly on-chain DEXes outside Solana — are counted separately and shown in
  the asset detail with their share of volume. They belong to neither side of
  the comparison, so the CEX and Solana figures never silently include them.
  CEX coverage of total volume runs 17–94% by asset (META is the lowest,
  gold the highest); the rest is Solana plus other venues.
- **Divergence score (ours, 0–100).** 40 points from the premium (full marks
  at |25| bps), 40 from the spread ratio (full marks at 10×), 20 from
  thinness (full marks when Solana share is under 10%). An asset with no
  Solana market at all scores 100. Bands: 0–24 Tight, 25–49 Widening,
  50–74 Wide, 75–100 Extreme. The score is our own computation, not a
  CoinGecko field — the app labels it as such wherever it appears.

## Project structure

```text
app/                  static dashboard (index.html, styles.css, app.js)
collector.py          snapshot collector: /rwas/{id}/tickers -> data/
rwa_common.py         shared venue split, VWAP, spread and fetch helpers
probe.py              original prototype of the metric (same formulas)
refresh.sh            ./refresh.sh re-snapshots the basket
data/
  divergence-snapshot.json   latest snapshot, 8 assets
  history.jsonl              one row per asset per run (time series)
  tickers-<id>.json          raw tickers per asset (detail view)
screenshots/          README screenshots
```

## License

MIT.
