// Rule-based parser for one-line work-log prompts, e.g.
//   30 Nov 2026 - 10:00 to 11:30 - Confirming Vini Raphael Question (credits source null) - JIRA-123
// It is forgiving (typos in month names, missing separators, "ot"/"→"/";" in times, durations, …)
// and reports `uncertain` when it had to guess, so the caller can ask the local AI instead.
// Shared by the browser (instant preview) and the API.

export type ParsedEntry = {
  date: string; // YYYY-MM-DD
  start: string; // HH:MM (24h)
  end: string; // HH:MM (24h)
  title: string;
  details: string | null;
  ticket: string | null;
};

/** Pieces the rules were sure about, even when the full parse failed (used to anchor the AI). */
export type Partial = { date?: string; start?: string; end?: string };

export type ParseResult =
  | { ok: true; value: ParsedEntry; notes: string[]; uncertain: boolean; partial: Partial }
  | { ok: false; error: string; notes: string[]; partial: Partial };

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const WEEKDAY = String.raw`(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*`;

const pad = (n: number) => String(n).padStart(2, "0");

export function toYmd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function build(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return toYmd(dt);
}

export function isValidYmd(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && build(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10)) === s;
}

/** Optimal string alignment distance (Levenshtein + adjacent transpositions). */
function osa(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Month index for a (possibly misspelled) month word, plus whether it had to be corrected. */
export function monthIndex(word: string): { index: number; fuzzy: boolean } | null {
  const w = word.toLowerCase().replace(/\.$/, "");
  if (w.length < 3 || w.length > 10 || !/^[a-z]+$/.test(w)) return null;
  const exact = MONTHS.findIndex((m) => m.startsWith(w) || (w === "sept" && m === "september"));
  if (exact >= 0) return { index: exact, fuzzy: false };
  if (w.length === 3) {
    // Only adjacent swaps for 3 letters ("nvo" → nov); substitutions would turn "man" into "mar".
    const i = MONTHS.findIndex((m) => w.split("").sort().join("") === m.slice(0, 3).split("").sort().join("") && osa(w, m.slice(0, 3)) === 1);
    return i >= 0 ? { index: i, fuzzy: true } : null;
  }
  let best = -1;
  let bestDist = Infinity;
  MONTHS.forEach((m, i) => {
    const target = w.length < m.length ? m.slice(0, Math.max(w.length, 4)) : m;
    const dist = Math.min(osa(w, target), osa(w, m));
    if (dist < bestDist) { bestDist = dist; best = i; }
  });
  const limit = w.length >= 7 ? 2 : 1;
  return bestDist <= limit ? { index: best, fuzzy: true } : null;
}

/** Like matchAll, but also returns overlapping matches (so a rejected candidate can't hide a real one). */
function* scan(re: RegExp, s: string): Generator<RegExpExecArray> {
  const r = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let m: RegExpExecArray | null;
  while ((m = r.exec(s))) {
    yield m;
    r.lastIndex = m.index + 1;
  }
}

type DateHit = { ymd: string; index: number; length: number; note?: string };

/** Find the first date anywhere in `s`. */
function findDate(s: string, now: Date): DateHit | null {
  const rel = (days: number) => toYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  const hits: DateHit[] = [];
  const push = (m: RegExpMatchArray, ymd: string | null, note?: string) => {
    if (ymd) hits.push({ ymd, index: m.index!, length: m[0].length, note });
  };

  for (const m of scan(/\b(today|tdy|yesterday|yday|tomorrow|tmr|tmrw|tomorow|tommorow|tommorrow)\b/gi, s)) {
    const w = m[1].toLowerCase();
    push(m, w.startsWith("y") ? rel(-1) : w === "today" || w === "tdy" ? rel(0) : rel(1));
  }
  for (const m of scan(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, s)) push(m, build(+m[1], +m[2], +m[3]));
  for (const m of scan(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g, s)) push(m, build(+m[3], +m[2], +m[1]));

  const yearOf = (y?: string) => (y ? +y : now.getFullYear());
  // [Mon,] 30 Nov [2026] — also glued: 30Nov2026
  const dm = new RegExp(String.raw`(?:\b${WEEKDAY},?\s+)?(?:the\s+)?\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?([a-z]{3,10})\.?,?(?:\s*(\d{4}))?(?![a-z\d])`, "gi");
  for (const m of scan(dm, s)) {
    const mi = monthIndex(m[2]);
    if (mi) push(m, build(yearOf(m[3]), mi.index + 1, +m[1]), mi.fuzzy ? `Read “${m[2]}” as ${cap(MONTHS[mi.index])}` : undefined);
  }
  // [Mon,] Nov 30[th][,] [2026]
  const md = new RegExp(String.raw`(?:\b${WEEKDAY},?\s+)?\b([a-z]{3,10})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b,?(?:\s+(\d{4})\b)?`, "gi");
  for (const m of scan(md, s)) {
    const mi = monthIndex(m[1]);
    if (mi) push(m, build(yearOf(m[3]), mi.index + 1, +m[2]), mi.fuzzy ? `Read “${m[1]}” as ${cap(MONTHS[mi.index])}` : undefined);
  }
  if (!hits.length) return null;
  // Earliest match wins; on a tie prefer the longer (more specific) one.
  hits.sort((a, b) => a.index - b.index || b.length - a.length);
  return hits[0];
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Public helper used by the to-do parser: the whole string must be a date. */
export function parseDate(input: string, now: Date = new Date()): string | null {
  const t = input.trim().replace(/[.,]$/, "");
  const hit = findDate(t, now);
  return hit && hit.index === 0 && hit.length >= t.length - 1 ? hit.ymd : null;
}

type RawTime = { h: number; m: number; mer: "am" | "pm" | null; padded?: boolean };

function readTime(token: string): RawTime | null {
  const t = token.trim().toLowerCase().replace(/\s+/g, "").replace(/\./g, (c, i, str) => (/\d/.test(str[i + 1] ?? "") ? ":" : ""));
  let m = t.match(/^(\d{1,2})(?::(\d{2}))?(am|pm|a|p)?$/);
  if (!m) {
    const mil = t.match(/^(\d{1,2})(\d{2})(am|pm)?$/); // 1130 / 930
    if (!mil) return null;
    m = [mil[0], mil[1], mil[2], mil[3]] as RegExpMatchArray;
  }
  const h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const mer = m[3] ? (m[3].startsWith("a") ? "am" : "pm") : null;
  if (min > 59 || h > 23 || (mer && (h < 1 || h > 12))) return null;
  return { h, m: min, mer, padded: /^0\d/.test(t) };
}

const to24 = (t: RawTime) => (t.mer ? (t.h % 12) + (t.mer === "pm" ? 12 : 0) : t.h) * 60 + t.m;
const hhmm = (mins: number) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;

export function parseTime(input: string): string | null {
  const t = readTime(input);
  return t ? hhmm(to24(t)) : null;
}

/** Resolve two raw times, borrowing am/pm from the other side when only one has it ("2-3pm", "2pm-3:15"). */
function resolveRange(a: RawTime, b: RawTime): { start: number; end: number; note?: string } {
  let start = to24(a);
  let end = to24(b);
  // Work-log heuristic: "3 to 5" with no am/pm and no 24h-style zero ("03:00") means the afternoon.
  if (!a.mer && !b.mer && !a.padded && a.h >= 1 && a.h <= 7 && b.h <= 11 && end > start) {
    return { start: start + 720, end: end + 720, note: `Assumed afternoon (${hhmm(start + 720)}–${hhmm(end + 720)}). Add “am” if not.` };
  }
  if (!a.mer && b.mer === "pm" && a.h < 12 && start + 720 < end) start += 720;
  if (!b.mer && a.mer === "pm" && b.h < 12 && end + 720 > start && end <= start) end += 720;
  if (!a.mer && !b.mer && end <= start && b.h < 12 && end + 720 > start && end + 720 - start <= 600) end += 720; // "11 to 1"
  return { start, end };
}

const T = String.raw`\d{1,2}(?:[:.;]\d{2})?\s*(?:[ap]\.?m\.?)?(?![a-z])|\d{3,4}(?:\s*[ap]m)?`;
const CONNECT = String.raw`\s*(?:to|ot|tp|t0|too|until|untill|unitl|till|til|thru|through|->|=>|→|~|-|–|—)\s*`;

type TimeHit = { start: string; end: string; index: number; length: number; note?: string };

function findTimeRange(s: string): TimeHit | null {
  const fix = (x: string) => x.replace(/;/g, ":");
  // 10:00 to 11:30 / 10-11 / 2pm–3:15pm / 1000 to 1130
  const range = new RegExp(String.raw`(?<![\d:.])(${T})${CONNECT}(${T})(?![\d:])`, "gi");
  for (const m of scan(range, s)) {
    const a = readTime(fix(m[1]));
    const b = readTime(fix(m[2]));
    if (!a || !b) continue;
    // A bare year-like number next to a real clock time ("2026 - 10:00") is a year, not a time.
    const bare = (x: string) => /^\d{3,4}$/.test(x.trim());
    const clock = (x: string) => /[:.;]|[ap]\.?m/i.test(x);
    if ((bare(m[1]) && /^(19|20)\d\d$/.test(m[1].trim()) && clock(m[2])) ||
        (bare(m[2]) && /^(19|20)\d\d$/.test(m[2].trim()) && clock(m[1]))) continue;
    if (bare(m[1]) !== bare(m[2]) && (bare(m[1]) ? +m[1] > 2359 : +m[2] > 2359)) continue;
    const r = resolveRange(a, b);
    if (r.end > 24 * 60) continue;
    return { start: hhmm(r.start), end: hhmm(r.end), index: m.index!, length: m[0].length, note: r.note };
  }
  // 10:00 for 90 minutes / 10am for 1.5h / 10:00 + 45m
  const dur = new RegExp(String.raw`(?<![\d:.])(${T})\s*(?:for|\+)\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)(?:\s*(\d+)\s*(?:m|min|mins|minutes?))?\b`, "gi");
  for (const m of scan(dur, s)) {
    const a = readTime(fix(m[1]));
    if (!a) continue;
    const n = parseFloat(m[2]);
    const mins = Math.round(/^h/i.test(m[3]) ? n * 60 + (m[4] ? +m[4] : 0) : n);
    const start = to24(a);
    if (mins <= 0 || start + mins > 24 * 60) continue;
    return { start: hhmm(start), end: hhmm(start + mins), index: m.index!, length: m[0].length, note: `Duration ${formatDuration(mins)} → ends ${hhmm(start + mins)}` };
  }
  // Two clock times with no connector: "10:00 11:30"
  const bare = /(?<![\d:.])(\d{1,2}[:.;]\d{2}\s*(?:[ap]m)?)\s+(\d{1,2}[:.;]\d{2}\s*(?:[ap]m)?)(?![\d:])/gi;
  for (const m of scan(bare, s)) {
    const a = readTime(fix(m[1]));
    const b = readTime(fix(m[2]));
    if (!a || !b) continue;
    const r = resolveRange(a, b);
    return { start: hhmm(r.start), end: hhmm(r.end), index: m.index!, length: m[0].length, note: r.note };
  }
  return null;
}

export function minutesBetween(start: string, end: string): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return eh * 60 + em - (sh * 60 + sm);
}

export function formatDuration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function formatLongDate(ymd: string): string {
  return fromYmd(ymd).toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
}

export function formatShortDate(ymd: string): string {
  return fromYmd(ymd).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Rebuild a prompt from an entry, used to edit an existing entry in the prompt bar. */
export function toPrompt(e: ParsedEntry): string {
  let s = `${formatShortDate(e.date)} - ${e.start} to ${e.end} - ${e.title}`;
  if (e.details) s += ` (${e.details})`;
  if (e.ticket) s += ` - ${e.ticket}`;
  return s;
}

/** Jira projects whose keys are always the ticket, wherever they appear in a prompt and however they're typed. */
export const PINNED_PROJECTS = ["SNIF"];
const PIN_GROUP = PINNED_PROJECTS.join("|");
// "SNIF-123", "snif 123", "SNIF123", "SNIF_123", "SNIF #123", optionally in [] or (); not "SNIF 10:00" / "SNIF 2pm".
const PIN_KEY_RE = new RegExp(String.raw`[\[(]?\b(${PIN_GROUP})\s*[-_#]?\s*(\d+)\b(?![:.]\d|\s*[ap]\.?m\b)[\])]?`, "gi");
const PIN_URL_RE = new RegExp(String.raw`https?:\/\/\S*?\/browse\/(?:${PIN_GROUP})-\d+\S*`, "i");

/**
 * Take a pinned ticket (SNIF-123 in any spelling, or a …/browse/SNIF-123 link) out of a prompt before dates and
 * times are read, so its digits are never taken for a time and it never ends up in the title.
 */
export function extractPinnedTicket(text: string): { text: string; ticket: string | null } {
  const without = (i: number, len: number) => `${text.slice(0, i)} ${text.slice(i + len)}`.replace(/\s+/g, " ").trim();
  const u = text.match(PIN_URL_RE);
  if (u?.index !== undefined) return { text: without(u.index, u[0].length), ticket: u[0] };
  for (const m of text.matchAll(PIN_KEY_RE)) {
    if (/https?:\/\/\S*$/i.test(text.slice(0, m.index))) continue; // part of some other link
    return { text: without(m.index!, m[0].length), ticket: `${m[1].toUpperCase()}-${Number(m[2])}` };
  }
  return { text, ticket: null };
}

const URL_RE = /^https?:\/\/\S+$/i;
const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]{0,14}[-_#]?\d+$/; // JIRA-12, PAY_88, CRD123, #42
const looksLikeTicket = (seg: string) =>
  URL_RE.test(seg) || TICKET_KEY.test(seg) || /^#\d+$/.test(seg) || /\bticket\b/i.test(seg) || /^[A-Z]{2,}-\d+\b/.test(seg);

const cut = (s: string, index: number, length: number) => `${s.slice(0, index)}\u0001${s.slice(index + length)}`;

const ORDINAL_WORDS = [
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth",
];
const ORDINALS: Record<string, number> = {};
ORDINAL_WORDS.forEach((w, i) => (ORDINALS[w] = i + 1));
ORDINALS.twentieth = 20;
ORDINALS.thirtieth = 30;
ORDINAL_WORDS.slice(0, 9).forEach((w, i) => (ORDINALS[`twenty${w}`] = 21 + i));
ORDINALS.thirtyfirst = 31;
const ORDINAL_RE = new RegExp(
  String.raw`\b((?:(?:twenty|thirty)[\s-]?)?(?:${[...ORDINAL_WORDS, "twentieth", "thirtieth"].join("|")}))\b(\s+(?:of\s+)?)([a-z]{3,10})\b`,
  "gi",
);
/** "thirtieth of November" → "30th of November"; only when a month follows, so "first draft" stays text. */
function replaceOrdinals(s: string): string {
  return s.replace(ORDINAL_RE, (all, word: string, sep: string, next: string) => {
    const n = ORDINALS[word.toLowerCase().replace(/[\s-]+/g, "")];
    return n && monthIndex(next) ? `${n}th${sep}${next}` : all;
  });
}

/** Validate a structured entry (from the AI or an API client). */
export function validateEntry(v: unknown): { ok: true; value: ParsedEntry } | { ok: false; error: string } {
  if (!v || typeof v !== "object") return { ok: false, error: "Missing entry" };
  const o = v as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  const date = str(o.date);
  const start = str(o.start) && parseTime(o.start as string);
  const end = str(o.end) && parseTime(o.end as string);
  const title = str(o.title);
  if (!date || !isValidYmd(date)) return { ok: false, error: "Invalid date" };
  if (!start || !end) return { ok: false, error: "Invalid start/end time" };
  if (minutesBetween(start, end) <= 0) return { ok: false, error: `End time (${end}) must be after start time (${start})` };
  if (!title) return { ok: false, error: "Missing a description of what you did" };
  return { ok: true, value: { date, start, end, title, details: str(o.details), ticket: str(o.ticket) } };
}

export function parsePrompt(input: string, now: Date = new Date()): ParseResult {
  const notes: string[] = [];
  const partial: Partial = {};
  const raw = input.trim().replace(/\s+/g, " ");
  if (!raw) {
    return { ok: false, error: "Type an entry, e.g. 30 Nov 2026 - 10:00 to 11:30 - What you did - TICKET-1", notes, partial };
  }

  // SNIF-123 etc. is always the ticket: take it out first.
  const pin = extractPinnedTicket(raw);
  let s = pin.text;
  // Keep URLs intact (their digits/dashes would confuse date/time matching).
  const urls: string[] = [];
  s = s.replace(/https?:\/\/\S+/gi, (u) => `\u0000${urls.push(u) - 1}\u0000`);
  // "thirtieth of November" → "30th of November"
  s = replaceOrdinals(s);

  const dateHit = findDate(s, now);
  let date: string;
  let uncertain = false;
  if (dateHit) {
    date = dateHit.ymd;
    partial.date = date;
    if (dateHit.note) notes.push(dateHit.note);
    s = cut(s, dateHit.index, dateHit.length);
  } else {
    date = toYmd(now);
    // Something date-like we couldn't read (e.g. "30 Nvoember 2026") — don't silently use today.
    if (/\b20\d{2}\b|^\s*\d{1,2}\s*[a-z]{3,}/i.test(s)) uncertain = true;
    notes.push("No date found, using today");
  }

  s = clockWords(s);
  const timeHit = findTimeRange(s);
  if (!timeHit) {
    return { ok: false, error: "Missing time range, e.g. 10:00 to 11:30", notes, partial };
  }
  partial.start = timeHit.start;
  partial.end = timeHit.end;
  if (timeHit.note) notes.push(timeHit.note);
  if (minutesBetween(timeHit.start, timeHit.end) <= 0) {
    return { ok: false, error: `End time (${timeHit.end}) must be after start time (${timeHit.start})`, notes, partial };
  }
  s = cut(s, timeHit.index, timeHit.length);

  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => urls[+i]);
  const desc = describe(s);
  if (!desc) return { ok: false, error: "Missing a description of what you did", notes, partial };
  const { title, details, ticket } = withPinned(desc, pin.ticket);

  // Leftover date/time words in the title mean we probably misread something: hand it to the AI,
  // and don't pin the AI to the part that looks wrong.
  const timeSuspect = /\b\d{1,2}[:.]\d{2}\b|\b(half|quarter|noon|midday|midnight|morning|afternoon|evening|tonight|o'?clock|[ap]m)\b/i.test(title);
  const dateSuspect = /\b20\d{2}\b|\b(last|next|ago|yesterday|today|tomorrow)\b/i.test(title) || new RegExp(String.raw`\b${WEEKDAY}\b`, "i").test(title) || (!dateHit && /^\d/.test(title));
  if (timeSuspect) { uncertain = true; delete partial.start; delete partial.end; }
  if (dateSuspect) { uncertain = true; delete partial.date; }

  return { ok: true, value: { date, start: timeHit.start, end: timeHit.end, title, details, ticket }, notes, uncertain, partial };
}

/**
 * Split what's left of a prompt (date/time already removed) into title, details and ticket.
 * Splits on the user's own separators; holes left by removed date/time text (\u0001) just become spaces,
 * so "fixed the bug 1-2pm today (report)" keeps its title in one piece.
 */
export function describe(text: string): { title: string; details: string | null; ticket: string | null } | null {
  const segments = text
    // Connector words that belonged to the removed date/time ("from 9 for 2 hours", "at 3pm", "on 30 Nov").
    .replace(/\b(?:from|at|between|since|starting|on)\s*(?=\u0001)/gi, "")
    .split(/\s*\|\s*|\s+[-–—]\s+|\s+[-–—](?=\S)|(?<=\S)[-–—]\s+/)
    .map((x) => x.replace(/\u0001/g, " ").replace(/\s+/g, " ").trim().replace(/^[\s,;:\-–—|]+|[\s,;:\-–—|]+$/g, ""))
    .filter(Boolean);
  if (!segments.length) return null;

  let ticket: string | null = null;
  if (segments.length >= 2 && looksLikeTicket(segments[segments.length - 1])) {
    ticket = segments.pop()!;
  } else if (segments.length >= 2 && segments.length === 2 && !/\s/.test(segments[1]) && /\d/.test(segments[1])) {
    ticket = segments.pop()!;
  } else {
    // "Fix bug JIRA-12" / "Fix bug https://…": trailing ticket without a separator
    const last = segments[segments.length - 1];
    const m = last.match(/^(.+?)\s+(https?:\/\/\S+|[A-Z][A-Z0-9]{1,14}-\d+|#\d+)$/);
    if (m) { segments[segments.length - 1] = m[1]; ticket = m[2]; }
  }

  let titlePart = segments.join(" - ");
  let details: string | null = null;
  const dm = titlePart.match(/^(.*?)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/);
  if (dm && dm[1].trim()) {
    titlePart = dm[1].trim();
    details = dm[2].trim() || null;
  }
  const title = titlePart.trim();
  return title ? { title, details, ticket } : null;
}

/** A pinned ticket wins; anything else that looked like a ticket stays in the title rather than being lost. */
export function withPinned<T extends { title: string; ticket: string | null }>(desc: T, pinned: string | null): T {
  if (!pinned) return desc;
  return { ...desc, ticket: pinned, title: desc.ticket ? `${desc.title} - ${desc.ticket}` : desc.title };
}

/** "half past 2" / "half 2" → 2:30, "quarter past 9" → 9:15, "quarter to 5" → 4:45 */
function clockWords(s: string): string {
  return s
    .replace(/\bhalf\s+past\s+(\d{1,2})\b(?![:.]\d)/gi, "$1:30")
    .replace(/\bquarter\s+past\s+(\d{1,2})\b(?![:.]\d)/gi, "$1:15")
    .replace(/\bquarter\s+to\s+(\d{1,2})\b(?![:.]\d)/gi, (_, h: string) => `${(+h + 11) % 12 || 12}:45`)
    .replace(/\bhalf\s+(\d{1,2})\b(?![:.]\d)/gi, "$1:30");
}

/** Remove the given phrases (case-insensitive, first occurrence each) from `text`, leaving \u0001 holes. */
export function removePhrases(text: string, phrases: string[]): { text: string; missing: string[] } {
  let out = text;
  const missing: string[] = [];
  for (const p of phrases.map((x) => x.trim()).filter(Boolean).sort((a, b) => b.length - a.length)) {
    const i = out.toLowerCase().indexOf(p.toLowerCase());
    if (i < 0) { missing.push(p); continue; }
    out = cut(out, i, p.length);
  }
  return { text: out, missing };
}
