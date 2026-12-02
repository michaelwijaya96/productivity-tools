import { Pool, types } from "pg";

// Return DATE columns as plain "YYYY-MM-DD" strings instead of JS Dates (avoids timezone shifts).
types.setTypeParser(1082, (v: string) => v);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS entries (
  id          SERIAL PRIMARY KEY,
  entry_date  DATE        NOT NULL,
  start_time  TIME        NOT NULL,
  end_time    TIME        NOT NULL,
  title       TEXT        NOT NULL,
  details     TEXT,
  ticket      TEXT,
  raw_prompt  TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS entries_date_idx ON entries (entry_date, start_time);
ALTER TABLE entries ADD COLUMN IF NOT EXISTS jira_issue      TEXT;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS jira_worklog_id TEXT;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS jira_synced_at  TIMESTAMPTZ;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS jira_error      TEXT;
CREATE TABLE IF NOT EXISTS todos (
  id          SERIAL PRIMARY KEY,
  title       TEXT        NOT NULL,
  due_date    DATE,
  done        BOOLEAN     NOT NULL DEFAULT false,
  done_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export type Todo = {
  id: number;
  title: string;
  due: string | null;
  done: boolean;
  doneAt: string | null;
};

export const SELECT_TODO = `
  SELECT id, title, due_date AS due, done, done_at AS "doneAt" FROM todos`;

const g = globalThis as unknown as { __pool?: Pool; __schema?: Promise<void> | null; __schemaSql?: string };

export const pool: Pool = g.__pool ?? new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
g.__pool = pool;

export async function db(): Promise<Pool> {
  // Re-run when the schema text changes (globalThis survives dev hot reloads).
  if (!g.__schema || g.__schemaSql !== SCHEMA) {
    g.__schemaSql = SCHEMA;
    g.__schema = pool.query(SCHEMA).then(() => undefined);
    g.__schema.catch(() => { g.__schema = null; });
  }
  await g.__schema;
  return pool;
}

export type Entry = {
  id: number;
  date: string;
  start: string;
  end: string;
  title: string;
  details: string | null;
  ticket: string | null;
  rawPrompt: string;
  jiraIssue: string | null;
  jiraError: string | null;
  jiraFresh: boolean;
};

export const SELECT_ENTRY = `
  SELECT id, entry_date AS date,
         to_char(start_time, 'HH24:MI') AS start,
         to_char(end_time, 'HH24:MI') AS "end",
         title, details, ticket, raw_prompt AS "rawPrompt",
         jira_issue AS "jiraIssue", jira_error AS "jiraError",
         (jira_synced_at IS NOT NULL AND jira_synced_at >= updated_at) AS "jiraFresh"
  FROM entries`;
