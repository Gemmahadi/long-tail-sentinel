// Sentinel — the 7-signal verdict engine.
// Pure function of fetched evidence: scoreEvidence(evidence) -> report.
// Each signal returns { key, label, points, max, value, detail, source }.
// Caps: live mint authority caps total at 59 (can never PASS); total
// liquidity under $5k caps total at 39 (FAIL). Unknown data scores neutral
// and is flagged — never invented.
import { WEIGHTS, verdictFor } from "./config.mjs";

export const SIGNALS = [
  { key: "authority", label: "Mint / freeze authority (Solana RPC)" },
  { key: "liquidity", label: "Liquidity across pools (GeckoTerminal)" },
  { key: "holders", label: "Holder concentration (Solana RPC)" },
  { key: "priceAction", label: "Price action 24h / 7d (CoinGecko)" },
  { key: "poolHealth", label: "Pool health: LP evidence (GeckoTerminal)" },
  { key: "age", label: "Age / rug-risk window (pool creation)" },
  { key: "comparables", label: "Category comparables (CoinGecko)" },
];

function sig(key, points, value, detail, source, flag) {
  return { key, label: SIGNALS.find((s) => s.key === key).label, points, max: WEIGHTS[key], value, detail, source, flag: flag || null };
}

function ageDays(iso) {
  if (!iso) return null;
  const d = (Date.now() - new Date(iso).getTime()) / 86400000;
  return Number.isFinite(d) ? d : null;
}

export function scoreEvidence(ev) {
  const signals = [];
  const caps = [];

  // 1 — AUTHORITY (20). Both revoked = full marks; live mint = 0 + cap.
  const mint = ev.mintInfo?.data;
  if (!mint) {
    signals.push(sig("authority", 10, "unknown", `Mint account unreadable (${ev.mintInfo?.error || "no data"}) — scored neutral, verify on Solscan before trusting.`, ev.mintInfo?.source || "", "unknown"));
  } else if (mint.mintAuthority === null && mint.freezeAuthority === null) {
    signals.push(sig("authority", 20, "revoked / revoked", "Mint authority REVOKED and freeze authority REVOKED — supply cannot be inflated and holders cannot be frozen.", ev.mintInfo.source));
  } else if (mint.mintAuthority !== null && mint.freezeAuthority !== null) {
    signals.push(sig("authority", 0, "live / live", `Mint authority LIVE (${mint.mintAuthority}) and freeze authority LIVE — issuer can mint more and freeze wallets.`, ev.mintInfo.source, "live-mint"));
    caps.push({ cap: 59, reason: "live mint authority — cannot PASS" });
  } else if (mint.mintAuthority !== null) {
    signals.push(sig("authority", 5, "live / revoked", `Mint authority LIVE (${mint.mintAuthority}) — issuer can inflate supply; freeze revoked.`, ev.mintInfo.source, "live-mint"));
    caps.push({ cap: 59, reason: "live mint authority — cannot PASS" });
  } else {
    signals.push(sig("authority", 10, "revoked / live", `Mint revoked but freeze authority LIVE (${mint.freezeAuthority}) — holders can be frozen.`, ev.mintInfo.source, "live-freeze"));
  }

  // 2 — LIQUIDITY (20). Sum of reserves across top pools.
  const pools = ev.pools?.data || [];
  const totalLiq = pools.reduce((s, p) => s + (p.reserveUsd || 0), 0);
  const liqStr = totalLiq >= 1e6 ? `$${(totalLiq / 1e6).toFixed(2)}M` : totalLiq >= 1e3 ? `$${(totalLiq / 1e3).toFixed(1)}k` : `$${totalLiq.toFixed(0)}`;
  if (!ev.pools?.data || pools.length === 0) {
    signals.push(sig("liquidity", 0, "no pools", `No pools found (${ev.pools?.error || "empty"}) — token may be untradeable.`, ev.pools?.source || "", "no-pools"));
    caps.push({ cap: 39, reason: "no liquidity found — FAIL" });
  } else {
    const pts = totalLiq >= 1e6 ? 20 : totalLiq >= 250e3 ? 16 : totalLiq >= 50e3 ? 12 : totalLiq >= 10e3 ? 8 : totalLiq >= 1e3 ? 4 : 0;
    signals.push(sig("liquidity", pts, liqStr, `${pools.length} pool(s) on GeckoTerminal; largest: ${pools[0]?.name || "?"} ($${(pools[0]?.reserveUsd || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}).`, ev.pools.source));
    if (totalLiq < 5e3) caps.push({ cap: 39, reason: "liquidity under $5k — FAIL" });
  }

  // 3 — HOLDERS (15). Top-10 share of supply.
  const holders = ev.holders?.data;
  const supply = ev.supply?.data?.uiAmount || ev.mintInfo?.data?.supplyRaw;
  if (!holders || !supply) {
    signals.push(sig("holders", 8, "unknown", `Largest-accounts unreadable (${ev.holders?.error || "no data"}) — public RPC rate-limits this call; scored neutral.`, ev.holders?.source || "", "unknown"));
  } else {
    const top10 = holders.slice(0, 10).reduce((s, h) => s + (h.uiAmount || 0), 0);
    const share = supply > 0 ? (top10 / supply) * 100 : null;
    if (share === null) {
      signals.push(sig("holders", 8, "unknown", "Could not compute top-10 share (supply missing).", ev.holders.source, "unknown"));
    } else {
      const pts = share < 20 ? 15 : share < 30 ? 12 : share < 40 ? 9 : share < 50 ? 6 : 2;
      signals.push(sig("holders", pts, `top-10 ${share.toFixed(1)}%`, `Top 10 wallets hold ${share.toFixed(1)}% of supply (${holders.length} largest accounts read from Solana RPC).`, ev.holders.source, share >= 50 ? "concentrated" : null));
    }
  }

  // 4 — PRICE ACTION (15). 24h + 7d moves; extremes = risk either way.
  const ch24 = ev.markets?.data?.change24h ?? (Number.isFinite(ev.pools?.data?.[0]?.change24h) ? ev.pools.data[0].change24h : null);
  const ch7 = ev.markets?.data?.change7d ?? null;
  const price = ev.markets?.data?.priceUsd ?? ev.gt?.data?.priceUsd ?? null;
  if (ch24 === null || ch24 === undefined || Number.isNaN(ch24)) {
    signals.push(sig("priceAction", 7, "unknown", "No 24h change available — scored neutral.", ev.markets?.source || ev.gt?.source || "", "unknown"));
  } else {
    const a24 = Math.abs(ch24);
    const a7 = ch7 !== null && ch7 !== undefined ? Math.abs(ch7) : null;
    let pts = 15, note = "";
    if (a24 > 50 || (a7 !== null && a7 > 150)) { pts = 3; note = "extreme move — pump/dump territory"; }
    else if (a24 > 25 || (a7 !== null && a7 > 80)) { pts = 7; note = "very volatile"; }
    else if (a24 > 10 || (a7 !== null && a7 > 40)) { pts = 11; note = "volatile"; }
    else { note = "calm"; }
    const priceStr = price !== null && price !== undefined ? `$${price < 0.01 ? price.toExponential(2) : price.toFixed(4)}` : "?";
    signals.push(sig("priceAction", pts, `${ch24 >= 0 ? "+" : ""}${ch24.toFixed(1)}% / 24h`, `Price ${priceStr}; 24h ${ch24.toFixed(1)}%${ch7 !== null ? `, 7d ${ch7.toFixed(1)}%` : ""} — ${note}.`, ev.markets?.source || ev.gt?.source || ""));
  }

  // 5 — POOL HEALTH (10). Pool count, buy/sell balance, volume vs liquidity.
  if (pools.length === 0) {
    signals.push(sig("poolHealth", 0, "no pools", "No pool data to judge LP evidence.", ev.pools?.source || "", "no-pools"));
  } else {
    const top = pools[0];
    let pts = 0; const bits = [];
    if (pools.length >= 3) { pts += 4; bits.push(`${pools.length} pools`); }
    else if (pools.length === 2) { pts += 3; bits.push("2 pools"); }
    else { pts += 1; bits.push("1 pool only"); }
    if (top.buys24h !== null && top.sells24h !== null && top.buys24h + top.sells24h > 0) {
      const buyShare = (top.buys24h / (top.buys24h + top.sells24h)) * 100;
      if (buyShare >= 35 && buyShare <= 65) { pts += 3; bits.push(`balanced flow (${buyShare.toFixed(0)}% buys)`); }
      else { pts += 1; bits.push(`one-sided flow (${buyShare.toFixed(0)}% buys)`); }
    } else { bits.push("no flow data"); }
    const vol = pools.reduce((s, p) => s + (p.volume24hUsd || 0), 0);
    if (totalLiq > 0 && vol / totalLiq >= 0.05 && vol / totalLiq <= 20) { pts += 3; bits.push(`24h vol/liquidity ${(vol / totalLiq).toFixed(2)}x (healthy turnover)`); }
    else if (totalLiq > 0) { pts += 1; bits.push(`24h vol/liquidity ${(vol / totalLiq).toFixed(2)}x (very high turnover — check for wash trading)`); }
    signals.push(sig("poolHealth", Math.min(10, pts), bits.join("; "), `Top pool ${top.name} on ${top.dex || "?"}: 24h volume $${vol.toLocaleString("en-US", { maximumFractionDigits: 0 })}. ${bits.join("; ")}.`, `https://www.geckoterminal.com/solana/pools/${top.address}`));
  }

  // 6 — AGE (10). Oldest pool creation date.
  const ages = pools.map((p) => ageDays(p.createdAt)).filter((d) => d !== null);
  const oldest = ages.length ? Math.max(...ages) : null;
  if (oldest === null) {
    signals.push(sig("age", 5, "unknown", "No pool creation date available — scored neutral.", ev.pools?.source || "", "unknown"));
  } else {
    const pts = oldest > 365 ? 10 : oldest > 90 ? 8 : oldest > 30 ? 6 : oldest > 7 ? 4 : 1;
    const ageStr = oldest > 365 ? `${(oldest / 365).toFixed(1)}y` : oldest > 30 ? `${(oldest / 30).toFixed(1)}mo` : `${oldest.toFixed(0)}d`;
    signals.push(sig("age", pts, ageStr, `Oldest pool created ${ageStr} ago${oldest <= 7 ? " — fresh token, highest rug-risk window" : oldest <= 30 ? " — still young" : ""}.`, ev.pools.source, oldest <= 7 ? "fresh" : null));
  }

  // 7 — COMPARABLES (10). FDV vs Solana-ecosystem median.
  const fdv = ev.markets?.data?.fdvUsd ?? ev.gt?.data?.fdvUsd ?? null;
  const cat = ev.category?.data;
  if (fdv === null || !cat?.medianFdvUsd) {
    signals.push(sig("comparables", 5, "unknown", `FDV ${fdv ? "$" + fdv.toLocaleString() : "unknown"}; category median unavailable (${ev.category?.error || "no data"}) — scored neutral.`, ev.category?.source || "", "unknown"));
  } else {
    const ratio = fdv / cat.medianFdvUsd;
    let pts = 10, note = "";
    if (ratio >= 0.1 && ratio <= 10) { pts = 10; note = "in line with the Solana-ecosystem median"; }
    else if (ratio >= 0.02 && ratio <= 50) { pts = 7; note = "somewhat off-median"; }
    else { pts = 3; note = ratio < 0.02 ? "far below median — micro-cap, thin market" : "far above median — mega-cap, different risk class"; }
    signals.push(sig("comparables", pts, `${ratio.toFixed(2)}x median`, `FDV $${fdv.toLocaleString("en-US", { maximumFractionDigits: 0 })} vs Solana-ecosystem median FDV $${cat.medianFdvUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })} (n=${cat.n}) — ${note}.`, ev.category.source));
  }

  let score = signals.reduce((s, x) => s + x.points, 0);
  const appliedCaps = [];
  for (const c of caps) {
    if (score > c.cap) { score = c.cap; appliedCaps.push(c); }
  }
  const verdict = verdictFor(score);
  return { signals, score, verdict, caps: appliedCaps, totalLiqUsd: totalLiq || null };
}

/** 7-day volatility (std of daily returns) from CoinGecko hourly chart. */
export function volatility7d(prices) {
  if (!prices || prices.length < 24) return null;
  const daily = [];
  for (let i = 0; i < prices.length; i += 24) daily.push(prices[i][1]);
  if (daily.length < 3) return null;
  const rets = [];
  for (let i = 1; i < daily.length; i++) rets.push(Math.log(daily[i] / daily[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  return { dailyVolPct: sd * 100, n: rets.length };
}
