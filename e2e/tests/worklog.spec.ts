import { expect, test, type APIRequestContext } from "@playwright/test";

// Unique marker so the test only touches (and cleans up) its own entries.
const TAG = `e2e${Date.now().toString(36)}`;

async function cleanup(request: APIRequestContext) {
  const res = await request.get("/api/entries");
  const entries: { id: number; title: string; ticket: string | null }[] = await res.json();
  for (const e of entries) {
    if (e.title.includes(TAG) || e.ticket?.includes(TAG)) await request.delete(`/api/entries/${e.id}`);
  }
}

test.afterAll(async ({ request }) => cleanup(request));

test("log work with a prompt and review it on the calendar", async ({ page }) => {
  const type = async (text: string) => {
    const input = page.getByTestId("prompt-input");
    await input.fill("");
    await input.pressSequentially(text, { delay: 18 });
  };
  page.on("dialog", (d) => d.accept());

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Work Log" })).toBeVisible();
  await page.waitForTimeout(800);

  // 1. The example prompt from the ToDo: live preview, then add.
  await type(
    `30 Nov 2026 - 10:00 to 11:30 - Confirming Vini Raphael Question ${TAG} (User Requirement to check issues related to credits source become null) - CRD-${TAG}`,
  );
  const preview = page.getByTestId("preview");
  await expect(preview).toContainText("30 Nov 2026");
  await expect(preview).toContainText("10:00–11:30");
  await expect(preview).toContainText("1h 30m");
  await expect(preview).toContainText("credits source become null");
  await page.waitForTimeout(700);
  await page.getByTestId("prompt-submit").click();
  await expect(page.getByTestId("flash")).toHaveText("Entry added");

  await expect(page.getByTestId("month-label")).toHaveText("November 2026");
  const nov30 = page.getByTestId("day-2026-11-30");
  await expect(nov30).toContainText(`Confirming Vini Raphael Question ${TAG}`);
  const agenda = page.getByTestId("agenda");
  await expect(agenda).toContainText("Monday 30 November 2026");
  await expect(agenda.getByTestId("entry").filter({ hasText: TAG })).toContainText(`CRD-${TAG}`);
  await page.waitForTimeout(700);

  // 2. Other formats: hyphenated am/pm range, a URL ticket, a second day.
  await type(`30 Nov 2026 - 2pm-3:15pm - Code review ${TAG} (payments refactor) - https://tracker.example.com/browse/PAY-${TAG}`);
  await page.getByTestId("prompt-submit").press("Enter");
  await expect(agenda.getByTestId("entry").filter({ hasText: TAG })).toHaveCount(2);
  await expect(agenda.getByTestId("entry").filter({ hasText: "Code review" })).toContainText("1h 15m");

  await type(`1 Dec 2026 - 09:00 to 09:30 - Daily standup ${TAG}`);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("month-label")).toHaveText("December 2026");
  await expect(page.getByTestId("day-2026-12-01")).toContainText(`Daily standup ${TAG}`);
  await page.waitForTimeout(600);

  // 3. Invalid prompts are explained and cannot be submitted.
  await type("30 Nov 2026 - 15:00 to 14:00 - Backwards meeting");
  await expect(page.getByTestId("preview-error")).toContainText("must be after start time");
  await expect(page.getByTestId("prompt-submit")).toBeDisabled();
  await page.waitForTimeout(900);
  await page.getByTestId("prompt-input").fill("");

  // 4. Navigate back to November and edit the code review entry.
  await page.getByTestId("prev-month").click();
  await expect(page.getByTestId("month-label")).toHaveText("November 2026");
  await nov30.click();
  const review = agenda.getByTestId("entry").filter({ hasText: `Code review ${TAG}` });
  await review.getByRole("button", { name: /^Edit/ }).click();
  await expect(page.getByTestId("prompt-input")).toHaveValue(/14:00 to 15:15/);
  await type(`30 Nov 2026 - 14:00 to 16:00 - Code review ${TAG} (payments refactor, round 2) - PAY-${TAG}`);
  await page.getByTestId("prompt-submit").click();
  await expect(page.getByTestId("flash")).toHaveText("Entry updated");
  await expect(review).toContainText("14:00–16:00");
  await expect(review).toContainText("round 2");
  await page.waitForTimeout(700);

  // 5. All-entries list with search.
  await page.getByTestId("tab-list").click();
  await page.getByTestId("search").pressSequentially(TAG, { delay: 25 });
  await expect(page.getByTestId("list-summary")).toHaveText("3 entries · 4h");
  await page.waitForTimeout(900);
  await page.getByTestId("search").fill(`standup ${TAG}`);
  await expect(page.getByTestId("entry")).toHaveCount(1);
  await page.waitForTimeout(700);

  // 6. Delete the standup and confirm it disappears.
  await page.getByTestId("entry").getByRole("button", { name: /^Delete/ }).click();
  await expect(page.getByTestId("flash")).toHaveText("Entry deleted");
  await expect(page.getByTestId("entry")).toHaveCount(0);
  await page.getByTestId("search").fill(TAG);
  await expect(page.getByTestId("list-summary")).toHaveText("2 entries · 3h 30m");
  await page.waitForTimeout(700);

  // 7. Data survives a reload (persisted in Postgres).
  await page.reload();
  await page.getByTestId("tab-list").click();
  await page.getByTestId("search").fill(TAG);
  // Clicking a date heading in the list jumps to that day on the calendar.
  await page.getByRole("button", { name: "Monday 30 November 2026" }).click();
  await expect(page.getByTestId("month-label")).toHaveText("November 2026");
  await expect(agenda.getByTestId("entry").filter({ hasText: TAG })).toHaveCount(2);
  await page.waitForTimeout(1200);
});
