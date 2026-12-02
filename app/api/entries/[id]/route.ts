import { NextResponse } from "next/server";
import { db, SELECT_ENTRY, type Entry } from "@/lib/db";
import { syncEntry, unsyncEntry, withJiraStatus } from "@/lib/jira";
import { resolveEntry } from "@/lib/resolve";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number | null> {
  const id = Number((await ctx.params).id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function PUT(req: Request, ctx: Ctx) {
  const id = await idFrom(ctx);
  if (!id) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const body = await req.json().catch(() => ({}));
  const r = await resolveEntry(body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });

  const v = r.value;
  const pool = await db();
  const res = await pool.query(
    `UPDATE entries SET entry_date = $1, start_time = $2, end_time = $3, title = $4, details = $5,
            ticket = $6, raw_prompt = $7, updated_at = clock_timestamp()
     WHERE id = $8`,
    [v.date, v.start, v.end, v.title, v.details, v.ticket, r.prompt, id],
  );
  if (!res.rowCount) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await syncEntry(id, typeof body.tz === "string" ? body.tz : undefined);
  const updated = await pool.query<Entry>(`${SELECT_ENTRY} WHERE id = $1`, [id]);
  return NextResponse.json(withJiraStatus(updated.rows[0]));
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const id = await idFrom(ctx);
  if (!id) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const warning = await unsyncEntry(id);
  const pool = await db();
  const res = await pool.query(`DELETE FROM entries WHERE id = $1`, [id]);
  if (!res.rowCount) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return warning ? NextResponse.json({ warning }) : new NextResponse(null, { status: 204 });
}
