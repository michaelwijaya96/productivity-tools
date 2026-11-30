// Server-only: turn an entries API body into a validated entry.
// Body: { prompt, today?, value? } — `value` is the structured preview the user confirmed (e.g. from the AI);
// without it the prompt is interpreted here (rules, then local AI).
import { interpret, todayFrom } from "./interpret";
import { validateEntry, type ParsedEntry } from "./parse";

export async function resolveEntry(
  body: Record<string, unknown>,
): Promise<{ ok: true; value: ParsedEntry; prompt: string } | { ok: false; error: string }> {
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (body.value !== undefined) {
    const v = validateEntry(body.value);
    return v.ok ? { ok: true, value: v.value, prompt } : v;
  }
  if (!prompt) return { ok: false, error: "Prompt is required" };
  const r = await interpret(prompt, todayFrom(body));
  return r.ok ? { ok: true, value: r.value, prompt } : { ok: false, error: r.error };
}
