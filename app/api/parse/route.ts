import { NextResponse } from "next/server";
import { aiStatus } from "@/lib/ai";
import { interpret, todayFrom } from "@/lib/interpret";

export const dynamic = "force-dynamic";

// Preview endpoint: how would this prompt be saved?
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  return NextResponse.json(await interpret(prompt, todayFrom(body)));
}

export async function GET() {
  return NextResponse.json(await aiStatus());
}
