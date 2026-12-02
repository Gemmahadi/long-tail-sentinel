// Sentinel — memo generation.
// Deterministic memo always works (no key). If GEMINI_API_KEY is set, a
// short plain-language memo is generated via Gemini REST and clearly marked;
// any failure falls back to the deterministic memo. Research-only text.
export async function deterministicMemo(report, resolved) {
  const { score, verdict, signals } = report;
  const ratio = (s) => s.points / s.max;
  const best = [...signals].sort((a, b) => ratio(b) - ratio(a)).slice(0, 2);
  const weak = [...signals].filter((s) => ratio(s) < 0.99).sort((a, b) => ratio(a) - ratio(b)).slice(0, 2);
  const lines = [
    `${resolved.name} (${resolved.symbol}) scores ${score}/100 — ${verdict}.`,
    `Strongest: ${best.map((s) => `${s.label.split(" (")[0]} ${s.points}/${s.max}`).join("; ")}.`,
    weak.length
      ? `Weakest: ${weak.map((s) => `${s.label.split(" (")[0]} ${s.points}/${s.max} — ${s.value}`).join("; ")}.`
      : "Weakest: none — every signal is at full marks.",
    verdict === "PASS"
      ? "No red flag in the 7 signals. Still: this is research, not advice — re-check before any decision."
      : verdict === "CAUTION"
        ? "Usable with care: check the weakest signals above and watch for a verdict flip."
        : "Do not touch without your own deeper check — one or more signals are in the danger zone.",
  ];
  return { text: lines.join(" "), source: "deterministic" };
}

export async function geminiMemo(report, resolved) {
  const key = typeof process !== "undefined" ? process.env?.GEMINI_API_KEY : "";
  if (!key) return null;
  const prompt = `You are a cautious crypto research assistant. Write a 3-sentence plain-language memo about Solana token ${resolved.name} (${resolved.symbol}, mint ${resolved.mint}). Score ${report.score}/100, verdict ${report.verdict}. Signals: ${report.signals.map((s) => `${s.label}: ${s.points}/${s.max} (${s.value})`).join("; ")}. Never give investment advice; end with "Research only — not financial advice."`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        signal: ctrl.signal,
      },
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
    return text ? { text, source: "gemini-2.5-flash" } : null;
  } catch {
    return null;
  }
}

export async function buildMemo(report, resolved) {
  const ai = await geminiMemo(report, resolved);
  if (ai) return ai;
  return deterministicMemo(report, resolved);
}
