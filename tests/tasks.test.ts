import { test } from "node:test";
import assert from "node:assert/strict";
import { doneDays, groupByStatus, keyFlowJql, myTasksJql, priorityRank, sortByPriority, sortTasks, statusCategory, type MyTask } from "../lib/tasks.ts";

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

test("keyFlowJql: every ticket with the label, any project or assignee", () => {
  assert.equal(keyFlowJql({}), `labels = "key_flow" ORDER BY priority DESC, created ASC`);
  assert.equal(keyFlowJql({ JIRA_KEYFLOW_LABEL: " critical-path " }), `labels = "critical-path" ORDER BY priority DESC, created ASC`);
});

test("sortByPriority: by status, then highest priority, then oldest created", () => {
  const t = (key: string, category: MyTask["category"], priority: string | null, created: string): MyTask =>
    ({ key, summary: "", status: category, category, priority, type: null, updated: null, created });
  const sorted = sortByPriority([
    t("A-1", "todo", "Medium", "2026-01-01"),
    t("A-2", "todo", "Highest", "2026-05-01"),
    t("A-3", "todo", "High", "2026-03-01"),
    t("A-4", "todo", "High", "2026-02-01"),
    t("A-5", "done", "Highest", "2025-01-01"),
    t("A-6", "progress", "Low", "2026-06-01"),
    t("A-7", "todo", null, "2020-01-01"),
    t("A-8", "todo", "Weird", "2020-01-01"),
  ]);
  assert.deepEqual(sorted.map((x) => x.key), ["A-6", "A-2", "A-4", "A-3", "A-1", "A-8", "A-7", "A-5"]);
  assert.ok(priorityRank("Highest") < priorityRank("High") && priorityRank("Low") < priorityRank(null));
});
