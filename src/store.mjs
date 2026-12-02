// Sentinel — Node-only persistence: watchlist, verdict state, JSONL decision log.
// The browser UI uses localStorage instead (see app.js).
import fs from "node:fs";
import path from "node:path";

export function loadWatchlist(file) {
  const raw = fs.readFileSync(file, "utf8");
  // Tolerate //-comment lines (JSONC-style) so the file can document itself.
  const json = raw.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  const list = JSON.parse(json);
  if (!Array.isArray(list)) throw new Error("watchlist.json must be a JSON array");
  return list.slice(0, 10); // hard cap: 10 tokens
}

export function loadState(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; }
}

export function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + "\n");
}

export function appendLog(file, entry) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(entry) + "\n");
}

export function readLogTail(file, n = 20) {
  try {
    const lines = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
    return lines.slice(-n).map((l) => JSON.parse(l));
  } catch { return []; }
}
