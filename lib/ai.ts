// Server-only: asks the local Ollama model to read the date/time out of a messy prompt.
// The model only decides WHEN (date, start, end) and quotes the words it read that from.
// Title/details/ticket are then cut deterministically from the user's own text, so no word is
// ever dropped or reworded by the model.
import {
  describe, extractPinnedTicket, formatLongDate, type ParsedEntry, type Partial, removePhrases, validateEntry, withPinned,
} from "./parse";

const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";
export const AI_MODEL = process.env.OLLAMA_MODEL ?? "qwen2.5:3b";

const SCHEMA = {
  type: "object",
  properties: {
    understood: { type: "boolean" },
    date: { type: "string" },
    start: { type: "string" },
    end: { type: "string" },
    when: { type: "array", items: { type: "string" } },
    title: { type: "string" },
  },
  required: ["understood", "date", "start", "end", "when", "title"],
};

const SYSTEM = `You read WHEN a piece of work happened from one line of a work log, and return JSON.
Fields:
- date: YYYY-MM-DD. Resolve relative words (today, yday, yesterday, last friday, this morning) from the given today. Fix typos in month names. If no date is given, use today.
- start, end: 24-hour HH:MM. Fix typos ("10;30" = 10:30, "1130" = 11:30, "ot" = to). "half 2" = 2:30, "quarter past 9" = 9:15, "quarter to 5" = 4:45. If a duration is given instead of an end, compute end. Without am/pm assume working hours (08:00-19:00), so "2 till 4" = 14:00-16:00.
- when: the exact words copied from the line (same spelling) that express the date, time and duration, as one or more phrases. Example: ["yday from half 2 till 4pm"].
- title: the rest of the line (what was done), unchanged.
- understood: false if there is no time information at all.

Examples (today = 2026-11-30, Monday):
"30 Novmbr 2026 10;00 ot 11:30 Confirming Vini question (credits null) CRD-12"
{"understood":true,"date":"2026-11-30","start":"10:00","end":"11:30","when":["30 Novmbr 2026 10;00 ot 11:30"],"title":"Confirming Vini question (credits null) CRD-12"}
"yday from half 2 till 4pm pairing w/ Ana on export bug"
{"understood":true,"date":"2026-11-29","start":"14:30","end":"16:00","when":["yday from half 2 till 4pm"],"title":"pairing w/ Ana on export bug"}
"standup + planning q4x7 last friday 9am 45 mins"
{"understood":true,"date":"2026-11-27","start":"09:00","end":"09:45","when":["last friday 9am 45 mins"],"title":"standup + planning q4x7"}
"lunch"
{"understood":false,"date":"2026-11-30","start":"","end":"","when":[],"title":"lunch"}`;

export type AiResult = { ok: true; value: ParsedEntry; notes: string[] } | { ok: false; error: string };

export async function aiParse(input: string, today: string, anchor: Partial = {}): Promise<AiResult> {
  // SNIF-123 etc. is always the ticket: the model never sees it, so it can't read its digits as a time or reword it.
  const pin = extractPinnedTicket(input);
  const prompt = pin.text;
  const hints = [
    anchor.date && `date is definitely ${anchor.date}`,
    anchor.start && anchor.end && `time is definitely ${anchor.start}-${anchor.end}`,
  ].filter(Boolean);
  const user = `Today is ${today} (${formatLongDate(today).split(" ")[0]}).${hints.length ? ` Known: ${hints.join("; ")}.` : ""}\n"${prompt}"`;

  let res: Response;
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        model: AI_MODEL,
        stream: false,
        format: SCHEMA,
        keep_alive: "30m",
        options: { temperature: 0, num_ctx: 2048 },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: user },
        ],
      }),
    });
  } catch (e) {
    return { ok: false, error: `Local AI unavailable (${e instanceof Error ? e.message : e})` };
  }
  if (!res.ok) return { ok: false, error: `Local AI error: HTTP ${res.status} ${await res.text().catch(() => "")}`.trim() };

  let out: { understood?: boolean; date?: string; start?: string; end?: string; when?: unknown; title?: string };
  try {
    const data = await res.json();
    out = JSON.parse(data.message?.content ?? "{}");
  } catch {
    return { ok: false, error: "Local AI returned an unreadable answer" };
  }
  if (out.understood === false) return { ok: false, error: "Couldn't find a time range. Try e.g. 10:00 to 11:30" };

  // Description comes from the user's own text minus the phrases the model said were date/time.
  const notes: string[] = [];
  const when = Array.isArray(out.when) ? out.when.filter((w): w is string => typeof w === "string") : [];
  const removed = removePhrases(prompt, when);
  let desc = when.length && !removed.missing.length ? describe(removed.text) : null;
  if (!desc) {
    // Model's quote didn't match the text; fall back to its own title (flagged).
    desc = describe(out.title ?? "");
    notes.push("Description taken from the AI's reading, so check the wording");
  }

  // What the rules were sure about wins over the model.
  const v = validateEntry({ date: out.date, start: out.start, end: out.end, ...(desc && withPinned(desc, pin.ticket)), ...anchor });
  if (!v.ok) return { ok: false, error: `AI answer rejected: ${v.error}` };
  return { ok: true, value: v.value, notes };
}

export async function aiStatus(): Promise<{ state: "ready" | "missing-model" | "offline"; model: string }> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2_000), cache: "no-store" });
    if (!res.ok) return { state: "offline", model: AI_MODEL };
    const { models = [] } = (await res.json()) as { models?: { name: string }[] };
    const want = AI_MODEL.includes(":") ? AI_MODEL : `${AI_MODEL}:latest`;
    return { state: models.some((m) => m.name === want) ? "ready" : "missing-model", model: AI_MODEL };
  } catch {
    return { state: "offline", model: AI_MODEL };
  }
}
