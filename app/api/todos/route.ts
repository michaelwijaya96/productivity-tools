import { NextResponse } from "next/server";
import { db, SELECT_TODO, TODO_COLUMNS, type Todo } from "@/lib/db";
import { parseDate } from "@/lib/parse";

export const dynamic = "force-dynamic";

export async function GET() {
  const pool = await db();
  const { rows } = await pool.query<Todo>(
    `${SELECT_TODO} ORDER BY done, due_date NULLS LAST, created_at`,
  );
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return NextResponse.json({ error: "Title is required" }, { status: 400 });
  let due: string | null = null;
  if (body.due != null && body.due !== "") {
    due = typeof body.due === "string" ? parseDate(body.due) : null;
    if (!due) return NextResponse.json({ error: "Invalid due date" }, { status: 400 });
  }
  const pool = await db();
  const { rows } = await pool.query<Todo>(
    `INSERT INTO todos (title, due_date) VALUES ($1, $2)
     RETURNING ${TODO_COLUMNS}`,
    [title, due],
  );
  return NextResponse.json(rows[0], { status: 201 });
}
