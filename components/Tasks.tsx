"use client";

import { useMemo, useState } from "react";
import { groupByStatus, type MyTask } from "@/lib/tasks";

export type TasksData = {
  configured: boolean;
  base?: string;
  user?: string | null;
  at?: string;
  complete?: boolean;
  error?: string;
  label?: string;
  tasks: MyTask[];
};

type Filter = "open" | "progress" | "done" | "all";

const FILTERS: { key: Filter; label: string; test: (t: MyTask) => boolean }[] = [
  { key: "open", label: "Open", test: (t) => t.category !== "done" },
  { key: "progress", label: "In progress", test: (t) => t.category === "progress" },
  { key: "done", label: "Done", test: (t) => t.category === "done" },
  { key: "all", label: "All", test: () => true },
];

function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d > 1 ? "s" : ""} ago`;
}

export default function Tasks({ data, loading, onRefresh, onLog, mode = "mine" }: {
  data: TasksData;
  loading: boolean;
  onRefresh: () => void;
  onLog: (task: MyTask) => void;
  /** "mine": tickets assigned to you. "keyflow": every ticket with the Key flow label, showing who has it. */
  mode?: "mine" | "keyflow";
}) {
  const keyflow = mode === "keyflow";
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const matching = useMemo(
    () => data.tasks.filter((t) => !q || t.key.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q) || t.status.toLowerCase().includes(q) || (t.assignee ?? "").toLowerCase().includes(q)),
    [data.tasks, q],
  );
  const shown = matching.filter(FILTERS.find((f) => f.key === filter)!.test);
  const groups = groupByStatus(shown);

  if (!data.configured) {
    return (
      <main className="tasks-view" data-testid="tasks-view">
        <p className="muted empty">Connect Jira to see {keyflow ? "Key flow tickets" : "your tasks"}: set <code>JIRA_BASE_URL</code> and your credentials in <code>.env</code> (see the README).</p>
      </main>
    );
  }

  return (
    <main className="tasks-view" data-testid="tasks-view">
      <div className="todo-bar">
        <div className="seg" role="tablist">
          {FILTERS.map((f) => (
            <button key={f.key} role="tab" aria-selected={filter === f.key} className={filter === f.key ? "on" : ""}
              onClick={() => setFilter(f.key)} data-testid={`tasks-filter-${f.key}`}>
              {f.label} ({matching.filter(f.test).length})
            </button>
          ))}
        </div>
        <div className="tasks-tools">
          <input className="tasks-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={keyflow ? "Filter by key, title, status or assignee" : "Filter by key, title or status"} aria-label="Filter tasks" />
          <button className="link" onClick={onRefresh} disabled={loading} data-testid="tasks-refresh"
            title={data.at ? `Synced from Jira ${new Date(data.at).toLocaleTimeString()}` : undefined}>
            {loading ? "Syncing…" : `Sync now${data.at ? ` · ${ago(data.at)}` : ""}`}
          </button>
        </div>
      </div>

      {data.error && <p className="error" data-testid="tasks-error">Couldn’t reach Jira: {data.error}</p>}
      {keyflow && data.label && <p className="muted hint">Every Jira ticket labelled <code>{data.label}</code>, assigned to anyone. Highest priority first, then oldest first.</p>}
      {data.complete === false && <p className="muted">Showing the first 500 tasks.</p>}
      {!data.error && !loading && !shown.length && (
        <p className="muted empty">{data.tasks.length ? "No tasks match." : keyflow ? `No tickets labelled ${data.label ?? "key_flow"}.` : "No tasks assigned to you."}</p>
      )}

      {groups.map((g) => (
        <section key={g.status} className="task-group" data-testid="task-group">
          <h3 className={`task-status ${g.category}`}>{g.status} <span className="muted">{g.tasks.length}</span></h3>
          <ul className="tasks">
            {g.tasks.map((t) => (
              <li key={t.key} className="task" data-testid="task">
                <a className="ticket" href={data.base ? `${data.base}/browse/${t.key}` : undefined} target="_blank" rel="noreferrer"
                  title={`Open ${t.key} in Jira`}>{t.key}</a>
                <span className="task-summary">{t.summary}</span>
                <span className="task-meta muted">
                  {keyflow && <span className="task-assignee">{t.assignee ?? "Unassigned"}</span>}
                  {t.type && <span>{t.type}</span>}
                  {t.priority && <span className={`prio ${t.priority.toLowerCase()}`}>{t.priority}</span>}
                  {keyflow && t.created
                    ? <span title={`Created ${new Date(t.created).toLocaleString()}`}>created {new Date(t.created).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
                    : t.updated && <span title={new Date(t.updated).toLocaleString()}>updated {ago(t.updated)}</span>}
                </span>
                <button className="task-log" onClick={() => onLog(t)} title="Log time on this ticket">Log time</button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
