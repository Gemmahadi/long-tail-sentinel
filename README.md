# Sentinel — the Solana token watchdog that never sleeps

> **7-signal due diligence on any Solana token in ~30s — 10-token watchlists,
> 15-min re-checks, flip alerts with a full decision log, every figure linked
> to its CoinGecko source.**

Sentinel does not just score a token once. It **keeps watching while you are
away** and only escalates when the verdict flips — with a timestamped decision
log so every flip is explainable after the fact. Research-only: it never
trades, never moves funds, never asks for a wallet.

Built for **Long Tail — CoinGecko API Hackathon on Solana** (Track 2: AI Agents
with CoinGecko Data). Live demo: **https://gemmahadi.github.io/long-tail-sentinel/**
· Demo video (76s, real running app): `sentinel-demo.mp4` in the work dir —
public upload (YouTube) pending; the file is delivered with this repo's
submission materials.

![BONK verdict](screenshots/01-bonk-verdict.png)
![BUFFETT verdict](screenshots/02-buffett-verdict.png)
![Watchlist](screenshots/03-watchlist.png)
![CLI check](screenshots/04-cli-check.png)

## What it does

```
$ node agent.mjs check BONK

🟢  Bonk (BONK)  —  87/100  PASS
    Mint / freeze authority   20/20  revoked / revoked
    Liquidity across pools    16/20  $746.4k
    Holder concentration       8/15  unknown (public RPC rate-limited)
    Price action 24h / 7d     15/15  -3.3% / 24h
    Pool health: LP evidence   8/10  20 pools; balanced flow
    Age / rug-risk window     10/10  3.4y
    Category comparables      10/10  0.25x median
```

- **`check <mint-or-ticker>`** — the agent pipeline with a visible tool trace:
  5 tools (GeckoTerminal token → pools → Solana RPC → CoinGecko markets/chart
  → CoinGecko category medians), then the 7-signal verdict engine.
- **`watch`** — re-checks a 10-token watchlist every 15 min (configurable),
  appends every run to a JSONL decision log (`logs/decisions.jsonl`), and prints
  a **🚨 FLIP ALERT only when a verdict changes**, with before/after evidence.
- **Web UI** (same pipeline, runs in your browser): verdict cards, watchlist
  grid, decision-log viewer, optional CoinGecko key field (in-memory only).
- **Optional AI memo** — if `GEMINI_API_KEY` is set, a short plain-language memo
  via `gemini-2.5-flash`; without a key the deterministic memo runs. The product
  never requires a key.

## Setup

Requirements: **Node.js 18+** (tested on Node v24). Zero dependencies — no
`npm install`. No API key required.

```bash
git clone https://github.com/Gemmahadi/long-tail-sentinel.git
cd long-tail-sentinel
node agent.mjs check BONK            # score one token (ticker or mint address)
node agent.mjs check <mint> --json   # machine-readable report
node agent.mjs watch --once          # one watch pass over watchlist.json
node agent.mjs watch                 # loop every 15 min (Ctrl+C to stop)
node agent.mjs watch --interval-min 1
node agent.mjs log --n 20            # recent decision-log entries
```

Optional keys (see `.env.example` — **never commit a real `.env`**):

```bash
cp .env.example .env   # then fill in COINGECKO_API_KEY and/or GEMINI_API_KEY
```

Open `index.html` directly, or serve it (`python3 -m http.server`) — the web UI
calls the same public APIs from your browser.

## The 7 signals (0–100, PASS ≥ 70, CAUTION 40–69, FAIL < 40)

| # | Signal | Weight | Source | What moves it |
|---|--------|--------|--------|---------------|
| 1 | Mint / freeze authority | 20 | Solana RPC `getAccountInfo` | Both revoked = 20. Live mint = 0 **and caps total at 59** (can never PASS). |
| 2 | Liquidity | 20 | GeckoTerminal pools | Total reserves: ≥$1M = 20, ≥$250k = 16, ≥$50k = 12, ≥$10k = 8, ≥$1k = 4. Under $5k **caps total at 39** (FAIL). |
| 3 | Holder concentration | 15 | Solana RPC `getTokenLargestAccounts` | Top-10 share: <20% = 15 … ≥50% = 2. |
| 4 | Price action | 15 | CoinGecko markets / chart | 24h + 7d moves; >50% in 24h = 3 (pump/dump territory). |
| 5 | Pool health (LP evidence) | 10 | GeckoTerminal pools | Pool count + buy/sell balance + 24h vol/liquidity turnover. |
| 6 | Age / rug-risk window | 10 | GeckoTerminal `pool_created_at` | Oldest pool >1y = 10, ≤7d = 1. |
| 7 | Category comparables | 10 | CoinGecko `solana-ecosystem` medians | FDV vs category median FDV; 0.1–10x = 10. |

Unknown data scores **neutral and is flagged** — never invented. Every signal
carries a link to its exact source (CoinGecko coin page, GeckoTerminal pool,
Solscan token page).

## How CoinGecko API is used

CoinGecko is the core data source — four public endpoints, all keyless:

- **`/coins/markets`** — price, market cap, FDV, 24h volume, 24h/7d change,
  market-cap rank (signals 4 and 7).
- **`/coins/{id}/market_chart?days=7`** — hourly prices for 7-day volatility
  (signal 4).
- **`/coins/markets?category=solana-ecosystem`** — the top-50 Solana-ecosystem
  coins; the median FDV is the comparables baseline (signal 7).
- **`/search` + `/coins/{id}` (platforms)** — resolves an unknown ticker to its
  authoritative Solana mint address (e.g. WIF → `dogwifcoin` →
  `EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm`).

On-chain token/pool data comes from **GeckoTerminal** — CoinGecko's own on-chain
API (`api.geckoterminal.com`): token price/FDV, pools, reserves, volume, buy/sell
flow, pool creation dates (signals 2, 5, 6). **Why not CoinGecko `/onchain/*`
directly?** Verified 2 Dec 2026: those endpoints now return **401 without an API
key**. So keyless mode uses GeckoTerminal (same company, same data); if
`COINGECKO_API_KEY` is set, Sentinel switches to the native `/onchain/*`
endpoints (`/onchain/simple/networks/solana/token_price`). CoinGecko attribution
appears on every data surface in the CLI and the web UI.

## How Solana is used

- **`getAccountInfo` (mint, `jsonParsed`)** on `https://api.mainnet-beta.solana.com`
  — reads the mint account's `mintAuthority` and `freezeAuthority` live
  (signal 1). The web UI uses `https://solana-rpc.publicnode.com` instead,
  because mainnet-beta returns **403 to browser `Origin` requests** (verified
  2 Dec 2026); each call falls back to the other endpoint on failure.
- **`getTokenSupply`** — cross-checks supply against GeckoTerminal FDV math.
- **`getTokenLargestAccounts`** — top holders for signal 3.
- Every report links the token to its **Solscan** page for independent verification.

## Guardrails

- **Read-only.** No trades, no fund movement, no wallet connection — ever.
- **Rate-limit aware.** Sequential calls with per-host pacing; backs off on HTTP
  429 (`Retry-After` / exponential) and retries RPC 429s on a second endpoint.
- **No keys in the repo.** `.env` is gitignored; only `.env.example` ships.
  A CoinGecko key pasted in the web UI lives in page memory only.
- **Decision log.** Every watch run is appended to `logs/decisions.jsonl`
  (CLI) or localStorage (web UI) with timestamp, score, verdict, and previous
  verdict — flip alerts are always auditable.
- **Research only, not financial advice.** Stated on every report and every page.

## Real tokens tested (2 Dec 2026, live data)

| Token | Score | Verdict | Note |
|-------|-------|---------|------|
| BONK | 87–89 | 🟢 PASS | Authorities revoked, 20 pools, calm price |
| WIF | 93 | 🟢 PASS | $4.18M liquidity, authorities revoked |
| JUP | 93 | 🟢 PASS | Jupiter, rank ~#77 on CoinGecko |
| RAY | 93 | 🟢 PASS | Raydium, rank ~#112 |
| BUFFETT | 58–62 | 🟡 CAUTION | Fresh low-cap (FDV ~$108–116k), thin ~$42k liquidity, 164x vol/liquidity turnover — but authorities revoked |

Watchlist (`watchlist.json`, 10 tokens): BONK, WIF, JUP, RAY, SOL, TRUMP,
USELESS, BUFFETT, STONK, CLAUDIA.

## Verified facts & honest limitations

- **WIF's real mint ends `…65zcjm`.** The commonly pasted truncated form
  (`…65zc`) 404s on GeckoTerminal and is an invalid address on Solana RPC.
  Always resolve mints from CoinGecko `platforms.solana` — Sentinel does.
- **CoinGecko `/onchain/*` needs a key** (401 keyless, verified 2 Dec 2026).
  Keyless mode therefore uses GeckoTerminal for on-chain data; the native
  endpoints activate automatically with `COINGECKO_API_KEY`.
- **CoinGecko ids are not the ticker.** `WIF` is `dogwifcoin`, `JUP` is
  `jupiter-exchange-solana` — naive `jupiter`/`dogwifhat` ids return the *wrong
  tokens*. Sentinel resolves via GeckoTerminal's `coingecko_coin_id` field.
- **Holder concentration is currently degraded.** Both public Solana RPCs
  rate-limit `getTokenLargestAccounts` (429) at the time of testing, so the
  signal scores neutral 8/15 and says so. The other 6 signals are fully live.
  (A dedicated RPC or a paid key would restore it; the code retries and
  falls back automatically.)
- **Public RPC is slow under load.** A single check takes ~15–30s (RPC
  backoff + CoinGecko pacing); a 10-token watch pass takes ~3–5 min — inside
  the 15-min interval, but not instant.
- **Prices move.** Scores in this README are a snapshot from 2 Dec 2026;
  re-run `check` for current figures.

## Repo layout

```
agent.mjs            CLI entry: check / watch / log
src/
  config.mjs         endpoints, known tokens, weights, verdict bands
  http.mjs           fetch with retries + 429 backoff + RPC POST
  coingecko.mjs      CoinGecko public API + GeckoTerminal (+ pro /onchain)
  solana.mjs         Solana RPC (mainnet-beta + PublicNode fallback)
  resolve.mjs        ticker/mint -> { mint, cgId, symbol, name }
  score.mjs          the 7-signal verdict engine (pure function)
  pipeline.mjs       the 5-tool agent pipeline + report formatting
  memo.mjs           deterministic memo + optional Gemini memo
  store.mjs          watchlist / state / JSONL log (Node)
index.html app.js styles.css   web UI (imports the same src/*.mjs)
watchlist.json       default 10-token watchlist
.env.example         optional keys (never commit a real .env)
```

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api) · On-chain data by
[GeckoTerminal](https://www.geckoterminal.com/) (CoinGecko's on-chain API) ·
Authorities & holders via [Solana RPC](https://solana.com/docs). Built for the
Long Tail hackathon (CoinGecko API × Superteam), Dec 2026, by GEMMA WORKS.
Research only — not financial advice.
