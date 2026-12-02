// Server-only: push work-log entries to Jira as worklogs (REST API v2, works on Cloud and Server/Data Center).
//
// Config (env):
//   JIRA_BASE_URL    e.g. https://your-team.atlassian.net
//   JIRA_EMAIL + JIRA_API_TOKEN   Jira Cloud (basic auth with an API token)
//   JIRA_PAT                      Jira Server / Data Center (personal access token, bearer auth)
//   JIRA_PROJECTS    optional, comma-separated project keys to sync (e.g. "CRD,OPS"); others are left alone
//   JIRA_TIMEZONE    optional IANA zone for entry times (e.g. "Asia/Jakarta"); defaults to the browser's zone
import { db } from "./db";
import { jiraKey, jiraStarted, type JiraStatus } from "./jira-key";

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
