import { NextResponse } from "next/server";
import { db, type Todo } from "@/lib/db";
import { parseDate } from "@/lib/parse";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number | null> {
  const id = Number((await ctx.params).id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Body may contain any of: { title, due (date string or null), done (boolean) }
export async function PATCH(req: Request, ctx: Ctx) {
  const id = await idFrom(ctx);
  if (!id) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const body = await req.json().catch(() => ({}));

  const sets: string[] = [];
  const vals: unknown[] = [];
  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return NextResponse.json({ error: "Title is required" }, { status: 400 });
    vals.push(title);
    sets.push(`title = $${vals.length}`);
  }
  if ("due" in body) {
    let due: string | null = null;
    if (body.due != null && body.due !== "") {
      due = typeof body.due === "string" ? parseDate(body.due) : null;
      if (!due) return NextResponse.json({ error: "Invalid due date" }, { status: 400 });
    }
    vals.push(due);
    sets.push(`due_date = $${vals.length}`);
  }
  if ("done" in body) {
    vals.push(Boolean(body.done));
    sets.push(`done = $${vals.length}`, `done_at = CASE WHEN $${vals.length} THEN now() ELSE NULL END`);
  }
  if (!sets.length) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });

  vals.push(id);
  const pool = await db();
  const { rows } = await pool.query<Todo>(
    `UPDATE todos SET ${sets.join(", ")} WHERE id = $${vals.length}
     RETURNING id, title, due_date AS due, done, done_at AS "doneAt"`,
    vals,
  );
  if (!rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(rows[0]);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const id = await idFrom(ctx);
  if (!id) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const pool = await db();
  const res = await pool.query(`DELETE FROM todos WHERE id = $1`, [id]);
  if (!res.rowCount) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return new NextResponse(null, { status: 204 });
}
