// Server-only: push work-log entries to Jira as worklogs (REST API v2, works on Cloud and Server/Data Center).
//
// Config (env):
//   JIRA_BASE_URL    e.g. https://your-team.atlassian.net
//   JIRA_EMAIL + JIRA_API_TOKEN   Jira Cloud (basic auth with an API token)
//   JIRA_PAT                      Jira Server / Data Center (personal access token, bearer auth)
//   JIRA_PROJECTS    optional, comma-separated project keys to sync (e.g. "CRD,OPS"); others are left alone
//   JIRA_TIMEZONE    optional IANA zone for entry times (e.g. "Asia/Jakarta"); defaults to the browser's zone
import { db } from "./db";
import { fromJiraStarted, jiraKey, jiraStarted, type JiraStatus } from "./jira-key";
import {
  findTransition, pollMinutes, rejectComment, reviewJql, reviewTargets, type ReviewIssue, type Transition,
} from "./review";
import { keyFlowJql, keyFlowLabel, myTasksJql, sortByPriority, sortTasks, statusCategory, type MyTask } from "./tasks";

type Config = { base: string; auth: string; projects: Set<string> | null; tz: string | null };

export function jiraConfig(): Config | null {
  const base = (process.env.JIRA_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!base) return null;
  const pat = process.env.JIRA_PAT?.trim();
  const email = process.env.JIRA_EMAIL?.trim();
  const token = process.env.JIRA_API_TOKEN?.trim();
  let auth: string;
  if (pat) auth = `Bearer ${pat}`;
  else if (email && token) auth = `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
  else return null;
  const projects = (process.env.JIRA_PROJECTS ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  return { base, auth, projects: projects.length ? new Set(projects) : null, tz: process.env.JIRA_TIMEZONE?.trim() || null };
}

/** The Jira issue this ticket should log to, honouring JIRA_PROJECTS. */
export function targetIssue(ticket: string | null, cfg: Config): string | null {
  const key = jiraKey(ticket);
  if (!key) return null;
  if (cfg.projects && !cfg.projects.has(key.split("-")[0])) return null;
  return key;
}

class JiraError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function call<T>(cfg: Config, method: string, path: string, body?: unknown): Promise<T | null> {
  const res = await fetch(`${cfg.base}/rest/api/2${path}`, {
    method,
    headers: { Authorization: cfg.auth, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      const parts = [...(j.errorMessages ?? []), ...Object.values(j.errors ?? {})];
      if (parts.length) msg += `: ${parts.join("; ")}`;
    } catch {}
    throw new JiraError(res.status, msg);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : null;
}

type Row = {
  id: number; date: string; start: string; end: string; title: string; details: string | null; ticket: string | null;
  jira_issue: string | null; jira_worklog_id: string | null;
};

const ROW_SQL = `SELECT id, entry_date AS date, to_char(start_time, 'HH24:MI') AS start, to_char(end_time, 'HH24:MI') AS "end",
  title, details, ticket, jira_issue, jira_worklog_id FROM entries WHERE id = $1`;

const minutes = (s: string, e: string) => {
  const [sh, sm] = s.split(":").map(Number), [eh, em] = e.split(":").map(Number);
  return eh * 60 + em - (sh * 60 + sm);
};

async function removeWorklog(cfg: Config, issue: string, worklogId: string) {
  try {
    await call(cfg, "DELETE", `/issue/${encodeURIComponent(issue)}/worklog/${encodeURIComponent(worklogId)}`);
  } catch (e) {
    if (!(e instanceof JiraError && e.status === 404)) throw e; // already gone is fine
  }
}

/** Make Jira match entry `id`: create, update, move or remove its worklog. Never throws; errors are stored on the entry. */
export async function syncEntry(id: number, browserTz?: string): Promise<{ status: JiraStatus; error?: string }> {
  const cfg = jiraConfig();
  if (!cfg) return { status: "none" };
  const pool = await db();
  const { rows } = await pool.query<Row>(ROW_SQL, [id]);
  const row = rows[0];
  if (!row) return { status: "none" };

  const target = targetIssue(row.ticket, cfg);
  try {
    let worklogId = row.jira_worklog_id;
    // Ticket changed (or removed): take the hours off the old issue first.
    if (worklogId && row.jira_issue && row.jira_issue !== target) {
      await removeWorklog(cfg, row.jira_issue, worklogId);
      worklogId = null;
    }
    if (target) {
      const body = {
        started: jiraStarted(row.date, row.start, cfg.tz ?? browserTz ?? "UTC"),
        timeSpentSeconds: minutes(row.start, row.end) * 60,
        comment: row.details ? `${row.title}\n\n${row.details}` : row.title,
      };
      const path = `/issue/${encodeURIComponent(target)}/worklog`;
      let saved: { id: string } | null = null;
      if (worklogId) {
        try {
          saved = await call<{ id: string }>(cfg, "PUT", `${path}/${encodeURIComponent(worklogId)}`, body);
        } catch (e) {
          if (!(e instanceof JiraError && e.status === 404)) throw e; // deleted in Jira → create a new one
        }
      }
      saved ??= await call<{ id: string }>(cfg, "POST", path, body);
      worklogId = saved?.id ?? worklogId;
    }
    await pool.query(
      `UPDATE entries SET jira_issue = $1, jira_worklog_id = $2, jira_error = NULL, jira_synced_at = clock_timestamp() WHERE id = $3`,
      [target ? target : null, target ? worklogId : null, id],
    );
    return { status: target ? "synced" : "none" };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await pool.query(`UPDATE entries SET jira_error = $1 WHERE id = $2`, [error, id]);
    return { status: "error", error };
  }
}

/** Call before deleting an entry locally. Returns an error message if the Jira worklog could not be removed. */
export async function unsyncEntry(id: number): Promise<string | null> {
  const cfg = jiraConfig();
  if (!cfg) return null;
  const pool = await db();
  const { rows } = await pool.query<Row>(ROW_SQL, [id]);
  const row = rows[0];
  if (!row?.jira_issue || !row.jira_worklog_id) return null;
  try {
    await removeWorklog(cfg, row.jira_issue, row.jira_worklog_id);
    return null;
  } catch (e) {
    return `Deleted here, but the worklog on ${row.jira_issue} could not be removed: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** Entries whose Jira state is out of date (never pushed, failed, or edited since). */
export async function pendingIds(): Promise<number[]> {
  const cfg = jiraConfig();
  if (!cfg) return [];
  const pool = await db();
  const { rows } = await pool.query<{ id: number; ticket: string | null; jira_issue: string | null }>(
    `SELECT id, ticket, jira_issue FROM entries
     WHERE jira_error IS NOT NULL OR jira_synced_at IS NULL OR jira_synced_at < updated_at
     ORDER BY entry_date, start_time, id`,
  );
  // Entries with no Jira ticket only matter if they still have an old worklog to clean up.
  return rows.filter((r) => targetIssue(r.ticket, cfg) || r.jira_issue).map((r) => r.id);
}

/** Adds `jiraStatus` to an entry for the UI. */
export function withJiraStatus<T extends { ticket: string | null; jiraIssue: string | null; jiraError: string | null; jiraFresh: boolean }>(
  e: T,
): T & { jiraStatus: JiraStatus } {
  const cfg = jiraConfig();
  const target = cfg ? targetIssue(e.ticket, cfg) : null;
  let jiraStatus: JiraStatus = "none";
  if (cfg && (target || e.jiraIssue)) {
    jiraStatus = e.jiraError ? "error" : !e.jiraFresh ? "pending" : target ? "synced" : "none";
  }
  return { ...e, jiraStatus };
}

export async function jiraWhoAmI(): Promise<{ ok: true; user: string } | { ok: false; error: string }> {
  const cfg = jiraConfig();
  if (!cfg) return { ok: false, error: "not configured" };
  try {
    const me = await call<{ displayName?: string; emailAddress?: string; name?: string }>(cfg, "GET", "/myself");
    return { ok: true, user: me?.displayName ?? me?.emailAddress ?? me?.name ?? "unknown" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------------------------
// Jira search, shared by the Review and My tasks tabs.

type Named = { name?: string } | null;
type SearchFields = {
  summary?: string;
  assignee?: { displayName?: string } | null;
  status?: { name?: string; statusCategory?: { key?: string } } | null;
  priority?: Named;
  issuetype?: Named;
  updated?: string;
  created?: string;
};
type SearchIssue = { key: string; fields?: SearchFields };
type SearchPage = { issues?: SearchIssue[]; nextPageToken?: string; isLast?: boolean; total?: number; startAt?: number };

const MAX_SEARCH_ISSUES = 500;

/** Every issue matching `jql`, with `fields`. `complete` is false if the result was cut off at MAX_SEARCH_ISSUES. */
async function searchIssues(cfg: Config, jql: string, fields: string): Promise<{ issues: SearchIssue[]; complete: boolean }> {
  const out: SearchIssue[] = [];
  const params = (extra: Record<string, string>) =>
    new URLSearchParams({ jql, fields, maxResults: "100", ...extra }).toString();
  let complete = true;
  try {
    // Jira Cloud: the token-paged endpoint (the old /search is being removed there).
    let token: string | undefined;
    do {
      const page = await call<SearchPage>(cfg, "GET", `/search/jql?${params(token ? { nextPageToken: token } : {})}`);
      out.push(...(page?.issues ?? []));
      token = page?.isLast ? undefined : page?.nextPageToken;
    } while (token && out.length < MAX_SEARCH_ISSUES);
    complete = !token;
  } catch (e) {
    // Jira Server / Data Center has no /search/jql: use the classic offset-paged /search.
    if (!(e instanceof JiraError && (e.status === 404 || e.status === 405))) throw e;
    out.length = 0;
    let total = Infinity;
    while (out.length < total && out.length < MAX_SEARCH_ISSUES) {
      const page = await call<SearchPage>(cfg, "GET", `/search?${params({ startAt: String(out.length) })}`);
      const issues = page?.issues ?? [];
      out.push(...issues);
      total = page?.total ?? out.length;
      if (!issues.length) break;
    }
    complete = out.length >= total;
  }
  return { issues: out, complete };
}

/** Issues waiting in review, for the review watcher. */
async function searchAll(cfg: Config, jql: string): Promise<{ issues: ReviewIssue[]; complete: boolean }> {
  const { issues, complete } = await searchIssues(cfg, jql, "summary,assignee");
  return {
    issues: issues.map((i) => ({ key: i.key, summary: i.fields?.summary ?? "", assignee: i.fields?.assignee?.displayName ?? null })),
    complete,
  };
}

// ---------------------------------------------------------------------------------------------
// My tasks: everything assigned to you, with its current Jira status (read live, nothing is stored).

export type MyTasks = { at: string; user: string | null; tasks: MyTask[]; complete: boolean; label?: string };

const tg = globalThis as unknown as { __tasks?: { at: number; data: MyTasks }; __keyflow?: { at: number; data: MyTasks } };

const toTask = (i: SearchIssue): MyTask => ({
  key: i.key,
  summary: i.fields?.summary ?? "",
  status: i.fields?.status?.name ?? "Unknown",
  category: statusCategory(i.fields?.status?.statusCategory?.key),
  priority: i.fields?.priority?.name ?? null,
  type: i.fields?.issuetype?.name ?? null,
  updated: i.fields?.updated ?? null,
  assignee: i.fields?.assignee?.displayName ?? null,
  created: i.fields?.created ?? null,
});

/** Every ticket with the Key flow label (JIRA_KEYFLOW_LABEL), whoever it's assigned to. Cached for 30 s. */
export async function keyFlowTasks(force = false): Promise<MyTasks> {
  const cfg = jiraConfig();
  if (!cfg) throw new Error("Jira is not configured");
  if (!force && tg.__keyflow && Date.now() - tg.__keyflow.at < 30_000) return tg.__keyflow.data;
  const { issues, complete } = await searchIssues(cfg, keyFlowJql(process.env), "summary,status,priority,issuetype,updated,assignee,created");
  const data = { at: new Date().toISOString(), user: null, tasks: sortByPriority(issues.map(toTask)), complete, label: keyFlowLabel(process.env) };
  tg.__keyflow = { at: Date.now(), data };
  return data;
}

/** Your Jira tasks. Cached for 30 s so several open tabs don't each hit Jira. */
export async function myTasks(force = false): Promise<MyTasks> {
  const cfg = jiraConfig();
  if (!cfg) throw new Error("Jira is not configured");
  if (!force && tg.__tasks && Date.now() - tg.__tasks.at < 30_000) return tg.__tasks.data;
  const [{ issues, complete }, me] = await Promise.all([
    searchIssues(cfg, myTasksJql(process.env, cfg.projects), "summary,status,priority,issuetype,updated"),
    jiraWhoAmI(),
  ]);
  const tasks = sortTasks(issues.map((i) => ({
    key: i.key,
    summary: i.fields?.summary ?? "",
    status: i.fields?.status?.name ?? "Unknown",
    category: statusCategory(i.fields?.status?.statusCategory?.key),
    priority: i.fields?.priority?.name ?? null,
    type: i.fields?.issuetype?.name ?? null,
    updated: i.fields?.updated ?? null,
  })));
  const data = { at: new Date().toISOString(), user: me.ok ? me.user : null, tasks, complete };
  tg.__tasks = { at: Date.now(), data };
  return data;
}

export type ReviewCheck = { at: string; found: number; added: string[]; error?: string };

const rg = globalThis as unknown as { __reviewRun?: Promise<ReviewCheck> | null; __reviewLast?: ReviewCheck };

export function lastReviewCheck(): ReviewCheck | null {
  return rg.__reviewLast ?? null;
}

/** Look for tickets newly in review and add each to the Review tab. Never throws; one check runs at a time. */
export function checkReviews(): Promise<ReviewCheck> {
  rg.__reviewRun ??= runReviewCheck().finally(() => { rg.__reviewRun = null; });
  return rg.__reviewRun;
}

async function runReviewCheck(): Promise<ReviewCheck> {
  const at = new Date().toISOString();
  const cfg = jiraConfig();
  if (!cfg) return { at, found: 0, added: [], error: "Jira is not configured" };
  let result: ReviewCheck;
  try {
    const { issues, complete } = await searchAll(cfg, reviewJql(process.env, cfg.projects));
    const pool = await db();
    const added: string[] = [];
    for (const issue of issues) {
      // A new review round starts when the issue enters review (first time seen, or back after leaving it),
      // or when it has never had one (tickets already in review when this feature was turned on).
      // The unique index allows only one pending round per issue, so nothing is ever listed twice.
      const { rowCount } = await pool.query(
        `WITH entered AS (
           INSERT INTO review_watch (issue, in_review) VALUES ($1, true)
           ON CONFLICT (issue) DO UPDATE SET in_review = true, changed_at = now() WHERE review_watch.in_review = false
           RETURNING issue)
         INSERT INTO review_items (issue, summary, assignee)
         SELECT $1, $2, $3
         WHERE EXISTS (SELECT 1 FROM entered) OR NOT EXISTS (SELECT 1 FROM review_items WHERE issue = $1)
         ON CONFLICT (issue) WHERE state = 'pending' DO NOTHING`,
        [issue.key, issue.summary, issue.assignee],
      );
      if (rowCount) added.push(issue.key);
      else {
        // Keep the title and assignee of a waiting review current.
        await pool.query(
          `UPDATE review_items SET summary = $2, assignee = $3 WHERE issue = $1 AND state = 'pending'`,
          [issue.key, issue.summary, issue.assignee],
        );
      }
    }
    // Issues that left review in Jira (someone else moved them): drop them from the list. If they come back, a new round starts.
    if (complete) {
      const keys = issues.map((i) => i.key);
      await pool.query(
        `UPDATE review_watch SET in_review = false, changed_at = now() WHERE in_review AND NOT (issue = ANY($1::text[]))`,
        [keys],
      );
      await pool.query(
        `UPDATE review_items SET state = 'gone', decided_at = now() WHERE state = 'pending' AND NOT (issue = ANY($1::text[]))`,
        [keys],
      );
    }
    result = { at, found: issues.length, added };
  } catch (e) {
    result = { at, found: 0, added: [], error: e instanceof Error ? e.message : String(e) };
  }
  rg.__reviewLast = result;
  return result;
}

/** Start polling Jira in the background (called once from instrumentation.ts). */
export function startReviewWatcher() {
  const g2 = globalThis as unknown as { __reviewTimer?: ReturnType<typeof setInterval> };
  if (g2.__reviewTimer) clearInterval(g2.__reviewTimer);
  const minutes = pollMinutes(process.env);
  if (!minutes || !jiraConfig()) return;
  const tick = () => checkReviews().then((r) => {
    if (r.error) console.warn(`[review watcher] ${r.error}`);
    else if (r.added.length) console.log(`[review watcher] waiting for review: ${r.added.join(", ")}`);
  });
  setTimeout(tick, 10_000); // shortly after startup
  g2.__reviewTimer = setInterval(tick, minutes * 60_000);
  g2.__reviewTimer.unref?.();
}

// ---------------------------------------------------------------------------------------------
// Review tab: list review rounds, approve or reject them.

export type ReviewItem = {
  id: number; issue: string; summary: string; assignee: string | null;
  state: "pending" | "approved" | "rejected" | "gone" | "skipped"; reason: string | null;
  enteredAt: string; decidedAt: string | null;
};

/** Waiting reviews, oldest first, then the last 30 decided ones. */
export async function listReviews(): Promise<ReviewItem[]> {
  const pool = await db();
  const { rows } = await pool.query<ReviewItem>(
    `(SELECT id, issue, summary, assignee, state, reason, entered_at AS "enteredAt", decided_at AS "decidedAt"
        FROM review_items WHERE state = 'pending' ORDER BY entered_at)
     UNION ALL
     (SELECT id, issue, summary, assignee, state, reason, entered_at AS "enteredAt", decided_at AS "decidedAt"
        FROM review_items WHERE state <> 'pending' ORDER BY decided_at DESC NULLS LAST LIMIT 30)`,
  );
  return rows;
}

export type Decision = { decision: "approve" } | { decision: "reject"; reason: string };
export type DecisionResult = { ok: true; issue: string; status: string } | { ok: false; status: number; error: string };

/**
 * "Not mine": take a waiting review off your list without touching Jira. It stays in Code Review for whoever
 * owns it, and isn't listed again until it leaves review and comes back.
 */
export async function skipReview(id: number): Promise<DecisionResult> {
  const pool = await db();
  const { rows } = await pool.query<{ issue: string }>(
    `UPDATE review_items SET state = 'skipped', decided_at = now() WHERE id = $1 AND state = 'pending' RETURNING issue`, [id],
  );
  if (!rows[0]) return { ok: false, status: 409, error: "This review is no longer waiting" };
  return { ok: true, issue: rows[0].issue, status: "skipped" };
}

/** Undo "Not mine": put the review back on your list, if the ticket is still in review and not already listed. */
export async function unskipReview(id: number): Promise<DecisionResult> {
  const pool = await db();
  try {
    const { rows } = await pool.query<{ issue: string }>(
      `UPDATE review_items r SET state = 'pending', decided_at = NULL
        WHERE r.id = $1 AND r.state = 'skipped'
          AND EXISTS (SELECT 1 FROM review_watch w WHERE w.issue = r.issue AND w.in_review)
        RETURNING r.issue`, [id],
    );
    if (!rows[0]) return { ok: false, status: 409, error: "This ticket has left review since, so there is nothing to put back" };
    return { ok: true, issue: rows[0].issue, status: "pending" };
  } catch (e) {
    // Unique index: a newer review round for the same ticket is already waiting.
    if ((e as { code?: string }).code === "23505") return { ok: false, status: 409, error: "This ticket is already on your list" };
    throw e;
  }
}

const deciding = new Set<number>();

/**
 * Approve: move the issue to JIRA_APPROVE_STATUS. Reject: comment the reason on the issue, then move it to
 * JIRA_REJECT_STATUS. The transition is looked up before anything is written, so a ticket that can't move
 * gets no comment; a comment that was posted is remembered, so a retry after a failed move doesn't repeat it.
 */
export async function decideReview(id: number, d: Decision): Promise<DecisionResult> {
  const cfg = jiraConfig();
  if (!cfg) return { ok: false, status: 400, error: "Jira is not configured" };
  if (d.decision === "reject" && !d.reason.trim()) return { ok: false, status: 400, error: "A reason is required to reject" };
  if (deciding.has(id)) return { ok: false, status: 409, error: "Already being processed" };
  deciding.add(id);
  try {
    const pool = await db();
    const { rows } = await pool.query<{ issue: string; state: string; comment_id: string | null }>(
      `SELECT issue, state, comment_id FROM review_items WHERE id = $1`, [id],
    );
    const item = rows[0];
    if (!item) return { ok: false, status: 404, error: "Review not found" };
    if (item.state !== "pending") return { ok: false, status: 409, error: `${item.issue} was already ${item.state}` };

    const target = reviewTargets(process.env)[d.decision];
    const path = `/issue/${encodeURIComponent(item.issue)}`;
    const { transitions = [] } = (await call<{ transitions?: Transition[] }>(cfg, "GET", `${path}/transitions`)) ?? {};
    const tr = findTransition(transitions, target);
    if (!tr) {
      const can = transitions.map((t) => t.to?.name ?? t.name).join(", ") || "nothing";
      return { ok: false, status: 409, error: `${item.issue} can't be moved to "${target}" from its current status (it can go to: ${can})` };
    }

    if (d.decision === "reject" && !item.comment_id) {
      const c = await call<{ id?: string }>(cfg, "POST", `${path}/comment`, { body: rejectComment(d.reason) });
      await pool.query(`UPDATE review_items SET comment_id = $2, reason = $3 WHERE id = $1`, [id, c?.id ?? "posted", d.reason.trim()]);
    }
    await call(cfg, "POST", `${path}/transitions`, { transition: { id: tr.id } });

    await pool.query(
      `UPDATE review_items SET state = $2, reason = COALESCE(reason, $3), decided_at = now() WHERE id = $1`,
      [id, d.decision === "approve" ? "approved" : "rejected", d.decision === "reject" ? d.reason.trim() : null],
    );
    // It has left review; if it comes back, the next check starts a new round.
    await pool.query(`UPDATE review_watch SET in_review = false, changed_at = now() WHERE issue = $1`, [item.issue]);
    return { ok: true, issue: item.issue, status: target };
  } catch (e) {
    return { ok: false, status: 502, error: e instanceof Error ? e.message : String(e) };
  } finally {
    deciding.delete(id);
  }
}

// ---------------------------------------------------------------------------------------------
// Replace in Jira: wipe your Jira worklogs for a date range and re-log them from the work log here.

type Me = { accountId?: string; name?: string; key?: string; displayName?: string };
type Worklog = { id: string; started: string; author?: { accountId?: string; name?: string; key?: string } | null };
type WorklogPage = { total?: number; worklogs?: Worklog[] };

const isMine = (w: Worklog, me: Me) =>
  !!w.author && (me.accountId ? w.author.accountId === me.accountId : (!!me.key && w.author.key === me.key) || (!!me.name && w.author.name === me.name));

const shiftDay = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export type ReplaceResult =
  | { ok: true; user: string; from: string; to: string; deleted: number; logged: number; errors: { id: number; error: string }[] }
  | { ok: false; status: number; error: string };

let replacing = false;

/**
 * Force Jira to match the work log for [from, to] (inclusive, YYYY-MM-DD): delete every worklog *you* logged
 * in Jira on those days (other people's are never touched), then log each entry here in that range afresh.
 * Your worklogs are all found before any is deleted. Entries that fail to log keep their error and can be retried.
 */
export async function replaceWorklogs(from: string, to: string, browserTz?: string): Promise<ReplaceResult> {
  const cfg = jiraConfig();
  if (!cfg) return { ok: false, status: 400, error: "Jira is not configured" };
  if (replacing) return { ok: false, status: 409, error: "A replace in Jira is already running" };
  replacing = true;
  try {
    const tz = cfg.tz ?? browserTz ?? "UTC";
    const me = (await call<Me>(cfg, "GET", "/myself")) ?? {};
    if (!me.accountId && !me.key && !me.name) return { ok: false, status: 502, error: "Jira did not say who you are" };

    // 1. Your worklogs on those days. worklogDate is in Jira's profile zone, so widen by a day and filter exactly in `tz`.
    const parts = [
      "worklogAuthor = currentUser()",
      `worklogDate >= "${shiftDay(from, -1)}"`,
      `worklogDate <= "${shiftDay(to, 1)}"`,
    ];
    if (cfg.projects) parts.push(`project in (${[...cfg.projects].map((p) => `"${p}"`).join(", ")})`);
    const { issues, complete } = await searchIssues(cfg, parts.join(" AND "), "summary");
    if (!complete) return { ok: false, status: 413, error: "Too many Jira issues in this range; pick a shorter one" };

    const after = Date.parse(`${shiftDay(from, -1)}T00:00:00Z`);
    const before = Date.parse(`${shiftDay(to, 2)}T00:00:00Z`);
    const doomed = new Map<string, string>(); // "ISSUE/worklogId" → issue
    for (const issue of issues) {
      for (let startAt = 0; ; ) {
        const q = new URLSearchParams({ startAt: String(startAt), maxResults: "1000", startedAfter: String(after), startedBefore: String(before) });
        const page = await call<WorklogPage>(cfg, "GET", `/issue/${encodeURIComponent(issue.key)}/worklog?${q}`);
        const logs = page?.worklogs ?? [];
        for (const w of logs) {
          const day = fromJiraStarted(w.started, tz)?.date;
          if (isMine(w, me) && day && day >= from && day <= to) doomed.set(`${issue.key}/${w.id}`, issue.key);
        }
        startAt += logs.length;
        if (!logs.length || startAt >= (page?.total ?? 0)) break;
      }
    }

    // The entries here in the range; their own worklogs go too (even if moved to another day in Jira), so nothing is doubled.
    const pool = await db();
    const { rows } = await pool.query<{ id: number; jira_issue: string | null; jira_worklog_id: string | null }>(
      `SELECT id, jira_issue, jira_worklog_id FROM entries WHERE entry_date BETWEEN $1 AND $2 ORDER BY entry_date, start_time, id`,
      [from, to],
    );
    for (const r of rows) if (r.jira_issue && r.jira_worklog_id) doomed.set(`${r.jira_issue}/${r.jira_worklog_id}`, r.jira_issue);

    // 2. Wipe them in Jira. Mark the range not-synced first, so if this stops halfway it shows as pending, ready to retry.
    await pool.query(`UPDATE entries SET jira_synced_at = NULL WHERE entry_date BETWEEN $1 AND $2`, [from, to]);
    for (const [k, issue] of doomed) await removeWorklog(cfg, issue, k.slice(issue.length + 1));
    await pool.query(
      `UPDATE entries SET jira_issue = NULL, jira_worklog_id = NULL WHERE entry_date BETWEEN $1 AND $2`,
      [from, to],
    );

    // 3. Log every entry in the range afresh.
    let logged = 0;
    const errors: { id: number; error: string }[] = [];
    for (const r of rows) {
      const res = await syncEntry(r.id, browserTz);
      if (res.status === "synced") logged++;
      else if (res.status === "error") errors.push({ id: r.id, error: res.error ?? "unknown" });
    }
    return { ok: true, user: me.displayName ?? me.name ?? "you", from, to, deleted: doomed.size, logged, errors };
  } catch (e) {
    return { ok: false, status: 502, error: e instanceof Error ? e.message : String(e) };
  } finally {
    replacing = false;
  }
}
