// Sentinel — the agent pipeline. One check = 5 visible tools, each logged
// with endpoint + status + ms, then the 7-signal verdict engine.
// Pure orchestration; the browser UI imports this file too (store is Node-only).
import { gtToken, gtPools, cgMarkets, cgChart7d, cgSolanaCategory } from "./coingecko.mjs";
import { rpcMintInfo, rpcTokenSupply, rpcLargestAccounts } from "./solana.mjs";
import { resolveInput } from "./resolve.mjs";
import { scoreEvidence, volatility7d } from "./score.mjs";
import { sleep } from "./http.mjs";
import { buildMemo } from "./memo.mjs";

export async function checkToken(input, opts = {}) {
  const trace = [];
  const log = (line) => { trace.push(line); opts.onTrace?.(line); };
  const started = Date.now();

  const resolved = await resolveInput(input, log);
  log(`token: ${resolved.name} (${resolved.symbol}) mint=${resolved.mint} cgId=${resolved.cgId || "none"}`);

  // Tool 1 — GeckoTerminal token (price, FDV, CoinGecko id cross-check).
  log(`[tool 1/5] GeckoTerminal token ${resolved.mint}`);
  const gt = await gtToken(resolved.mint);
  log(`  -> ${gt.data ? `price $${gt.data.priceUsd} fdv $${(gt.data.fdvUsd || 0).toLocaleString()}` : `FAILED: ${gt.error}`}`);

  // Tool 2 — GeckoTerminal pools (liquidity, age, flow).
  log(`[tool 2/5] GeckoTerminal pools ${resolved.mint}`);
  const pools = await gtPools(resolved.mint);
  log(`  -> ${pools.data?.length ? `${pools.data.length} pools, top ${pools.data[0].name} liq $${(pools.data[0].reserveUsd || 0).toLocaleString()}` : `FAILED: ${pools.error}`}`);

  // Tool 3 — Solana RPC mint account (authorities) + supply + largest accounts.
  log(`[tool 3/5] Solana RPC getAccountInfo + getTokenSupply + getTokenLargestAccounts`);
  const mintInfo = await rpcMintInfo(resolved.mint);
  const authStr = (v) => (v === null ? "REVOKED" : v === undefined ? "?" : `LIVE ${v.slice(0, 8)}…`);
  log(`  -> mint authority=${authStr(mintInfo.data?.mintAuthority)} freeze=${authStr(mintInfo.data?.freezeAuthority)}${mintInfo.error ? ` FAILED: ${mintInfo.error}` : ""}`);
  await sleep(1200); // pace RPC calls: the public node 429s bursts
  const supply = await rpcTokenSupply(resolved.mint);
  await sleep(1200);
  const holders = await rpcLargestAccounts(resolved.mint);
  log(`  -> supply=${supply.data?.uiAmount?.toLocaleString() ?? `? (${supply.error || "no data"})`} holders=${holders.data ? `${holders.data.length} accounts` : `FAILED: ${holders.error}`}`);

  // Tool 4 — CoinGecko public market data + 7d chart (only when a cgId exists).
  let markets = { data: null, source: "", error: "no CoinGecko id" };
  let chart = { data: null, source: "", error: "no CoinGecko id" };
  if (resolved.cgId) {
    log(`[tool 4/5] CoinGecko /coins/markets + market_chart (${resolved.cgId})`);
    markets = await cgMarkets(resolved.cgId);
    log(`  -> ${markets.data ? `rank #${markets.data.marketCapRank} mcap $${(markets.data.marketCapUsd || 0).toLocaleString()} 24h ${markets.data.change24h?.toFixed(1)}%` : `FAILED: ${markets.error}`}`);
    chart = await cgChart7d(resolved.cgId);
    log(`  -> chart ${chart.data ? `${chart.data.length} points` : `FAILED: ${chart.error}`}`);
  } else {
    log(`[tool 4/5] CoinGecko markets — skipped (no CoinGecko id for this token)`);
  }

  // Tool 5 — CoinGecko Solana-ecosystem category medians (comparables).
  log(`[tool 5/5] CoinGecko solana-ecosystem category medians`);
  const category = await cgSolanaCategory();
  log(`  -> ${category.data ? `median FDV $${category.data.medianFdvUsd.toLocaleString()} (n=${category.data.n})` : `FAILED: ${category.error}`}`);

  const evidence = { gt, pools, mintInfo, supply, holders, markets, chart, category };
  const scored = scoreEvidence(evidence);
  const vol = volatility7d(chart.data);
  const memo = await buildMemo(scored, resolved);

  const report = {
    version: "sentinel-1.0.0",
    checkedAt: new Date().toISOString(),
    input,
    token: resolved,
    priceUsd: markets.data?.priceUsd ?? gt.data?.priceUsd ?? null,
    fdvUsd: markets.data?.fdvUsd ?? gt.data?.fdvUsd ?? null,
    marketCapUsd: markets.data?.marketCapUsd ?? gt.data?.marketCapUsd ?? null,
    score: scored.score,
    verdict: scored.verdict,
    caps: scored.caps,
    signals: scored.signals,
    volatility7d: vol,
    memo: memo.text,
    memoSource: memo.source,
    sources: {
      price: markets.source || gt.source,
      pools: pools.source,
      authority: mintInfo.source,
      holders: holders.source,
      category: category.source,
    },
    trace,
    durationMs: Date.now() - started,
    warnings: scored.signals.filter((s) => s.flag).map((s) => `${s.key}: ${s.flag} — ${s.detail}`),
  };
  return report;
}

export function formatReport(r) {
  const bar = (v) => (v === "PASS" ? "🟢" : v === "CAUTION" ? "🟡" : "🔴");
  const lines = [];
  lines.push(`\n${bar(r.verdict)}  ${r.token.name} (${r.token.symbol})  —  ${r.score}/100  ${r.verdict}`);
  lines.push(`    mint ${r.token.mint}`);
  if (r.priceUsd !== null) lines.push(`    price $${r.priceUsd < 0.01 ? r.priceUsd.toExponential(3) : r.priceUsd.toFixed(4)}   fdv $${(r.fdvUsd || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`);
  lines.push(`    checked ${r.checkedAt} in ${(r.durationMs / 1000).toFixed(1)}s`);
  lines.push(`\n  SIGNAL                                  PTS   VALUE`);
  for (const s of r.signals) {
    const label = s.label.replace(/ \(.*\)$/, "");
    lines.push(`  ${label.padEnd(38)} ${String(s.points).padStart(2)}/${s.max}  ${s.value}`);
    lines.push(`    ${s.detail}`);
    lines.push(`    src: ${s.source}`);
  }
  if (r.caps.length) lines.push(`\n  CAPS: ${r.caps.map((c) => `${c.cap} — ${c.reason}`).join("; ")}`);
  if (r.volatility7d) lines.push(`  7d daily volatility: ${r.volatility7d.dailyVolPct.toFixed(1)}% (n=${r.volatility7d.n})`);
  lines.push(`\n  MEMO [${r.memoSource}]: ${r.memo}`);
  lines.push(`\n  Research only — not financial advice. Data: CoinGecko API + GeckoTerminal + Solana RPC.`);
  return lines.join("\n");
}
