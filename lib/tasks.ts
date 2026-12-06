// Pure helpers for the My tasks tab (no I/O, so they can be unit-tested).
//
// Config (env):
//   JIRA_TASKS_DONE_DAYS   also show tasks finished in the last N days. Default 14. 0 = open tasks only.
//   JIRA_TASKS_JQL         optional: replaces the whole query (JIRA_PROJECTS / JIRA_TASKS_DONE_DAYS are then ignored)

export type TaskCategory = "todo" | "progress" | "done";

export type MyTask = {
  key: string;
  summary: string;
  status: string;
  category: TaskCategory;
  priority: string | null;
  type: string | null;
  updated: string | null;
};

const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export function doneDays(env: Record<string, string | undefined>): number {
  const raw = env.JIRA_TASKS_DONE_DAYS?.trim();
  if (!raw) return 14;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 14;
}

/** JQL for everything assigned to you: open tasks, plus ones finished recently. */
export function myTasksJql(env: Record<string, string | undefined>, projects: Iterable<string> | null): string {
  const custom = env.JIRA_TASKS_JQL?.trim();
  if (custom) return custom;
  const days = doneDays(env);
  const parts = [
    "assignee = currentUser()",
    days ? `(statusCategory != Done OR resolved >= -${days}d OR updated >= -${days}d)` : "statusCategory != Done",
  ];
  const keys = projects ? [...projects] : [];
  if (keys.length) parts.push(`project in (${keys.map(quote).join(", ")})`);
  return `${parts.join(" AND ")} ORDER BY updated DESC`;
}

/** Jira's status category key ("new", "indeterminate", "done") as a column. */
export function statusCategory(key: string | undefined): TaskCategory {
  if (key === "done") return "done";
  if (key === "indeterminate") return "progress";
  return "todo";
}

const CATEGORY_ORDER: Record<TaskCategory, number> = { progress: 0, todo: 1, done: 2 };

/** In progress first, then to do, then done; within each, most recently updated first. */
export function sortTasks(tasks: MyTask[]): MyTask[] {
  return [...tasks].sort((a, b) =>
    CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category] || (b.updated ?? "").localeCompare(a.updated ?? ""));
}

/** Tasks grouped by status name, groups in the order their first task appears (so sortTasks first). */
export function groupByStatus(tasks: MyTask[]): { status: string; category: TaskCategory; tasks: MyTask[] }[] {
  const groups = new Map<string, { status: string; category: TaskCategory; tasks: MyTask[] }>();
  for (const t of tasks) {
    const g = groups.get(t.status) ?? { status: t.status, category: t.category, tasks: [] };
    g.tasks.push(t);
    groups.set(t.status, g);
  }
  return [...groups.values()];
}
