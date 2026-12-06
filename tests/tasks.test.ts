import { test } from "node:test";
import assert from "node:assert/strict";
import { doneDays, groupByStatus, myTasksJql, sortTasks, statusCategory, type MyTask } from "../lib/tasks.ts";

test("myTasksJql: your open tasks plus recently finished ones", () => {
  assert.equal(
    myTasksJql({}, null),
    "assignee = currentUser() AND (statusCategory != Done OR resolved >= -14d OR updated >= -14d) ORDER BY updated DESC",
  );
  assert.equal(
    myTasksJql({ JIRA_TASKS_DONE_DAYS: "0" }, new Set(["SNIF"])),
    `assignee = currentUser() AND statusCategory != Done AND project in ("SNIF") ORDER BY updated DESC`,
  );
  assert.equal(myTasksJql({ JIRA_TASKS_JQL: " assignee = currentUser() " }, new Set(["SNIF"])), "assignee = currentUser()");
});

test("doneDays", () => {
  assert.equal(doneDays({}), 14);
  assert.equal(doneDays({ JIRA_TASKS_DONE_DAYS: "7" }), 7);
  assert.equal(doneDays({ JIRA_TASKS_DONE_DAYS: "-1" }), 14);
});

test("statusCategory", () => {
  assert.equal(statusCategory("new"), "todo");
  assert.equal(statusCategory("indeterminate"), "progress");
  assert.equal(statusCategory("done"), "done");
  assert.equal(statusCategory(undefined), "todo");
});

const t = (key: string, status: string, category: MyTask["category"], updated: string): MyTask =>
  ({ key, summary: key, status, category, priority: null, type: null, updated });

test("sortTasks and groupByStatus: in progress, then to do, then done; newest first", () => {
  const sorted = sortTasks([
    t("A-1", "Done", "done", "2026-12-04T10:00:00Z"),
    t("A-2", "To Do", "todo", "2026-12-01T10:00:00Z"),
    t("A-3", "Development", "progress", "2026-12-02T10:00:00Z"),
    t("A-4", "Code Review", "progress", "2026-12-03T10:00:00Z"),
    t("A-5", "Development", "progress", "2026-12-04T09:00:00Z"),
  ]);
  assert.deepEqual(sorted.map((x) => x.key), ["A-5", "A-4", "A-3", "A-2", "A-1"]);
  assert.deepEqual(
    groupByStatus(sorted).map((g) => [g.status, g.tasks.map((x) => x.key)]),
    [["Development", ["A-5", "A-3"]], ["Code Review", ["A-4"]], ["To Do", ["A-2"]], ["Done", ["A-1"]]],
  );
});
