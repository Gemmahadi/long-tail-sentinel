// Sentinel — shared config. Pure ES module, no Node-only APIs:
// the CLI (agent.mjs) and the browser UI (app.js) import the same file.
export const VERSION = "1.0.0";

export const CG_BASE = "https://api.coingecko.com/api/v3";
export const CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
// GeckoTerminal is CoinGecko's on-chain API (same company, same data).
// The native CoinGecko /onchain/* endpoints return 401 without an API key
// (verified 2 Dec 2026), so keyless mode uses GeckoTerminal for pools/prices
// and the free public CoinGecko API for market data. With COINGECKO_API_KEY
// set, the native /onchain/* endpoints are used instead.
export const GT_BASE = "https://api.geckoterminal.com/api/v2";
export const RPC_MAIN = "https://api.mainnet-beta.solana.com";
// api.mainnet-beta.solana.com rejects browser Origin requests (403), so the
// web UI uses PublicNode, which sends Access-Control-Allow-Origin: *.
export const RPC_BROWSER = "https://solana-rpc.publicnode.com";

export const KNOWN_TOKENS = {
  BONK: { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", cgId: "bonk", name: "Bonk" },
  WIF: { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", cgId: "dogwifcoin", name: "dogwifhat" },
  JUP: { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", cgId: "jupiter-exchange-solana", name: "Jupiter" },
  RAY: { mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", cgId: "raydium", name: "Raydium" },
  SOL: { mint: "So11111111111111111111111111111111111111112", cgId: "solana", name: "Wrapped SOL" },
  TRUMP: { mint: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", cgId: "official-trump", name: "OFFICIAL TRUMP" },
  USELESS: { mint: "Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk", cgId: "useless-coin", name: "Useless Coin" },
  BUFFETT: { mint: "GeGrjnLfeHs5snvTRrVZMcHjtKbceiZ5iLa2m8Uvpump", cgId: null, name: "BuffettCoin" },
  STONK: { mint: "6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx", cgId: null, name: "STONK" },
  CLAUDIA: { mint: "2j5SaS7xy776qCBpyPQbZjyQSAtKiFgrwjfErthnW2ZM", cgId: null, name: "CLAUDIA" },
};

// 7-signal weights (sum = 100). Thresholds are documented in README.md.
export const WEIGHTS = {
  authority: 20,
  liquidity: 20,
  holders: 15,
  priceAction: 15,
  poolHealth: 10,
  age: 10,
  comparables: 10,
};

export const VERDICT_BANDS = { pass: 70, caution: 40 }; // >=70 PASS, 40-69 CAUTION, <40 FAIL

export function verdictFor(score) {
  if (score >= VERDICT_BANDS.pass) return "PASS";
  if (score >= VERDICT_BANDS.caution) return "CAUTION";
  return "FAIL";
}

export function isMintAddress(s) {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s || "").trim());
}
