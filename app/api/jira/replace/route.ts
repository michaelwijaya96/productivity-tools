import { NextResponse } from "next/server";
import { replaceWorklogs } from "@/lib/jira";

export const dynamic = "force-dynamic";

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const valid = (s: unknown): s is string => typeof s === "string" && YMD.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

// POST { from, to, tz? }: delete your Jira worklogs from `from` to `to` (inclusive) and re-log the entries here for those days.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { from, to } = body;
  if (!valid(from) || !valid(to)) return NextResponse.json({ error: "from and to must be dates (YYYY-MM-DD)" }, { status: 400 });
  if (from > to) return NextResponse.json({ error: "from must be on or before to" }, { status: 400 });
  if (Date.parse(to) - Date.parse(from) > 92 * 86_400_000) {
    return NextResponse.json({ error: "Pick a range of at most three months" }, { status: 400 });
  }
  const r = await replaceWorklogs(from, to, typeof body.tz === "string" ? body.tz : undefined);
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
}
