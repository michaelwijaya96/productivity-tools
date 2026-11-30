import { expect, test, type APIRequestContext } from "@playwright/test";

const TAG = `e2e${Date.now().toString(36)}`;

async function cleanup(request: APIRequestContext) {
  const todos: { id: number; title: string }[] = await (await request.get("/api/todos")).json();
  for (const t of todos) if (t.title.includes(TAG)) await request.delete(`/api/todos/${t.id}`);
  const entries: { id: number; title: string }[] = await (await request.get("/api/entries")).json();
  for (const e of entries) if (e.title.includes(TAG)) await request.delete(`/api/entries/${e.id}`);
}

test.afterAll(async ({ request }) => cleanup(request));

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("to-do list: add, due dates, complete, edit, log time", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  const now = new Date();
  const today = ymd(now);
  const tomorrow = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));

  await page.goto("/");
  await page.getByTestId("tab-todo").click();
  await expect(page.getByTestId("todo-view")).toBeVisible();
  await page.waitForTimeout(600);

  const input = page.getByTestId("todo-input");
  const items = page.getByTestId("todo").filter({ hasText: TAG });

  // 1. Natural-language due date is detected and previewed.
  await input.pressSequentially(`Reply to Vini about credits ${TAG} by tomorrow`, { delay: 20 });
  await expect(page.getByTestId("todo-hint")).toContainText("due");
  await expect(page.getByTestId("todo-due")).toHaveValue(tomorrow);
  await page.waitForTimeout(600);
  await input.press("Enter");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText(`Reply to Vini about credits ${TAG}`);
  await expect(items.first()).toContainText("Due tomorrow");

  // 2. More items: one due today, one without a date.
  await input.pressSequentially(`Deploy hotfix ${TAG} - due today`, { delay: 20 });
  await input.press("Enter");
  await input.pressSequentially(`Write release notes ${TAG}`, { delay: 20 });
  await input.press("Enter");
  await expect(items).toHaveCount(3);
  await expect(items.filter({ hasText: "Deploy hotfix" })).toContainText("Due today");
  await expect(page.getByTestId("tab-todo")).toContainText(/To-do \(\d+\)/);
  await page.waitForTimeout(800);

  // 3. Complete one: moves out of "Open" into "Done".
  await items.filter({ hasText: "Deploy hotfix" }).getByRole("checkbox").click();
  await expect(items).toHaveCount(2);
  await page.getByTestId("todo-filter-done").click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("Deploy hotfix");
  await page.waitForTimeout(800);
  await page.getByTestId("todo-filter-open").click();

  // 4. Edit a title inline.
  const notes = items.filter({ hasText: "Write release notes" });
  await notes.getByRole("button", { name: /^Edit/ }).click();
  const edit = page.getByRole("textbox", { name: "Edit to-do" });
  await edit.fill(`Write release notes v1.2 ${TAG}`);
  await page.waitForTimeout(400);
  await edit.press("Enter");
  await expect(items.filter({ hasText: "v1.2" })).toHaveCount(1);
  await page.waitForTimeout(600);

  // 5. Due items show on the calendar.
  await page.getByTestId("tab-calendar").click();
  await expect(page.getByTestId(`day-${tomorrow}`)).toContainText("due");
  await page.getByTestId(`day-${tomorrow}`).click();
  await expect(page.getByTestId("agenda-todos")).toContainText(`Reply to Vini about credits ${TAG}`);
  await page.waitForTimeout(900);

  // 6. "Log time" turns the to-do into a work-log prompt; fill in the time and save.
  await page.getByTestId("agenda-todos").getByRole("button", { name: "Log time" }).click();
  const prompt = page.getByTestId("prompt-input");
  await expect(prompt).toHaveValue(new RegExp(`Reply to Vini about credits ${TAG}$`));
  await expect(prompt).toBeFocused();
  await page.keyboard.type("09:00 to 09:45", { delay: 30 });
  await expect(page.getByTestId("preview")).toContainText("45m");
  await page.waitForTimeout(600);
  await prompt.press("Enter");
  await expect(page.getByTestId("flash")).toHaveText("Entry added");
  await expect(page.getByTestId(`day-${today}`)).toContainText(`Reply to Vini`);
  await page.waitForTimeout(1200);
});
