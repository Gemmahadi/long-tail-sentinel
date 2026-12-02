// Sentinel — HTTP helper: fetch with retries, 429 backoff, per-host pacing.
// Works in Node 18+ and browsers (global fetch). No dependencies.
const lastCall = new Map(); // host -> timestamp of last request
const MIN_GAP_MS = 350; // pacing between calls to the same host

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return "unknown"; }
}

/** GET JSON with retries. Returns { ok, status, data, error, attempts, ms }. */
export async function fetchJSON(url, opts = {}) {
  const { retries = 3, timeoutMs = 20000, headers = {}, label = "" } = opts;
  const t0 = Date.now();
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    // Pace calls to the same host (CoinGecko public API is ~10-30/min).
    const host = hostOf(url);
    const gap = Date.now() - (lastCall.get(host) || 0);
    if (gap < MIN_GAP_MS) await sleep(MIN_GAP_MS - gap);
    lastCall.set(host, Date.now());
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "Sentinel/1.0 (research-only token watchdog)", ...headers },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.status === 429) {
        const wait = Math.min(60000, (parseInt(res.headers.get("retry-after") || "10", 10) || 10) * 1000 * attempt);
        lastErr = new Error(`HTTP 429 rate-limited${label ? ` (${label})` : ""}`);
        if (attempt < retries) { await sleep(wait); continue; }
        return { ok: false, status: 429, data: null, error: lastErr.message, attempts: attempt, ms: Date.now() - t0 };
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        lastErr = new Error(`HTTP ${res.status}${label ? ` (${label})` : ""}: ${body.slice(0, 160)}`);
        if (res.status >= 500 && attempt < retries) { await sleep(1500 * attempt); continue; }
        return { ok: false, status: res.status, data: null, error: lastErr.message, attempts: attempt, ms: Date.now() - t0 };
      }
      const data = await res.json();
      return { ok: true, status: res.status, data, error: null, attempts: attempt, ms: Date.now() - t0 };
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await sleep(1200 * attempt);
    }
  }
  return { ok: false, status: 0, data: null, error: String(lastErr?.message || lastErr), attempts: retries, ms: Date.now() - t0 };
}

// Real RPC implementation (POST).
export async function rpcPost(endpoint, method, params, opts = {}) {
  const { retries = 3, timeoutMs = 20000 } = opts;
  const t0 = Date.now();
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const host = hostOf(endpoint);
    const gap = Date.now() - (lastCall.get(host) || 0);
    if (gap < MIN_GAP_MS) await sleep(MIN_GAP_MS - gap);
    lastCall.set(host, Date.now());
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: attempt, method, params }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const data = await res.json().catch(() => null);
      if (data && data.error) {
        // 429 from public RPC: back off and retry; anything else is final.
        if (data.error.code === 429 && attempt < retries) { await sleep(4000 * attempt); continue; }
        return { ok: false, status: res.status, data: null, error: `RPC ${method}: ${data.error.message || JSON.stringify(data.error)}`, attempts: attempt, ms: Date.now() - t0 };
      }
      if (!res.ok || !data) {
        return { ok: false, status: res.status, data: null, error: `RPC ${method}: HTTP ${res.status}`, attempts: attempt, ms: Date.now() - t0 };
      }
      return { ok: true, status: res.status, data: data.result, error: null, attempts: attempt, ms: Date.now() - t0 };
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await sleep(1200 * attempt);
    }
  }
  return { ok: false, status: 0, data: null, error: String(lastErr?.message || lastErr), attempts: retries, ms: Date.now() - t0 };
}
