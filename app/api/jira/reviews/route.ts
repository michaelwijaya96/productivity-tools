import { NextResponse } from "next/server";
import { checkReviews, jiraConfig, lastReviewCheck, listReviews } from "@/lib/jira";
import { pollMinutes, reviewTargets } from "@/lib/review";

export const dynamic = "force-dynamic";

// GET: the Review tab: waiting reviews, recent decisions, and the last background check.
export async function GET() {
  const cfg = jiraConfig();
  if (!cfg) return NextResponse.json({ configured: false, items: [] });
  return NextResponse.json({
    configured: true,
    base: cfg.base,
    everyMinutes: pollMinutes(process.env),
    targets: reviewTargets(process.env),
    last: lastReviewCheck(),
    items: await listReviews(),
  });
}

// POST: check Jira now. Returns { found, added: ["CRD-123", …], error? }.
export async function POST() {
  if (!jiraConfig()) return NextResponse.json({ error: "Jira is not configured" }, { status: 400 });
  const r = await checkReviews();
  return NextResponse.json(r, { status: r.error ? 502 : 200 });
}
