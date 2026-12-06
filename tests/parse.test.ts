// Run: docker run --rm -v "$PWD":/w -w /w node:22-alpine node --experimental-strip-types --no-warnings --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPinnedTicket, parsePrompt, validateEntry } from "../lib/parse.ts";

const NOW = new Date(2026, 10, 30); // Mon 30 Nov 2026
const P = (s: string) => parsePrompt(s, NOW);

type Exp = { date?: string; start?: string; end?: string; title?: string; details?: string | null; ticket?: string | null; uncertain?: boolean };

const ok: [string, Exp][] = [
  ["30 Nov 2026 - 10:00 to 11:30 - Confirming Vini Raphael Question (User Requirement to check issues related to credits source become null) - Related ticket",
    { date: "2026-11-30", start: "10:00", end: "11:30", title: "Confirming Vini Raphael Question", details: "User Requirement to check issues related to credits source become null", ticket: "Related ticket" }],
  ["30 Nov 2026 - 10:00 to 11:30 - Confirming Vini Raphael Question", { title: "Confirming Vini Raphael Question", ticket: null }],
  // missing separators / punctuation
  ["30 nov 2026 10:00 to 11:30 Confirming Vini question", { date: "2026-11-30", start: "10:00", end: "11:30", title: "Confirming Vini question" }],
  ["30 Nov 2026, 10:00 to 11:30 - Confirming question", { title: "Confirming question" }],
  ["30 Nov 2026 - 10:00 to 11:30 Confirming question", { title: "Confirming question" }],
  ["30 Nov 2026 -10:00 to 11:30- Confirming question", { start: "10:00", end: "11:30", title: "Confirming question" }],
  // month typos
  ["30 Novmber 2026 - 10:00 to 11:30 - Confirming question", { date: "2026-11-30", title: "Confirming question", ticket: null }],
  ["30 Nvo 2026 - 10:00 to 11:30 - Confirming question", { date: "2026-11-30", title: "Confirming question" }],
  ["3 Decmeber 2026 - 9:00 to 10:00 - Planning", { date: "2026-12-03" }],
  ["30 Nvoemberr 2026 - 10:00 to 11:30 - Confirming question", { date: "2026-11-30", title: "Confirming question" }],
  ["30Nov2026 - 10:00 to 11:30 - Confirming question", { date: "2026-11-30", title: "Confirming question" }],
  ["30-11-2026 - 10:00 to 11:30 - Confirming question", { date: "2026-11-30", title: "Confirming question" }],
  ["Monday 30 Nov - 10:00 to 11:30 - Confirming question", { date: "2026-11-30", title: "Confirming question" }],
  ["Nov 28, 2026 - 10:00 to 11:30 - Weekend fix", { date: "2026-11-28" }],
  // time variants
  ["30 Nov 2026 - 10.00 - 11.30 - Confirming question", { start: "10:00", end: "11:30", title: "Confirming question" }],
  ["30 Nov 2026 - 10:00 till 11:30 - Confirming question", { start: "10:00", end: "11:30" }],
  ["30 Nov 2026 - 1000 to 1130 - Confirming question", { start: "10:00", end: "11:30", title: "Confirming question" }],
  ["30 Nov 2026 - 10:00 ot 11:30 - Confirming question", { start: "10:00", end: "11:30" }],
  ["30 Nov 2026 - 10:00 11:30 - Confirming question", { start: "10:00", end: "11:30", title: "Confirming question" }],
  ["30 Nov 2026 - 10 to 11.30am - Confirming question", { start: "10:00", end: "11:30" }],
  ["30 Nov 2026 - 10:00 for 90 minutes - Confirming question", { start: "10:00", end: "11:30", title: "Confirming question" }],
  ["30 Nov 2026 - 10:00 to 11;30 - Confirming question", { start: "10:00", end: "11:30" }],
  ["30 Nov 2026 – 10:00 → 11:30 – Confirming question", { start: "10:00", end: "11:30", title: "Confirming question" }],
  ["30 Nov 2026 - 2-3pm - Review", { start: "14:00", end: "15:00" }],
  ["30 Nov 2026 - 2pm-3:15pm - Code review (payments) - https://tracker.example.com/browse/PAY-1",
    { start: "14:00", end: "15:15", title: "Code review", details: "payments", ticket: "https://tracker.example.com/browse/PAY-1" }],
  ["30 Nov 2026 - 11 to 1 - Lunch & learn", { start: "11:00", end: "13:00" }],
  ["10:00 to 11:30 - 30 Nov 2026 - Confirming question", { date: "2026-11-30", start: "10:00", end: "11:30", title: "Confirming question" }],
  // tickets
  ["30 Nov 2026 - 10:00 to 11:30 - Fix bug - login page - JIRA-12", { title: "Fix bug - login page", ticket: "JIRA-12" }],
  ["30 Nov 2026 - 10:00 to 11:30 - Fix bug - login page", { title: "Fix bug - login page", ticket: null }],
  ["30 Nov 2026 - 10:00 to 11:30 - Fix bug JIRA-12", { title: "Fix bug", ticket: "JIRA-12" }],
  // relative dates
  ["today 10-11 standup", { date: "2026-11-30", start: "10:00", end: "11:00", title: "standup" }],
  ["yesterday 2pm to 3pm code review", { date: "2026-11-29", start: "14:00", end: "15:00", title: "code review" }],
  ["tmr 9:00-9:15 standup", { date: "2026-12-01" }],
  // removed date/time in the middle of free text must not split the title
  ["fixed the credits null bug 1-2:30pm today (Vini's report) CRD-77",
    { date: "2026-11-30", start: "13:00", end: "14:30", title: "fixed the credits null bug", details: "Vini's report", ticket: "CRD-77" }],
  ["thirtieth of november 10:00 to 11:30 confirming question", { date: "2026-11-30", title: "confirming question" }],
  ["the 2nd of Dec 9-10 first draft of spec", { date: "2026-12-02", start: "09:00", end: "10:00", title: "first draft of spec" }],
  // clock words
  ["yday from half 2 till 4pm pairing w/ Ana on export bug", { date: "2026-11-29", start: "14:30", end: "16:00", title: "pairing w/ Ana on export bug" }],
  ["debugged webhook retries (stripe sandbox) PAY-88 quarter past 3 to 5 yesterday",
    { date: "2026-11-29", start: "15:15", end: "17:00", title: "debugged webhook retries", details: "stripe sandbox", ticket: "PAY-88" }],
  ["today quarter to 10 till half past 11 - retro", { start: "09:45", end: "11:30", title: "retro" }],
  ["Fixed flaky test x7q from 9 for 2 hours today", { start: "09:00", end: "11:00", title: "Fixed flaky test x7q" }],
  ["today 3 to 5 - incident review", { start: "15:00", end: "17:00" }],
  ["today 03:00 to 05:00 - night deploy", { start: "03:00", end: "05:00" }],
  ["today 3am to 5am - night deploy", { start: "03:00", end: "05:00" }],
];

for (const [input, exp] of ok) {
  test(`ok: ${input}`, () => {
    const r = P(input);
    assert.ok(r.ok, `expected ok, got: ${!r.ok && r.error}`);
    if (!r.ok) return;
    for (const [k, v] of Object.entries(exp)) {
      if (k === "uncertain") assert.equal(r.uncertain, v, "uncertain");
      else assert.equal(r.value[k as keyof typeof r.value], v, k);
    }
    if (!("uncertain" in exp)) assert.equal(r.uncertain, false, `unexpectedly uncertain: ${JSON.stringify(r.value)}`);
  });
}

// Things the rules can't safely resolve: must fail or flag uncertain (→ local AI), never silently save junk.
const unsure = [
  "30 Moy 2026 - 10:00 to 11:30 - Confirming question",
  "30 Nov 2026 - ten to half eleven - Confirming question",
  "last friday 9am for 45 mins standup and sprint planning", // "last friday" isn't a rule date
  "this morning 9 to 10.30 reviewd PR for payment retries #431",
];

test("suspect parts are not passed to the AI as facts", () => {
  const r = P("this morning 9 to 10.30 reviewd PR");
  assert.equal(r.ok && r.uncertain, true);
  assert.equal(r.partial.start, undefined);
  const f = P("last friday 9am for 45 mins standup");
  assert.equal(f.partial.date, undefined);
  assert.equal(f.partial.start, "09:00");
});
for (const input of unsure) {
  test(`unsure: ${input}`, () => {
    const r = P(input);
    assert.ok(!r.ok || r.uncertain, `should not be confidently parsed: ${JSON.stringify(r.ok && r.value)}`);
  });
}

test("rejects end before start", () => {
  const r = P("30 Nov 2026 - 15:00 to 14:00 - Backwards");
  assert.ok(!r.ok && /after start/.test(r.error));
});

test("validateEntry", () => {
  assert.ok(validateEntry({ date: "2026-11-30", start: "10:00", end: "11:00", title: "x" }).ok);
  assert.ok(!validateEntry({ date: "2026-02-30", start: "10:00", end: "11:00", title: "x" }).ok);
  assert.ok(!validateEntry({ date: "2026-11-30", start: "11:00", end: "10:00", title: "x" }).ok);
  assert.ok(!validateEntry({ date: "2026-11-30", start: "10:00", end: "11:00", title: "" }).ok);
});

// SNIF-xxx is always the ticket, wherever it is and however it's typed.
const snif: [string, Exp][] = [
  ["30 Nov 2026 - 10:00 to 11:30 - Fix login - SNIF-123", { start: "10:00", end: "11:30", title: "Fix login", ticket: "SNIF-123" }],
  ["SNIF-123 30 Nov 2026 10:00 to 11:30 Fix login", { start: "10:00", end: "11:30", title: "Fix login", ticket: "SNIF-123" }],
  ["30 Nov 2026 - 10:00 to 11:30 - Fix SNIF-45 login bug (sandbox)", { title: "Fix login bug", details: "sandbox", ticket: "SNIF-45" }],
  ["30 Nov 2026 - 10:00 to 11:30 - Fix login snif 7", { title: "Fix login", ticket: "SNIF-7" }],
  ["30 Nov 2026 - 10:00 to 11:30 - [snif1130] Fix login", { start: "10:00", end: "11:30", title: "Fix login", ticket: "SNIF-1130" }],
  ["30 Nov 2026 - 10:00 to 11:30 - Fix login - SNIF-1 - CRD-9", { title: "Fix login - CRD-9", ticket: "SNIF-1" }],
  ["30 Nov 2026 - 10:00 to 11:30 - Fix login - https://team.atlassian.net/browse/SNIF-88",
    { title: "Fix login", ticket: "https://team.atlassian.net/browse/SNIF-88" }],
];
for (const [input, exp] of snif) {
  test(`snif: ${input}`, () => {
    const r = P(input);
    assert.ok(r.ok, r.ok ? "" : r.error);
    for (const [k, v] of Object.entries(exp)) assert.deepEqual((r.value as Record<string, unknown>)[k], v, k);
  });
}

test("extractPinnedTicket leaves times and other links alone", () => {
  assert.deepEqual(extractPinnedTicket("snif 10:00 to 11:00 fix"), { text: "snif 10:00 to 11:00 fix", ticket: null });
  assert.deepEqual(extractPinnedTicket("see https://github.com/x/SNIF-2 fix"), { text: "see https://github.com/x/SNIF-2 fix", ticket: null });
  assert.deepEqual(extractPinnedTicket("sniff 12"), { text: "sniff 12", ticket: null });
  assert.deepEqual(extractPinnedTicket("10-11 work (SNIF-3)"), { text: "10-11 work", ticket: "SNIF-3" });
});
