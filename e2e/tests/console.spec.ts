import { expect, test } from "@playwright/test";

// Guards against runtime/hydration errors that don't break the UI visibly.
test("no console errors while using the app", async ({ page }) => {
  const errs: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(e.message));
  await page.goto("/");
  await page.getByTestId("tab-list").click();
  await page.getByTestId("tab-todo").click();
  await page.getByTestId("todo-input").fill("something by tomorrow");
  await page.getByTestId("todo-input").fill("");
  await page.getByTestId("tab-calendar").click();
  await page.getByTestId("next-month").click();
  await page.getByTestId("prev-month").click();
  await page.waitForTimeout(500);
  expect(errs).toEqual([]);
});
