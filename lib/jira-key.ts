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

/** Jira's "2026-11-30T10:00:00.000+0700" → the date and time it was in `tz` ("2026-11-30", "10:00"). */
export function fromJiraStarted(started: string, tz: string): { date: string; time: string } | null {
  const d = new Date(started.trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (Number.isNaN(d.getTime())) return null;
  const fmt = (zone: string) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(d).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  };
  try { return fmt(tz); } catch { return fmt("UTC"); }
}

