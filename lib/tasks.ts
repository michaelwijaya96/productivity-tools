// Pure helpers for the My tasks tab (no I/O, so they can be unit-tested).
//
// Config (env):
//   JIRA_TASKS_DONE_DAYS   also show tasks finished in the last N days. Default 14. 0 = open tasks only.
//   JIRA_TASKS_JQL         optional: replaces the whole query (JIRA_PROJECTS / JIRA_TASKS_DONE_DAYS are then ignored)
//   JIRA_KEYFLOW_LABEL     the label the Key flow tab lists (every ticket with it, whoever it's assigned to). Default key_flow.

export type TaskCategory = "todo" | "progress" | "done";

export type MyTask = {
  key: string;
  summary: string;
  status: string;
  category: TaskCategory;
  priority: string | null;
  type: string | null;
  updated: string | null;
  assignee?: string | null;
  created?: string | null;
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

export function keyFlowLabel(env: Record<string, string | undefined>): string {
  return env.JIRA_KEYFLOW_LABEL?.trim() || "key_flow";
}

/** JQL for every ticket carrying the Key flow label, in any project, assigned to anyone. */
export function keyFlowJql(env: Record<string, string | undefined>): string {
  return `labels = ${quote(keyFlowLabel(env))} ORDER BY priority DESC, created ASC`;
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

// Jira's default priorities, plus common custom names. Anything else ranks after these; no priority comes last.
const PRIORITY_RANK: Record<string, number> = {
  blocker: 0, highest: 0, critical: 0, urgent: 0,
  high: 1, major: 1,
  medium: 2, normal: 2,
  low: 3, minor: 3,
  lowest: 4, trivial: 4,
};
export const priorityRank = (p: string | null | undefined) => (p ? PRIORITY_RANK[p.trim().toLowerCase()] ?? 5 : 6);

/** Key flow: in progress, then to do, then done; within each, highest priority first, then oldest created first. */
export function sortByPriority(tasks: MyTask[]): MyTask[] {
  const time = (s: string | null | undefined) => (s ? Date.parse(s) || Infinity : Infinity);
  return [...tasks].sort((a, b) =>
    CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]
    || priorityRank(a.priority) - priorityRank(b.priority)
    || time(a.created) - time(b.created)
    || a.key.localeCompare(b.key, undefined, { numeric: true }));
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
