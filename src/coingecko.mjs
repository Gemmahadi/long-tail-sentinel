// Sentinel — CoinGecko + GeckoTerminal data layer.
// Keyless by design. If COINGECKO_API_KEY is set (env in Node, or the key
// field in the web UI — never stored), native CoinGecko /onchain/* endpoints
// are used; otherwise GeckoTerminal (CoinGecko's on-chain API) serves the
// same data without a key. All functions return { data, source, error } and
// never throw for a single failed call — the scorer degrades gracefully.
import { CG_BASE, CG_PRO_BASE, GT_BASE } from "./config.mjs";
import { fetchJSON } from "./http.mjs";

export function cgConfig() {
  // In the browser, import.meta.env is undefined; key comes from UI input.
  const key = (typeof process !== "undefined" && process.env?.COINGECKO_API_KEY) || "";
  return key
    ? { base: CG_PRO_BASE, headers: { "x-cg-pro-api-key": key }, keyMode: "pro" }
    : { base: CG_BASE, headers: {}, keyMode: "demo" };
}

export function setBrowserCgKey(key) {
  // Web UI only: keep the key in memory for this page session, never persist.
  globalThis.__SENTINEL_CG_KEY = key || "";
}

export function activeCgConfig() {
  const mem = globalThis.__SENTINEL_CG_KEY || "";
  if (mem) return { base: CG_PRO_BASE, headers: { "x-cg-pro-api-key": mem }, keyMode: "pro" };
  return cgConfig();
}

/** Token price + FDV + top pools from GeckoTerminal (keyless). */
export async function gtToken(mint) {
  const r = await fetchJSON(`${GT_BASE}/networks/solana/tokens/${mint}`, { label: "geckoterminal:token" });
  if (!r.ok) return { data: null, source: `GeckoTerminal token ${mint}`, error: r.error };
  const a = r.data?.data?.attributes;
  if (!a) return { data: null, source: `GeckoTerminal token ${mint}`, error: "empty token response" };
  return {
    data: {
      name: a.name, symbol: a.symbol, decimals: a.decimals,
      priceUsd: parseFloat(a.price_usd || "0") || null,
      fdvUsd: parseFloat(a.fdv_usd || "0") || null,
      marketCapUsd: parseFloat(a.market_cap_usd || "0") || null,
      volume24hUsd: parseFloat(a.volume_usd?.h24 || "0") || null,
      totalReserveUsd: parseFloat(a.total_reserve_in_usd || "0") || null,
      cgId: a.coingecko_coin_id || null,
      imageUrl: a.image_url || null,
    },
    source: `https://www.geckoterminal.com/solana/tokens/${mint}`,
    error: null,
  };
}

/** Pools for a token from GeckoTerminal (keyless). */
export async function gtPools(mint) {
  const r = await fetchJSON(`${GT_BASE}/networks/solana/tokens/${mint}/pools?page=1`, { label: "geckoterminal:pools" });
  if (!r.ok) return { data: [], source: `GeckoTerminal pools ${mint}`, error: r.error };
  const pools = (r.data?.data || []).map((p) => {
    const a = p.attributes || {};
    return {
      address: a.address,
      name: a.name,
      dex: p.relationships?.dex?.data?.id || null,
      createdAt: a.pool_created_at || null,
      reserveUsd: parseFloat(a.reserve_in_usd || "0") || 0,
      volume24hUsd: parseFloat(a.volume_usd?.h24 || "0") || 0,
      fdvUsd: parseFloat(a.fdv_usd || "0") || null,
      change24h: parseFloat(a.price_change_percentage?.h24 ?? "NaN"),
      buys24h: a.transactions?.h24?.buys ?? null,
      sells24h: a.transactions?.h24?.sells ?? null,
    };
  });
  return { data: pools, source: `https://www.geckoterminal.com/solana/tokens/${mint}/pools`, error: null };
}

/** CoinGecko public market data for a known coin id (keyless). */
export async function cgMarkets(cgId) {
  const { base, headers } = activeCgConfig();
  const r = await fetchJSON(
    `${base}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(cgId)}&price_change_percentage=24h,7d`,
    { headers, label: "coingecko:markets" },
  );
  if (!r.ok || !Array.isArray(r.data) || !r.data[0]) {
    return { data: null, source: `CoinGecko /coins/markets (${cgId})`, error: r.error || "coin not found" };
  }
  const m = r.data[0];
  return {
    data: {
      id: m.id, symbol: m.symbol, name: m.name, image: m.image,
      priceUsd: m.current_price, marketCapUsd: m.market_cap, fdvUsd: m.fully_diluted_valuation,
      volume24hUsd: m.total_volume, change24h: m.price_change_percentage_24h,
      change7d: m.price_change_percentage_7d_in_currency,
      marketCapRank: m.market_cap_rank, athChangePct: m.ath_change_percentage,
      circulatingSupply: m.circulating_supply, totalSupply: m.total_supply, maxSupply: m.max_supply,
      lastUpdated: m.last_updated,
    },
    source: `https://www.coingecko.com/en/coins/${cgId}`,
    error: null,
  };
}

/** 7-day hourly price history (keyless) — used for the volatility signal. */
export async function cgChart7d(cgId) {
  const { base, headers } = activeCgConfig();
  const r = await fetchJSON(`${base}/coins/${encodeURIComponent(cgId)}/market_chart?vs_currency=usd&days=7`,
    { headers, label: "coingecko:market_chart" });
  if (!r.ok || !Array.isArray(r.data?.prices)) {
    return { data: null, source: `CoinGecko market_chart (${cgId})`, error: r.error || "no chart" };
  }
  return { data: r.data.prices, source: `https://www.coingecko.com/en/coins/${cgId}`, error: null };
}

/** Solana-ecosystem category medians (keyless) — the comparables signal. */
export async function cgSolanaCategory() {
  const { base, headers } = activeCgConfig();
  const r = await fetchJSON(
    `${base}/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=50&page=1&sparkline=false`,
    { headers, label: "coingecko:category" },
  );
  if (!r.ok || !Array.isArray(r.data) || r.data.length < 5) {
    return { data: null, source: "CoinGecko solana-ecosystem category", error: r.error || "category unavailable" };
  }
  const fdvs = r.data.map((c) => c.fully_diluted_valuation).filter((v) => typeof v === "number" && v > 0).sort((a, b) => a - b);
  const vols = r.data.map((c) => c.total_volume).filter((v) => typeof v === "number" && v > 0).sort((a, b) => a - b);
  const median = (arr) => (arr.length ? arr[Math.floor(arr.length / 2)] : null);
  return {
    data: { medianFdvUsd: median(fdvs), medianVolume24hUsd: median(vols), n: r.data.length },
    source: "https://www.coingecko.com/en/categories/solana-ecosystem",
    error: null,
  };
}

/** Resolve a ticker via CoinGecko search (keyless). Returns best exact-symbol match. */
export async function cgSearchTicker(ticker) {
  const { base, headers } = activeCgConfig();
  const r = await fetchJSON(`${base}/search?query=${encodeURIComponent(ticker)}`, { headers, label: "coingecko:search" });
  if (!r.ok) return { data: null, error: r.error };
  const coins = r.data?.coins || [];
  const exact = coins.filter((c) => c.symbol?.toUpperCase() === ticker.toUpperCase());
  const pick = exact.sort((a, b) => (a.market_cap_rank || 99999) - (b.market_cap_rank || 99999))[0] || coins[0];
  if (!pick) return { data: null, error: `no CoinGecko coin for "${ticker}"` };
  return { data: pick, error: null };
}

/** Fetch a coin's Solana mint address from CoinGecko (authoritative mapping). */
export async function cgCoinPlatforms(cgId) {
  const { base, headers } = activeCgConfig();
  const r = await fetchJSON(
    `${base}/coins/${encodeURIComponent(cgId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
    { headers, label: "coingecko:coin" },
  );
  if (!r.ok) return { data: null, error: r.error };
  return { data: { solanaMint: r.data?.platforms?.solana || null, name: r.data?.name, symbol: r.data?.symbol }, error: null };
}

/** Native CoinGecko on-chain token price (PRO key only). */
export async function cgOnchainPrice(mint) {
  const { base, headers, keyMode } = activeCgConfig();
  if (keyMode !== "pro") return { data: null, source: "coingecko:onchain (needs API key)", error: "no API key — using GeckoTerminal instead" };
  const r = await fetchJSON(`${base}/onchain/simple/networks/solana/token_price/${mint}`, { headers, label: "coingecko:onchain-price" });
  if (!r.ok) return { data: null, source: "CoinGecko /onchain/simple/token_price", error: r.error };
  return { data: r.data?.data?.[mint], source: `https://www.coingecko.com/en/coins/${mint}`, error: null };
}
