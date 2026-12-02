#!/usr/bin/env node
// Sentinel — the Solana token watchdog that never sleeps.
// Zero-dependency Node.js CLI. Research-only: never moves funds, never trades.
//
//   node agent.mjs check BONK              score one token (mint or ticker)
//   node agent.mjs check <mint> --json     machine-readable report
//   node agent.mjs watch                   re-check watchlist every 15 min
//   node agent.mjs watch --once            one watch pass (no loop)
//   node agent.mjs watch --interval-min 1  custom interval (demo: 0.1 = 6s)
//   node agent.mjs log --n 20              show recent decision-log entries
//
// Data: CoinGecko public API (keyless) + GeckoTerminal (CoinGecko on-chain,
// keyless) + Solana public RPC. Set COINGECKO_API_KEY to use the native
// CoinGecko /onchain/* endpoints; set GEMINI_API_KEY for an AI memo.
// Never commit keys — see .env.example.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkToken, formatReport } from "./src/pipeline.mjs";
import { loadWatchlist, loadState, saveState, appendLog, readLogTail } from "./src/store.mjs";
import { VERSION } from "./src/config.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WATCHLIST = path.join(ROOT, "watchlist.json");
const STATE_FILE = path.join(ROOT, "logs", "state.json");
const LOG_FILE = path.join(ROOT, "logs", "decisions.jsonl");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString();

function usage() {
  console.log(`Sentinel v${VERSION} — Solana token watchdog (research-only, never trades)
Usage:
  node agent.mjs check <mint-or-ticker> [--json] [--trace]
  node agent.mjs watch [--once] [--interval-min N] [--watchlist FILE]
  node agent.mjs log [--n N]
  node agent.mjs --help
Examples:
  node agent.mjs check BONK
  node agent.mjs check DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --json
  node agent.mjs watch --once
Data: CoinGecko API + GeckoTerminal + Solana RPC. No API key required.`);
}

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const has = (name) => process.argv.includes(name);

async function cmdCheck() {
  const input = process.argv[3];
  if (!input || input.startsWith("-")) { console.error("check needs a mint address or ticker, e.g. `node agent.mjs check BONK`"); process.exit(2); }
  const showTrace = has("--trace");
  const report = await checkToken(input, { onTrace: showTrace ? (l) => console.log(l) : undefined });
  if (has("--json")) console.log(JSON.stringify(report, null, 2));
  else console.log(formatReport(report));
  if (report.verdict === "FAIL") process.exitCode = 1; // FAIL verdict = non-zero, still a completed check
}

async function watchPass(list, state) {
  const flips = [];
  for (const entry of list) {
    const label = entry.ticker || entry.mint;
    try {
      const r = await checkToken(entry.mint || entry.ticker, {});
      const prev = state[r.token.mint];
      const logEntry = {
        ts: r.checkedAt, mint: r.token.mint, symbol: r.token.symbol, name: r.token.name,
        score: r.score, verdict: r.verdict,
        prevScore: prev?.score ?? null, prevVerdict: prev?.verdict ?? null,
        signals: Object.fromEntries(r.signals.map((s) => [s.key, s.points])),
        priceUsd: r.priceUsd, fdvUsd: r.fdvUsd,
      };
      appendLog(LOG_FILE, logEntry);
      if (prev && prev.verdict !== r.verdict) {
        flips.push({ ...logEntry, kind: "FLIP" });
        console.log(`\n🚨 FLIP ALERT ${r.token.symbol}: ${prev.verdict} (${prev.score}) -> ${r.verdict} (${r.score}) at ${r.checkedAt}`);
        console.log(`   before: ${prev.verdict} ${prev.score} | after: ${r.verdict} ${r.score} | price $${r.priceUsd}`);
      } else {
        console.log(`[${stamp()}] ${r.token.symbol.padEnd(9)} ${r.score}/100 ${r.verdict}${prev ? ` (was ${prev.verdict} ${prev.score})` : " (first check)"}`);
      }
      state[r.token.mint] = { score: r.score, verdict: r.verdict, ts: r.checkedAt, symbol: r.token.symbol };
    } catch (e) {
      console.error(`[${stamp()}] ${label}: CHECK FAILED — ${e.message}`);
      appendLog(LOG_FILE, { ts: stamp(), mint: entry.mint || entry.ticker, symbol: entry.ticker || "?", error: e.message });
    }
  }
  saveState(STATE_FILE, state);
  return flips;
}

async function cmdWatch() {
  const listFile = arg("--watchlist", WATCHLIST);
  const intervalMin = parseFloat(arg("--interval-min", "15")) || 15;
  const once = has("--once");
  if (!fs.existsSync(listFile)) { console.error(`watchlist not found: ${listFile}`); process.exit(2); }
  const list = loadWatchlist(listFile);
  console.log(`Sentinel watch — ${list.length} tokens, every ${intervalMin} min, log ${LOG_FILE}`);
  console.log(`Research-only: no trades, no fund movement. Flip alerts only on verdict change.`);
  const state = loadState(STATE_FILE);
  await watchPass(list, state);
  if (once) { console.log("watch --once done."); return; }
  for (;;) {
    console.log(`\nNext re-check in ${intervalMin} min (${new Date(Date.now() + intervalMin * 60000).toISOString()}) — Ctrl+C to stop.`);
    await sleep(intervalMin * 60000);
    await watchPass(list, state);
  }
}

function cmdLog() {
  const n = parseInt(arg("--n", "20"), 10) || 20;
  const rows = readLogTail(LOG_FILE, n);
  if (!rows.length) { console.log(`No decisions yet — run \`node agent.mjs watch --once\` first. Log: ${LOG_FILE}`); return; }
  for (const r of rows) {
    if (r.error) console.log(`${r.ts} ${r.symbol} ERROR ${r.error}`);
    else console.log(`${r.ts} ${(r.symbol || "?").padEnd(9)} ${r.score}/100 ${r.verdict} (prev ${r.prevVerdict ?? "-"} ${r.prevScore ?? "-"}) price $${r.priceUsd ?? "?"}`);
  }
}

const cmd = process.argv[2];
if (cmd === "check") await cmdCheck();
else if (cmd === "watch") await cmdWatch();
else if (cmd === "log") cmdLog();
else if (cmd === "--help" || cmd === "-h" || cmd === "help") usage();
else { console.error(`unknown command: ${cmd || "(none)"}`); usage(); process.exit(2); }
