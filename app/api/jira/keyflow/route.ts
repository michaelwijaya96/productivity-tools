import { NextResponse } from "next/server";
import { jiraConfig, keyFlowTasks } from "@/lib/jira";

export const dynamic = "force-dynamic";

// GET: every Jira ticket with the Key flow label (JIRA_KEYFLOW_LABEL, default key_flow). ?refresh=1 skips the 30-second cache.
export async function GET(req: Request) {
  if (!jiraConfig()) return NextResponse.json({ configured: false, tasks: [] });
  const force = new URL(req.url).searchParams.has("refresh");
  try {
    return NextResponse.json({ configured: true, base: jiraConfig()!.base, ...(await keyFlowTasks(force)) });
  } catch (e) {
    return NextResponse.json({ configured: true, error: e instanceof Error ? e.message : String(e), tasks: [] }, { status: 502 });
  }
}
