import { NextResponse } from "next/server";
import { jiraConfig, myTasks } from "@/lib/jira";

export const dynamic = "force-dynamic";

// GET: Jira tasks assigned to you, with their current status. ?refresh=1 skips the 30-second cache.
export async function GET(req: Request) {
  if (!jiraConfig()) return NextResponse.json({ configured: false, tasks: [] });
  const force = new URL(req.url).searchParams.has("refresh");
  try {
    return NextResponse.json({ configured: true, base: jiraConfig()!.base, ...(await myTasks(force)) });
  } catch (e) {
    return NextResponse.json({ configured: true, error: e instanceof Error ? e.message : String(e), tasks: [] }, { status: 502 });
  }
}
