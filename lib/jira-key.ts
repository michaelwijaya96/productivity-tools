// Shared (browser + server): which tickets are Jira issues.
// "CRD-123" → "CRD-123"; "https://x.atlassian.net/browse/CRD-123" → "CRD-123"; "#42" → null.
const KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

export function jiraKey(ticket: string | null | undefined): string | null {
  const t = (ticket ?? "").trim();
  if (!t) return null;
  if (KEY.test(t.toUpperCase())) return t.toUpperCase();
  if (/^https?:\/\//i.test(t)) {
    try {
      const u = new URL(t);
      const fromQuery = u.searchParams.get("selectedIssue");
      if (fromQuery && KEY.test(fromQuery.toUpperCase())) return fromQuery.toUpperCase();
      const m = u.pathname.match(/\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)/);
      if (m) return m[1].toUpperCase();
    } catch {}
  }
  return null;
}

export type JiraStatus = "none" | "synced" | "pending" | "error";

/** "2026-11-30" + "10:00" in zone → Jira's "2026-11-30T10:00:00.000+0700". */
export function jiraStarted(date: string, time: string, tz: string): string {
  const guess = new Date(`${date}T${time}:00Z`);
  let offset = "+0000";
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
      .formatToParts(guess).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
    const m = name.match(/GMT([+-])(\d{2}):?(\d{2})?/);
    if (m) offset = `${m[1]}${m[2]}${m[3] ?? "00"}`;
  } catch {}
  return `${date}T${time}:00.000${offset}`;
}
