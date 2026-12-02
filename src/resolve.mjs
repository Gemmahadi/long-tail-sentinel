// Sentinel — input resolution: mint address or ticker -> { mint, cgId, symbol, name }.
// Resolution order: (1) known ticker map, (2) raw mint address (then ask
// GeckoTerminal for its CoinGecko id), (3) CoinGecko search for unknown
// tickers (exact-symbol match, then fetch its Solana mint from /coins/{id}).
import { KNOWN_TOKENS, isMintAddress } from "./config.mjs";
import { gtToken, cgSearchTicker, cgCoinPlatforms } from "./coingecko.mjs";

export async function resolveInput(input, trace) {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("empty input — pass a mint address or ticker (e.g. BONK)");
  const upper = raw.toUpperCase();

  if (KNOWN_TOKENS[upper]) {
    const k = KNOWN_TOKENS[upper];
    trace?.(`resolve: known ticker ${upper} -> ${k.mint} (cgId=${k.cgId || "none"})`);
    return { mint: k.mint, cgId: k.cgId, symbol: upper, name: k.name, how: "known-map" };
  }

  if (isMintAddress(raw)) {
    trace?.(`resolve: mint address ${raw} — asking GeckoTerminal for CoinGecko id`);
    const gt = await gtToken(raw);
    const cgId = gt.data?.cgId || null;
    const symbol = gt.data?.symbol || raw.slice(0, 4);
    const name = gt.data?.name || symbol;
    trace?.(`resolve: GeckoTerminal says symbol=${symbol} cgId=${cgId || "none"}`);
    return { mint: raw, cgId, symbol: symbol.toUpperCase(), name, how: "mint+gt" };
  }

  // Unknown ticker: CoinGecko search, then authoritative mint from /coins/{id}.
  trace?.(`resolve: unknown ticker "${raw}" — CoinGecko search`);
  const s = await cgSearchTicker(raw);
  if (!s.data) throw new Error(`cannot resolve "${raw}": ${s.error}`);
  const cgId = s.data.id;
  const p = await cgCoinPlatforms(cgId);
  const mint = p.data?.solanaMint || null;
  trace?.(`resolve: search -> ${cgId} (${s.data.name}), solana mint=${mint || "none on CoinGecko"}`);
  if (!mint) throw new Error(`"${raw}" resolved to CoinGecko ${cgId} but it has no Solana mint listed — pass the mint address directly`);
  return { mint, cgId, symbol: (p.data?.symbol || s.data.symbol || raw).toUpperCase(), name: p.data?.name || s.data.name, how: "search" };
}
