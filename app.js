// Sentinel web UI — imports the SAME pipeline the CLI uses (src/*.mjs).
// Runs fully in the browser: CoinGecko + GeckoTerminal (CORS *) and Solana
// RPC via PublicNode (CORS *; mainnet-beta rejects browser Origin requests).
// State + decision log live in localStorage; nothing leaves the machine.
// A CoinGecko key, if pasted, stays in page memory only (never persisted).
import { checkToken } from "./src/pipeline.mjs";
import { setBrowserCgKey } from "./src/coingecko.mjs";
import { KNOWN_TOKENS } from "./src/config.mjs";

const $ = (id) => document.getElementById(id);
const WATCHLIST = Object.entries(KNOWN_TOKENS).map(([ticker, t]) => ({ ticker, mint: t.mint }));
const LS_STATE = "sentinel-state-v1";
const LS_LOG = "sentinel-log-v1";
const WATCH_MS = 15 * 60 * 1000;

const loadLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const saveLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtPrice(p) {
  if (p === null || p === undefined) return "?";
  return p < 0.01 ? `$${p.toExponential(2)}` : `$${p.toFixed(4)}`;
}
function fmtUsd(v) {
  if (v === null || v === undefined) return "?";
  return v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : `$${v.toFixed(0)}`;
}
function verdictClass(v) { return (v || "").toLowerCase(); }

function signalRow(s) {
  const ratio = s.points / s.max;
  const cls = ratio >= 0.8 ? "high" : ratio >= 0.4 ? "mid" : "low";
  return `<tr>
    <td><strong>${esc(s.label)}</strong><div class="sig-detail">${esc(s.detail)}</div>
      <div class="sig-detail"><a href="${esc(s.source)}" target="_blank" rel="noopener">source ↗</a>${s.flag ? ` · ⚠️ ${esc(s.flag)}` : ""}</div></td>
    <td class="pts">${s.points}/${s.max}<div class="sig-bar ${cls}"><i style="width:${Math.round(ratio * 100)}%"></i></div></td>
    <td>${esc(s.value)}</td>
  </tr>`;
}

function renderReport(r, prevVerdict) {
  const cls = verdictClass(r.verdict);
  const flip = prevVerdict && prevVerdict !== r.verdict
    ? `<div class="flip">🚨 FLIP ALERT — verdict changed ${esc(prevVerdict)} → ${esc(r.verdict)} (was ${esc(prevVerdict)}, now ${esc(r.verdict)} ${r.score}/100)</div>` : "";
  $("result").innerHTML = `${flip}<div class="result-card">
    <div class="result-head ${cls}">
      <div class="score-big">${r.score}<small>/100</small></div>
      <div><span class="verdict ${cls}">${esc(r.verdict)}</span>
        <div style="margin-top:8px"><strong>${esc(r.token.name)} (${esc(r.token.symbol)})</strong></div>
        <div class="result-meta">price ${fmtPrice(r.priceUsd)} · FDV ${fmtUsd(r.fdvUsd)} · checked ${esc(r.checkedAt)} · ${(r.durationMs / 1000).toFixed(1)}s</div>
        <div class="result-meta mono">${esc(r.token.mint)}</div></div>
    </div>
    <table class="sig-table"><thead><tr><th>Signal</th><th>Points</th><th class="hide-m">Value</th></tr></thead>
    <tbody>${r.signals.map(signalRow).join("")}</tbody></table>
    <div class="memo"><b>Memo [${esc(r.memoSource)}]:</b> ${esc(r.memo)}</div>
    <div class="memo" style="border-top:1px solid var(--line)">Data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">CoinGecko API</a>
    · <a href="https://www.geckoterminal.com/" target="_blank" rel="noopener">GeckoTerminal</a>
    · <a href="https://solscan.io/token/${esc(r.token.mint)}" target="_blank" rel="noopener">Solscan ↗</a>.
    Research only — not financial advice.</div>
  </div>`;
}

function logEntry(r, prev) {
  const log = loadLS(LS_LOG, []);
  log.unshift({
    ts: r.checkedAt, mint: r.token.mint, symbol: r.token.symbol,
    score: r.score, verdict: r.verdict, prevScore: prev?.score ?? null, prevVerdict: prev?.verdict ?? null,
    priceUsd: r.priceUsd, flip: !!prev && prev.verdict !== r.verdict,
  });
  saveLS(LS_LOG, log.slice(0, 200));
  renderLog();
}

function renderLog() {
  const log = loadLS(LS_LOG, []);
  if (!log.length) {
    $("log-body").innerHTML = `<tr><td colspan="7" class="muted">No checks yet — run a check or a watch pass.</td></tr>`;
    return;
  }
  $("log-body").innerHTML = log.map((e) => `<tr>
    <td>${esc(e.ts.replace("T", " ").slice(0, 19))}</td><td>${esc(e.symbol)}</td>
    <td>${e.score}/100</td><td>${esc(e.verdict)}</td><td>${esc(e.prevVerdict ?? "—")}</td>
    <td>${fmtPrice(e.priceUsd)}</td><td>${e.flip ? "🚨 FLIP" : ""}</td></tr>`).join("");
}

function renderWatchGrid(state) {
  $("watch-grid").innerHTML = WATCHLIST.map((w) => {
    const s = state[w.mint];
    return `<div class="watch-card"><span class="sym">${esc(w.ticker)}</span>
      <span class="v ${s ? verdictClass(s.verdict) : "none"}" style="float:right">${s ? esc(s.verdict) : "—"}</span>
      <div class="sc">${s ? `${s.score}/100` : "not checked"}</div>
      <div class="sub">${s ? `last ${esc(s.ts.replace("T", " ").slice(0, 19))} UTC` : esc(w.mint.slice(0, 12)) + "…"}</div></div>`;
  }).join("");
}

async function runCheck(input) {
  const state = loadLS(LS_STATE, {});
  const btn = $("check-btn");
  btn.disabled = true;
  $("trace").hidden = false;
  $("trace").textContent = "Running 5 tools — CoinGecko, GeckoTerminal, Solana RPC…\n";
  $("result").innerHTML = `<p class="spinner">⏳ Checking — live data, usually 10–30s (public APIs are rate-limited, Sentinel backs off on 429)…</p>`;
  try {
    const r = await checkToken(input, { onTrace: (l) => { $("trace").textContent += l + "\n"; } });
    const prev = state[r.token.mint];
    state[r.token.mint] = { score: r.score, verdict: r.verdict, ts: r.checkedAt, symbol: r.token.symbol };
    saveLS(LS_STATE, state);
    logEntry(r, prev);
    renderReport(r, prev?.verdict);
    renderWatchGrid(state);
    $("trace").textContent += `\nDone in ${(r.durationMs / 1000).toFixed(1)}s — ${r.score}/100 ${r.verdict}`;
  } catch (e) {
    $("result").innerHTML = `<div class="error"><strong>Check failed:</strong> ${esc(e.message)}<br>
    <span class="muted">Tip: mint addresses must be exact (WIF ends “…65zcjm”). Tickers resolve via CoinGecko search; unknown tickers need their mint address.</span></div>`;
  } finally {
    btn.disabled = false;
  }
}

let watchTimer = null;
async function runWatchPass() {
  const state = loadLS(LS_STATE, {});
  $("watch-status").textContent = "Watch pass running…";
  $("watch-run-btn").disabled = true;
  for (const w of WATCHLIST) {
    try {
      const r = await checkToken(w.mint, {});
      const prev = state[w.mint];
      state[w.mint] = { score: r.score, verdict: r.verdict, ts: r.checkedAt, symbol: r.token.symbol };
      saveLS(LS_STATE, state);
      logEntry(r, prev);
      if (prev && prev.verdict !== r.verdict) {
        renderReport(r, prev.verdict);
        document.getElementById("check-panel").scrollIntoView({ behavior: "smooth" });
      }
    } catch (e) {
      console.warn("watch", w.ticker, e.message);
    }
    renderWatchGrid(state);
  }
  saveLS(LS_STATE, state);
  renderWatchGrid(state);
  $("watch-status").textContent = `Last pass ${new Date().toISOString().slice(0, 19)} UTC`;
  $("watch-run-btn").disabled = false;
}

// Wire up.
$("check-btn").addEventListener("click", () => {
  const v = $("token-input").value.trim();
  if (!v) { $("token-input").focus(); return; }
  runCheck(v);
});
$("token-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("check-btn").click(); });
$("presets").innerHTML = WATCHLIST.map((w) =>
  `<button class="preset" data-t="${esc(w.ticker)}">${esc(w.ticker)}</button>`).join("");
document.querySelectorAll(".preset").forEach((b) =>
  b.addEventListener("click", () => { $("token-input").value = b.dataset.t; runCheck(b.dataset.t); }));
$("cg-key-btn").addEventListener("click", () => {
  const k = $("cg-key").value.trim();
  setBrowserCgKey(k);
  $("cg-key-status").innerHTML = k
    ? `Key mode: <strong>pro (key set for this page session only — never stored)</strong> — native CoinGecko /onchain/* endpoints active.`
    : `Key mode: <strong>demo (no key)</strong> — on-chain data via GeckoTerminal.`;
});
$("watch-run-btn").addEventListener("click", runWatchPass);
$("watch-auto-btn").addEventListener("click", () => {
  if (watchTimer) {
    clearInterval(watchTimer); watchTimer = null;
    $("watch-auto-btn").textContent = "Auto re-check every 15 min: OFF";
  } else {
    watchTimer = setInterval(runWatchPass, WATCH_MS);
    $("watch-auto-btn").textContent = "Auto re-check every 15 min: ON";
    runWatchPass();
  }
});
$("watch-clear-btn").addEventListener("click", () => {
  if (!confirm("Clear the watch state and decision log in this browser?")) return;
  localStorage.removeItem(LS_STATE); localStorage.removeItem(LS_LOG);
  renderWatchGrid({}); renderLog();
});
$("log-export-btn").addEventListener("click", () => {
  const log = loadLS(LS_LOG, []);
  const blob = new Blob([log.map((e) => JSON.stringify(e)).join("\n") + "\n"], { type: "application/jsonl" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "sentinel-decisions.jsonl"; a.click();
  URL.revokeObjectURL(a.href);
});

renderWatchGrid(loadLS(LS_STATE, {}));
renderLog();
