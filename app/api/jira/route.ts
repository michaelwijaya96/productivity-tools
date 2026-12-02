import { NextResponse } from "next/server";
import { jiraConfig, jiraWhoAmI, pendingIds, syncEntry } from "@/lib/jira";

export const dynamic = "force-dynamic";

// GET: is Jira configured, are the credentials valid, how many entries are waiting to sync.
export async function GET() {
  const cfg = jiraConfig();
  if (!cfg) return NextResponse.json({ configured: false });
  const [me, pending] = await Promise.all([jiraWhoAmI(), pendingIds()]);
  return NextResponse.json({
    configured: true,
    base: cfg.base,
    ...(me.ok ? { user: me.user } : { error: me.error }),
    pending: pending.length,
  });
}

// POST { id? , tz? }: sync one entry, or every pending one.
export async function POST(req: Request) {
  if (!jiraConfig()) return NextResponse.json({ error: "Jira is not configured" }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  const tz = typeof body.tz === "string" ? body.tz : undefined;
  const ids = Number.isInteger(body.id) ? [body.id as number] : await pendingIds();
  let synced = 0;
  const errors: { id: number; error: string }[] = [];
  for (const id of ids) {
    const r = await syncEntry(id, tz);
    if (r.status === "error") errors.push({ id, error: r.error ?? "unknown" });
    else synced++;
  }
  return NextResponse.json({ synced, failed: errors.length, errors });
}
