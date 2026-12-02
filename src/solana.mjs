// Sentinel — Solana RPC layer (public endpoints, no key).
// CLI uses api.mainnet-beta.solana.com (works server-side); the web UI uses
// PublicNode because mainnet-beta rejects browser Origin requests (403).
// Every call tries mainnet-beta first, then PublicNode as fallback — the
// public node rate-limits getTokenLargestAccounts aggressively (429).
import { RPC_MAIN, RPC_BROWSER } from "./config.mjs";
import { rpcPost, sleep } from "./http.mjs";

export function rpcEndpoint() {
  const isBrowser = typeof window !== "undefined";
  return isBrowser ? RPC_BROWSER : RPC_MAIN;
}

const FALLBACKS = [RPC_MAIN, RPC_BROWSER];

/** Try each public RPC endpoint in turn; return the first success. */
async function rpcTryAll(method, params, opts = {}) {
  let last = null;
  for (const ep of FALLBACKS) {
    const r = await rpcPost(ep, method, params, opts);
    if (r.ok) return { ...r, endpoint: ep };
    last = { ...r, endpoint: ep };
    await sleep(800); // don't hammer the next endpoint immediately
  }
  return last;
}

/** Mint account: mint authority / freeze authority / decimals / supply. */
export async function rpcMintInfo(mint, endpoint) {
  const r = endpoint
    ? await rpcPost(endpoint, "getAccountInfo", [mint, { encoding: "jsonParsed" }])
    : await rpcTryAll("getAccountInfo", [mint, { encoding: "jsonParsed" }]);
  if (!r.ok) return { data: null, source: `Solana RPC getAccountInfo`, error: r.error };
  const info = r.data?.value?.data?.parsed?.info;
  if (!info || r.data?.value?.data?.parsed?.type !== "mint") {
    return { data: null, source: `Solana RPC getAccountInfo`, error: "address is not a token mint" };
  }
  return {
    data: {
      mintAuthority: info.mintAuthority ?? null, // null = revoked (good)
      freezeAuthority: info.freezeAuthority ?? null, // null = revoked (good)
      decimals: info.decimals, supplyRaw: info.supply, isInitialized: info.isInitialized,
    },
    source: `https://solscan.io/token/${mint}`,
    error: null,
  };
}

/** Total supply (cross-check against GeckoTerminal FDV math). */
export async function rpcTokenSupply(mint, endpoint) {
  const r = endpoint
    ? await rpcPost(endpoint, "getTokenSupply", [mint])
    : await rpcTryAll("getTokenSupply", [mint]);
  if (!r.ok) return { data: null, source: `Solana RPC getTokenSupply`, error: r.error };
  return { data: { amount: r.data?.amount, decimals: r.data?.decimals, uiAmount: r.data?.uiAmount }, source: `https://solscan.io/token/${mint}`, error: null };
}

/** Top holders. Public RPC rate-limits this call (429) — fast-fail (1 retry
 *  per endpoint) and let the scorer degrade to neutral instead of stalling
 *  the whole check for ~30s of backoff. */
export async function rpcLargestAccounts(mint, endpoint) {
  const r = endpoint
    ? await rpcPost(endpoint, "getTokenLargestAccounts", [mint], { retries: 1 })
    : await rpcTryAll("getTokenLargestAccounts", [mint], { retries: 1 });
  if (!r.ok) return { data: null, source: `Solana RPC getTokenLargestAccounts`, error: r.error };
  const accounts = (r.data?.value || []).map((a) => ({ address: a.address, uiAmount: a.uiAmount }));
  return { data: accounts, source: `https://solscan.io/token/${mint}#holders`, error: null };
}
