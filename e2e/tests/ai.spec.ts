import { expect, test, type APIRequestContext } from "@playwright/test";

const TAG = `e2e${Date.now().toString(36)}`;

async function cleanup(request: APIRequestContext) {
  const entries: { id: number; title: string }[] = await (await request.get("/api/entries")).json();
  for (const e of entries) if (e.title.includes(TAG)) await request.delete(`/api/entries/${e.id}`);
}
test.afterAll(async ({ request }) => cleanup(request));

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("sloppy prompts: rules fix typos, local AI handles the rest", async ({ page, request }) => {
  test.setTimeout(180_000);
  const status = await (await request.get("/api/parse")).json();
  test.skip(status.state !== "ready", `local AI not ready (${status.state})`);

  const now = new Date();
  const today = ymd(now);
  const yesterday = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const input = page.getByTestId("prompt-input");
  const preview = page.getByTestId("preview");
  const agendaEntry = () => page.getByTestId("agenda").getByTestId("entry").filter({ hasText: TAG });
  const type = async (text: string) => {
    await input.fill("");
    await input.pressSequentially(text, { delay: 22 });
  };

  await page.goto("/");
  await expect(page.getByTestId("ai-state")).toContainText("ready");
  await page.waitForTimeout(600);

  // 1. Typos the rules fix instantly: misspelled month, "ot", ";" in a time, no separators.
  await type(`30 Novmber 2026 10:00 ot 11;30 Confirming Vini question ${TAG} CRD-12`);
  await expect(preview).toContainText("30 Nov 2026");
  await expect(preview).toContainText("10:00–11:30");
  await expect(preview).toContainText(`Confirming Vini question ${TAG}`);
  await expect(preview).toContainText("CRD-12");
  await expect(page.getByTestId("preview-notes")).toContainText("Read “Novmber” as November");
  await expect(page.getByTestId("ai-badge")).toHaveCount(0);
  await page.waitForTimeout(1200);
  await input.press("Enter");
  await expect(page.getByTestId("flash")).toHaveText("Entry added");
  await expect(page.getByTestId("day-2026-11-30")).toContainText(`Confirming Vini question ${TAG}`);
  await page.waitForTimeout(800);

  // 2. Clock words, also handled by rules: "yday", "half 2" = 14:30.
  await type(`yday from half 2 till 4pm pairing w/ Ana ${TAG} on export bug`);
  await expect(preview).toContainText("14:30–16:00");
  await expect(preview).toContainText(`pairing w/ Ana ${TAG} on export bug`);
  await expect(page.getByTestId("ai-badge")).toHaveCount(0);
  await page.waitForTimeout(1200);
  await input.press("Enter");
  await expect(page.getByTestId("flash")).toHaveText("Entry added");
  await expect(page.getByTestId(`day-${yesterday}`)).toContainText(TAG);
  await page.waitForTimeout(800);

  // 3. "this morning" + typo'd words → rules unsure → local AI reads the time, every word of the title is kept.
  await type(`this morning 9 to 10.30 reviewd PR ${TAG} for payment retries #431`);
  await expect(page.getByTestId("ai-thinking")).toBeVisible();
  await expect(page.getByTestId("ai-badge")).toBeVisible({ timeout: 60_000 });
  await expect(preview).toContainText("09:00–10:30");
  await expect(preview).toContainText(`reviewd PR ${TAG} for payment retries`);
  await expect(preview).toContainText("#431");
  await page.waitForTimeout(1500);
  await page.getByTestId("prompt-submit").click();
  await expect(page.getByTestId("flash")).toHaveText("Entry added");
  await expect(page.getByTestId(`day-${today}`)).toContainText(TAG);
  await expect(agendaEntry().filter({ hasText: "reviewd PR" })).toContainText("09:00–10:30");
  await page.waitForTimeout(800);

  // 4. Relative weekday + duration → local AI.
  await type(`last friday 9am for 45 mins standup ${TAG} and sprint planning`);
  await expect(page.getByTestId("ai-badge")).toBeVisible({ timeout: 60_000 });
  await expect(preview).toContainText("09:00–09:45");
  await expect(preview).toContainText(`standup ${TAG} and sprint planning`);
  await page.waitForTimeout(1500);
  await input.press("Enter");
  await expect(page.getByTestId("flash")).toHaveText("Entry added");
  await page.waitForTimeout(800);

  // 5. Real mistakes are still reported, not guessed away.
  await type("30 Nov 2026 - 15:00 to 14:00 - Backwards meeting");
  await expect(page.getByTestId("preview-error")).toContainText("must be after start time");
  await expect(page.getByTestId("prompt-submit")).toBeDisabled();
  await page.waitForTimeout(1200);
  await input.fill("");

  // 6. Everything saved shows up in the list.
  await page.getByTestId("tab-list").click();
  await page.getByTestId("search").fill(TAG);
  await expect(page.getByTestId("list-summary")).toHaveText("4 entries · 5h 15m");
  await page.waitForTimeout(1500);
});
