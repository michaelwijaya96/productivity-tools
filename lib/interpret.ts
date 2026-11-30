// Server-only hybrid: rules first (instant), local AI when the rules fail or had to guess.
import { aiParse } from "./ai";
import { fromYmd, parsePrompt, toYmd, type ParsedEntry } from "./parse";

export type Interpretation =
  | { ok: true; value: ParsedEntry; source: "rules" | "ai"; notes: string[] }
  | { ok: false; error: string; source: "rules" | "ai"; notes: string[] };

export const TIME_HINT = /\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midday|midnight|half|quarter|hours?|mins?|minutes?)\b/i;

export function todayFrom(body: { today?: unknown }): string {
  return typeof body.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : toYmd(new Date());
}

export async function interpret(prompt: string, today: string): Promise<Interpretation> {
  const rules = parsePrompt(prompt, fromYmd(today));
  if (rules.ok && !rules.uncertain) return { ok: true, value: rules.value, source: "rules", notes: rules.notes };
  if (!prompt.trim()) return { ok: false, error: rules.ok ? "" : rules.error, source: "rules", notes: [] };
  // Rules read both times clearly and the range is wrong (end before start): that's the user's mistake to fix, not to guess.
  if (!rules.ok && rules.partial.start && rules.partial.end) return { ok: false, error: rules.error, source: "rules", notes: rules.notes };
  // Nothing time-like at all (e.g. still typing the title): the AI can't help, don't spend GPU on it.
  if (!rules.ok && !TIME_HINT.test(prompt)) return { ok: false, error: rules.error, source: "rules", notes: rules.notes };

  const ai = await aiParse(prompt, today, rules.partial);
  if (ai.ok) return { ok: true, value: ai.value, source: "ai", notes: ["Date/time read by local AI, check before saving", ...ai.notes] };

  // AI failed/unavailable: fall back to whatever the rules had.
  if (rules.ok) return { ok: true, value: rules.value, source: "rules", notes: [...rules.notes, ai.error] };
  return { ok: false, error: rules.error, source: "rules", notes: [ai.error] };
}
