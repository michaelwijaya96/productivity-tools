import { NextResponse } from "next/server";
import { db, SELECT_ENTRY, type Entry } from "@/lib/db";
import { syncEntry, withJiraStatus } from "@/lib/jira";
import { resolveEntry } from "@/lib/resolve";

export const dynamic = "force-dynamic";

export async function GET() {
  const pool = await db();
  const { rows } = await pool.query<Entry>(`${SELECT_ENTRY} ORDER BY entry_date, start_time, id`);
  return NextResponse.json(rows.map(withJiraStatus));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const r = await resolveEntry(body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });

  const v = r.value;
  const pool = await db();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO entries (entry_date, start_time, end_time, title, details, ticket, raw_prompt)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [v.date, v.start, v.end, v.title, v.details, v.ticket, r.prompt],
  );
  await syncEntry(rows[0].id, typeof body.tz === "string" ? body.tz : undefined);
  const created = await pool.query<Entry>(`${SELECT_ENTRY} WHERE id = $1`, [rows[0].id]);
  return NextResponse.json(withJiraStatus(created.rows[0]), { status: 201 });
}
