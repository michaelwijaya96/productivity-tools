"use client";

import { useMemo, useState } from "react";
import { formatShortDate, fromYmd, toYmd } from "@/lib/parse";
import { parseTodo } from "@/lib/todo";

export type Todo = {
  id: number;
  title: string;
  due: string | null;
  done: boolean;
  doneAt: string | null;
  jiraIssue: string | null;
};

type Filter = "open" | "done" | "all";

export function dueLabel(due: string, today: string): { text: string; tone: "overdue" | "today" | "soon" | "" } {
  const days = Math.round((fromYmd(due).getTime() - fromYmd(today).getTime()) / 86_400_000);
  if (days < 0) return { text: `${-days}d overdue`, tone: "overdue" };
  if (days === 0) return { text: "Due today", tone: "today" };
  if (days === 1) return { text: "Due tomorrow", tone: "soon" };
  return { text: `Due ${formatShortDate(due)}`, tone: days <= 3 ? "soon" : "" };
}

export default function Todos({ todos, today, onChanged, onLog, onFlash, jiraBase }: {
  todos: Todo[];
  today: string;
  onChanged: () => Promise<void>;
  onLog: (todo: Todo) => void;
  onFlash: (msg: string) => void;
  jiraBase?: string;
}) {
  const [text, setText] = useState("");
  const [due, setDue] = useState("");
  const [filter, setFilter] = useState<Filter>("open");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");

  const parsed = useMemo(() => parseTodo(text, fromYmd(today)), [text, today]);
  const effectiveDue = due || parsed.due;

  const counts = {
    open: todos.filter((t) => !t.done).length,
    done: todos.filter((t) => t.done).length,
    all: todos.length,
  };
  const shown = todos.filter((t) => (filter === "all" ? true : filter === "done" ? t.done : !t.done));

  async function call(url: string, method: string, body?: unknown) {
    const res = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? `HTTP ${res.status}`);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!parsed.title) return;
    try {
      await call("/api/todos", "POST", { title: parsed.title, due: effectiveDue });
      setText("");
      setDue("");
      setError(null);
      onFlash("To-do added");
      await onChanged();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    }
  }

  async function toggle(t: Todo) {
    await call(`/api/todos/${t.id}`, "PATCH", { done: !t.done });
    await onChanged();
  }

  async function saveEdit(t: Todo) {
    const p = parseTodo(draft, fromYmd(today));
    if (!p.title) return;
    await call(`/api/todos/${t.id}`, "PATCH", p.due ? { title: p.title, due: p.due } : { title: p.title });
    setEditing(null);
    await onChanged();
  }

  async function setDueDate(t: Todo, value: string) {
    await call(`/api/todos/${t.id}`, "PATCH", { due: value || null });
    await onChanged();
  }

  async function remove(t: Todo) {
    if (!window.confirm(`Delete to-do "${t.title}"?`)) return;
    await call(`/api/todos/${t.id}`, "DELETE");
    onFlash("To-do deleted");
    await onChanged();
  }

  async function clearDone() {
    const done = todos.filter((t) => t.done);
    if (!done.length || !window.confirm(`Delete ${done.length} completed to-do(s)?`)) return;
    await Promise.all(done.map((t) => call(`/api/todos/${t.id}`, "DELETE")));
    await onChanged();
  }

  return (
    <main className="todo-view" data-testid="todo-view">
      <form className="todo-add" onSubmit={add}>
        <input
          data-testid="todo-input"
          value={text}
          onChange={(e) => { setText(e.target.value); setError(null); }}
          placeholder="What needs doing?  e.g. Reply to Vini about credits by tomorrow"
          autoComplete="off"
        />
        <input
          type="date"
          aria-label="Due date"
          data-testid="todo-due"
          value={due || parsed.due || ""}
          onChange={(e) => setDue(e.target.value)}
        />
        <button className="primary" type="submit" disabled={!parsed.title} data-testid="todo-submit">Add</button>
      </form>
      {text.trim() && parsed.due && !due && (
        <p className="muted hint" data-testid="todo-hint">
          “{parsed.title}”, due <b>{formatShortDate(parsed.due)}</b>
        </p>
      )}
      {error && <p className="error">{error}</p>}

      <div className="todo-bar">
        <div className="seg" role="tablist">
          {(["open", "done", "all"] as Filter[]).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? "on" : ""}
              onClick={() => setFilter(f)} data-testid={`todo-filter-${f}`}>
              {f[0].toUpperCase() + f.slice(1)} ({counts[f]})
            </button>
          ))}
        </div>
        {counts.done > 0 && <button className="link" onClick={clearDone}>Clear completed</button>}
      </div>

      {!shown.length && (
        <p className="muted empty">
          {filter === "open" ? (counts.all ? "All done 🎉" : "Nothing to do yet. Add something above.") : "Nothing here."}
        </p>
      )}

      <ul className="todos">
        {shown.map((t) => {
          const dl = t.due && !t.done ? dueLabel(t.due, today) : null;
          return (
            <li key={t.id} className={`todo ${t.done ? "done" : ""}`} data-testid="todo">
              <input type="checkbox" checked={t.done} onChange={() => toggle(t)}
                aria-label={`Mark "${t.title}" ${t.done ? "not done" : "done"}`} />
              <div className="todo-main">
                {editing === t.id ? (
                  <input
                    className="todo-edit"
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") saveEdit(t);
                      if (e.key === "Escape") setEditing(null);
                    }}
                    onBlur={() => saveEdit(t)}
                    aria-label="Edit to-do"
                  />
                ) : (
                  <span className="todo-title" onDoubleClick={() => { setEditing(t.id); setDraft(t.title); }}>
                    {t.title}
                  </span>
                )}
                <span className="todo-meta">
                  {t.jiraIssue && (jiraBase ? (
                    <a className="ticket" href={`${jiraBase}/browse/${t.jiraIssue}`} target="_blank" rel="noreferrer"
                      title={`Open ${t.jiraIssue} in Jira`} data-testid="todo-ticket">{t.jiraIssue}</a>
                  ) : <span className="ticket" data-testid="todo-ticket">{t.jiraIssue}</span>)}
                  {dl && <span className={`due ${dl.tone}`}>{dl.text}</span>}
                  {t.done && t.doneAt && (
                    <span className="muted">Done {formatShortDate(toYmd(new Date(t.doneAt)))}</span>
                  )}
                </span>
              </div>
              <div className="todo-actions">
                {!t.done && (
                  <input type="date" aria-label={`Due date for ${t.title}`} value={t.due ?? ""}
                    onChange={(e) => setDueDate(t, e.target.value)} className="due-picker" />
                )}
                <button onClick={() => onLog(t)} title="Log time spent on this in the work log"
                  aria-label={`Log time for ${t.title}`}>Log time</button>
                <button onClick={() => { setEditing(t.id); setDraft(t.title); }} aria-label={`Edit ${t.title}`}>Edit</button>
                <button className="danger" onClick={() => remove(t)} aria-label={`Delete ${t.title}`}>Delete</button>
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
