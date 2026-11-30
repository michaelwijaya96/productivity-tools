import { parseDate } from "./parse";

const CUT = /\s*[-–—|,]?\s*\b(?:by|due|on|before)\b:?\s+|\s+[-–—|]\s+/gi;

/**
 * Split a quick-add to-do into title + optional due date.
 *   "Reply to Vini about credits by tomorrow"  -> due tomorrow
 *   "Work on docs by Fri 4 Dec"                -> title "Work on docs"
 *   "Deploy hotfix - due 2 Dec"                -> due 2 Dec
 *   "Write release notes - 2026-12-05"         -> due 5 Dec
 */
export function parseTodo(input: string, now: Date = new Date()): { title: string; due: string | null } {
  const text = input.trim().replace(/\s+/g, " ");
  const cuts = [...text.matchAll(CUT)];
  // Try the right-most split first so keywords inside the title ("work on docs") are kept.
  for (let i = cuts.length - 1; i >= 0; i--) {
    const c = cuts[i];
    const title = text.slice(0, c.index).replace(/[\s\-–—|,]+$/, "").trim();
    const due = parseDate(text.slice(c.index! + c[0].length), now);
    if (title && due) return { title, due };
  }
  return { title: text, due: null };
}
