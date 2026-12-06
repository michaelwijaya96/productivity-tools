// Pure helpers for the "tickets waiting for my review" watcher (no I/O, so they can be unit-tested).
//
// Config (env):
//   JIRA_REVIEW_STATUS         status name(s) that mean "ready for review", comma-separated. Default "Code Review".
//   JIRA_REVIEW_JQL            optional: replaces the whole query (then JIRA_REVIEW_STATUS / JIRA_PROJECTS are ignored)
//   JIRA_REVIEW_POLL_MINUTES   how often to check. Default 5. 0 turns the watcher off.
//   JIRA_APPROVE_STATUS        where Approve moves a ticket. Default "Staging Preparation".
//   JIRA_REJECT_STATUS         where Reject moves a ticket (after commenting the reason). Default "Development".

const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** JQL for issues someone else has moved into review. */
export function reviewJql(env: Record<string, string | undefined>, projects: Iterable<string> | null): string {
  const custom = env.JIRA_REVIEW_JQL?.trim();
  if (custom) return custom;
  const statuses = (env.JIRA_REVIEW_STATUS ?? "Code Review").split(",").map((s) => s.trim()).filter(Boolean);
  const parts = [
    `status in (${(statuses.length ? statuses : ["Code Review"]).map(quote).join(", ")})`,
    // Your own tickets in review are waiting on someone else, not on you.
    `(assignee is EMPTY OR assignee != currentUser())`,
  ];
  const keys = projects ? [...projects] : [];
  if (keys.length) parts.push(`project in (${keys.map(quote).join(", ")})`);
  return `${parts.join(" AND ")} ORDER BY updated ASC`;
}

export function pollMinutes(env: Record<string, string | undefined>): number {
  const raw = env.JIRA_REVIEW_POLL_MINUTES?.trim();
  if (!raw) return 5;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 5;
}

export type ReviewIssue = { key: string; summary: string; assignee: string | null };

export type ReviewTargets = { approve: string; reject: string };

/** The statuses Approve and Reject move a ticket to. */
export function reviewTargets(env: Record<string, string | undefined>): ReviewTargets {
  return {
    approve: env.JIRA_APPROVE_STATUS?.trim() || "Staging Preparation",
    reject: env.JIRA_REJECT_STATUS?.trim() || "Development",
  };
}

export type Transition = { id: string; name: string; to?: { name?: string } };

const norm = (s: string | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The transition that takes an issue to `target`. Matches the destination status first
 * (what the board column is called), then the transition's own name (what the button says).
 */
export function findTransition(transitions: Transition[], target: string): Transition | null {
  const t = norm(target);
  return transitions.find((x) => norm(x.to?.name) === t) ?? transitions.find((x) => norm(x.name) === t) ?? null;
}

/** The Jira comment posted when a review is rejected. */
export function rejectComment(reason: string): string {
  return `Code review: changes requested.\n\n${reason.trim()}`;
}
