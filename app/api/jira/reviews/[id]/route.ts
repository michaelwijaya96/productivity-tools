import { NextResponse } from "next/server";
import { decideReview, skipReview, unskipReview } from "@/lib/jira";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

// POST { decision }:
//   "approve"           move the ticket to the approve status in Jira
//   "reject", reason    comment the reason in Jira, move the ticket back
//   "skip"              "Not mine": remove it from your list only, nothing changes in Jira
//   "unskip"            undo "Not mine"
export async function POST(req: Request, ctx: Ctx) {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  let r;
  if (body.decision === "approve") r = await decideReview(id, { decision: "approve" });
  else if (body.decision === "reject") r = await decideReview(id, { decision: "reject", reason: typeof body.reason === "string" ? body.reason : "" });
  else if (body.decision === "skip") r = await skipReview(id);
  else if (body.decision === "unskip") r = await unskipReview(id);
  else return NextResponse.json({ error: 'decision must be "approve", "reject", "skip" or "unskip"' }, { status: 400 });
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
}
