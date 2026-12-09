"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatDuration, formatLongDate, formatShortDate, fromYmd, minutesBetween,
  parsePrompt, toPrompt, toYmd, type ParsedEntry,
} from "@/lib/parse";
import Todos, { dueLabel, type Todo } from "@/components/Todos";
import Reviews, { type ReviewData } from "@/components/Reviews";
import Tasks, { type TasksData } from "@/components/Tasks";
import { jiraKey, type JiraStatus } from "@/lib/jira-key";
import { newReviews } from "@/lib/review";

// Mirrors lib/interpret.ts (kept local so no server code is bundled into the browser).
type Interpretation =
  | { ok: true; value: ParsedEntry; source: "rules" | "ai"; notes: string[] }
  | { ok: false; error: string; source: "rules" | "ai"; notes: string[] };

type Entry = {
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
  jiraStatus: JiraStatus;
};

type JiraInfo = { configured: false } | { configured: true; base: string; user?: string; error?: string; pending: number };

const browserTz = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; }
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const EXAMPLE = "30 Nov 2026 - 10:00 to 11:30 - Confirming question (credits source becomes null) - TICKET-123";

const dur = (e: { start: string; end: string }) => minutesBetween(e.start, e.end);
const sumMins = (list: Entry[]) => list.reduce((s, e) => s + dur(e), 0);
const count = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;

function TicketLink({ ticket, jiraBase }: { ticket: string; jiraBase?: string }) {
  const key = jiraKey(ticket);
  if (key && jiraBase && !/^https?:\/\//i.test(ticket)) {
    return (
      <a className="ticket" href={`${jiraBase}/browse/${key}`} target="_blank" rel="noreferrer" title={`Open ${key} in Jira`}>
        {ticket}
      </a>
    );
  }
  if (/^https?:\/\//i.test(ticket)) {
    let label = ticket;
    try {
      const u = new URL(ticket);
      label = u.pathname.split("/").filter(Boolean).pop() || u.host;
    } catch {}
    return (
      <a className="ticket" href={ticket} target="_blank" rel="noreferrer" title={ticket}>
        {label}
      </a>
    );
  }
  return <span className="ticket">{ticket}</span>;
}

export default function Planner() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [tab, setTab] = useState<"calendar" | "list" | "todo" | "review" | "tasks" | "keyflow">("calendar");
  const fullTab = tab === "todo" || tab === "review" || tab === "tasks" || tab === "keyflow"; // tabs without the work-log prompt
  const [todos, setTodos] = useState<Todo[]>([]);
  const [query, setQuery] = useState("");

  const todayYmd = toYmd(new Date());
  const [selected, setSelected] = useState(todayYmd);
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/entries", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setEntries(await res.json());
      setLoadError(null);
    } catch (e) {
      setLoadError(`Could not load entries (${String(e)})`);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTodos = useCallback(async () => {
    try {
      const res = await fetch("/api/todos", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setTodos(await res.json());
    } catch (e) {
      setLoadError(`Could not load to-dos (${String(e)})`);
    }
  }, []);

  const [jira, setJira] = useState<JiraInfo>({ configured: false });
  const [syncing, setSyncing] = useState(false);
  const loadJira = useCallback(async () => {
    try {
      const res = await fetch("/api/jira", { cache: "no-store" });
      if (res.ok) setJira(await res.json());
    } catch {}
  }, []);

  useEffect(() => { load(); loadTodos(); loadJira(); }, [load, loadTodos, loadJira]);

  // Review tab: the server checks Jira for tickets moved to Code Review every minute. The page reads that list
  // every minute too, whichever tab is open (and while the browser tab is in the background), and notifies you
  // of each new one.
  const [reviews, setReviews] = useState<ReviewData>({ configured: false, items: [] });
  const [notifyPerm, setNotifyPerm] = useState<NotificationPermission | "unsupported">("unsupported");
  useEffect(() => { setNotifyPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission); }, []);
  const loadReviews = useCallback(async () => {
    try {
      const res = await fetch("/api/jira/reviews", { cache: "no-store" });
      if (!res.ok) return;
      const data: ReviewData = await res.json();
      setReviews(data);
      if (!data.configured) return;
      let stored: number[] | null = null;
      try { stored = JSON.parse(localStorage.getItem("reviews-seen") ?? "null"); } catch {}
      const { fresh, seen } = newReviews(Array.isArray(stored) ? stored : null, data.items);
      localStorage.setItem("reviews-seen", JSON.stringify(seen));
      if (!fresh.length) return;
      const keys = fresh.map((r) => r.issue).join(", ");
      setFlash(`New code review: ${keys}`);
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        for (const r of fresh.slice(0, 3)) {
          const n = new Notification(`Code review: ${r.issue}`, {
            body: `${r.summary || "(no summary)"}${r.assignee ? `\n${r.assignee}` : ""}`,
            tag: `review-${r.id}`,
          });
          n.onclick = () => { window.focus(); setTab("review"); n.close(); };
        }
        if (fresh.length > 3) new Notification(`${fresh.length - 3} more code reviews waiting`, { tag: "review-more" });
      }
    } catch {}
  }, []);
  useEffect(() => {
    loadReviews();
    const timer = setInterval(loadReviews, 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") loadReviews(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [loadReviews]);
  const pendingReviews = reviews.items.filter((r) => r.state === "pending").length;
  // Waiting reviews in the browser tab's title, so they show even when another tab is in front.
  useEffect(() => { document.title = pendingReviews ? `(${pendingReviews}) Work Log` : "Work Log"; }, [pendingReviews]);
  async function enableNotifications() {
    if (typeof Notification === "undefined") return;
    const p = await Notification.requestPermission();
    setNotifyPerm(p);
    if (p === "granted") new Notification("Code review notifications on", { body: "You'll get one when a ticket needs your review." });
    else setFlash("Notifications are blocked. Allow them in the browser's site settings.");
  }

  // My tasks: your Jira tickets and their status, read live. Synced on load, when the tab opens,
  // and every 5 minutes while the page is visible.
  const [tasks, setTasks] = useState<TasksData>({ configured: false, tasks: [] });
  const [tasksLoading, setTasksLoading] = useState(false);
  const loadTasks = useCallback(async (refresh = false) => {
    setTasksLoading(true);
    try {
      const res = await fetch(`/api/jira/tasks${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (data) setTasks((prev) => (data.error && prev.tasks.length ? { ...prev, error: data.error } : data));
    } catch (e) {
      setTasks((prev) => ({ ...prev, error: String(e) }));
    } finally {
      setTasksLoading(false);
    }
  }, []);
  useEffect(() => {
    loadTasks();
    const refresh = () => { if (document.visibilityState === "visible") loadTasks(); };
    const timer = setInterval(refresh, 5 * 60_000);
    return () => clearInterval(timer);
  }, [loadTasks]);
  const activeTasks = tasks.tasks.filter((t) => t.category === "progress").length;

  // Key flow: every Jira ticket with the key_flow label, assigned to anyone. Read live, like My tasks.
  const [keyflow, setKeyflow] = useState<TasksData>({ configured: false, tasks: [] });
  const [keyflowLoading, setKeyflowLoading] = useState(false);
  const loadKeyflow = useCallback(async (refresh = false) => {
    setKeyflowLoading(true);
    try {
      const res = await fetch(`/api/jira/keyflow${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (data) setKeyflow((prev) => (data.error && prev.tasks.length ? { ...prev, error: data.error } : data));
    } catch (e) {
      setKeyflow((prev) => ({ ...prev, error: String(e) }));
    } finally {
      setKeyflowLoading(false);
    }
  }, []);
  useEffect(() => {
    loadKeyflow();
    const refresh = () => { if (document.visibilityState === "visible") loadKeyflow(); };
    const timer = setInterval(refresh, 5 * 60_000);
    return () => clearInterval(timer);
  }, [loadKeyflow]);

  // Push one entry (retry) or every pending entry to Jira.
  async function syncJira(id?: number) {
    setSyncing(true);
    try {
      const res = await fetch("/api/jira", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, tz: browserTz() }),
      });
      const data = await res.json();
      if (!res.ok) setFlash(data.error ?? `Jira sync failed (HTTP ${res.status})`);
      else if (data.failed) setFlash(`Jira: ${data.synced} synced, ${data.failed} failed: ${data.errors[0]?.error}`);
      else setFlash(`Jira: ${data.synced} synced`);
    } catch (e) {
      setFlash(`Jira sync failed (${String(e)})`);
    } finally {
      setSyncing(false);
      await Promise.all([load(), loadJira()]);
    }
  }
  // Replace in Jira: wipe your Jira worklogs for a date range and re-log them from the entries here.
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replaceFrom, setReplaceFrom] = useState(todayYmd);
  const [replaceTo, setReplaceTo] = useState(todayYmd);
  const [replacing, setReplacing] = useState(false);
  const replaceLocal = entries.filter((e) => e.date >= replaceFrom && e.date <= replaceTo);
  const replaceJiraCount = replaceLocal.filter((e) => jiraKey(e.ticket)).length;
  async function replaceJira() {
    if (!replaceFrom || !replaceTo || replaceFrom > replaceTo) { setFlash("Pick a start date on or before the end date"); return; }
    const range = replaceFrom === replaceTo ? formatLongDate(replaceFrom) : `${formatLongDate(replaceFrom)} to ${formatLongDate(replaceTo)}`;
    if (!window.confirm(
      `Replace your Jira worklogs for ${range} with this work log?

` +
      `Every worklog you (${jira.configured && jira.user}) logged in Jira on those days is deleted, ` +
      `then the ${count(replaceJiraCount)} here with a Jira ticket are logged again. Other people's worklogs are not touched.`,
    )) return;
    setReplacing(true);
    try {
      const res = await fetch("/api/jira/replace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: replaceFrom, to: replaceTo, tz: browserTz() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setFlash(data.error ?? `Replace in Jira failed (HTTP ${res.status})`);
      else {
        setFlash(`Jira: removed ${data.deleted} worklog${data.deleted === 1 ? "" : "s"}, logged ${data.logged}` +
          (data.errors.length ? `, ${data.errors.length} failed: ${data.errors[0].error}` : ""));
        if (!data.errors.length) setReplaceOpen(false);
      }
    } catch (e) {
      setFlash(`Replace in Jira failed (${String(e)})`);
    } finally {
      setReplacing(false);
      await Promise.all([load(), loadJira()]);
    }
  }
  const jiraBase = jira.configured ? jira.base : undefined;
  const cardProps = { onEdit: startEdit, onDelete: remove, onRetry: (e: Entry) => syncJira(e.id), jiraBase, syncing };

  const dueByDate = useMemo(() => {
    const map = new Map<string, Todo[]>();
    for (const t of todos) {
      if (!t.due || t.done) continue;
      map.set(t.due, [...(map.get(t.due) ?? []), t]);
    }
    return map;
  }, [todos]);
  const openTodos = todos.filter((t) => !t.done).length;

  // Turn a to-do into a work-log prompt: date and title filled in, cursor left where the time goes.
  // A Jira key at the end makes the logged time land on that ticket as a worklog.
  function logTodo(t: { title: string; jiraIssue: string | null }) {
    const head = `${formatShortDate(todayYmd)} - `;
    setEditingId(null);
    setPrompt(`${head} - ${t.title}${t.jiraIssue ? ` - ${t.jiraIssue}` : ""}`);
    setTab("calendar");
    requestAnimationFrame(() => {
      const el = document.getElementById("prompt") as HTMLInputElement | null;
      el?.focus();
      el?.setSelectionRange(head.length, head.length);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(t);
  }, [flash]);

  // Live preview: rules run instantly in the browser; if they fail or had to guess, ask the local AI (debounced).
  const local = useMemo(() => (prompt.trim() ? parsePrompt(prompt) : null), [prompt]);
  const needsAi = !!local && (!local.ok || local.uncertain);
  const [ai, setAi] = useState<{ prompt: string; loading: boolean; result: Interpretation | null }>({
    prompt: "", loading: false, result: null,
  });
  const [aiState, setAiState] = useState<string>("checking");

  useEffect(() => {
    fetch("/api/parse").then((r) => r.json()).then((s) => setAiState(s.state)).catch(() => setAiState("offline"));
  }, []);

  useEffect(() => {
    if (!needsAi) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setAi({ prompt, loading: true, result: null });
      try {
        const res = await fetch("/api/parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, today: todayYmd }),
          signal: ctrl.signal,
        });
        setAi({ prompt, loading: false, result: await res.json() });
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setAi({ prompt, loading: false, result: { ok: false, error: String(e), source: "rules", notes: [] } });
        }
      }
    }, 600);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [prompt, needsAi, todayYmd]);

  const preview: Interpretation | null = !local
    ? null
    : !needsAi
      ? (local.ok ? { ok: true, value: local.value, source: "rules", notes: local.notes } : null)
      : ai.prompt === prompt && !ai.loading ? ai.result : null;
  const thinking = needsAi && !preview;

  const byDate = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const e of entries) {
      const list = map.get(e.date) ?? [];
      list.push(e);
      map.set(e.date, list);
    }
    return map;
  }, [entries]);

  const cells = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7; // Monday-first
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
    const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const weeks = Math.ceil((offset + daysInMonth) / 7);
    return Array.from({ length: weeks * 7 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return { ymd: toYmd(d), day: d.getDate(), inMonth: d.getMonth() === month.getMonth() };
    });
  }, [month]);

  const monthPrefix = toYmd(month).slice(0, 7);
  const monthEntries = entries.filter((e) => e.date.startsWith(monthPrefix));
  const dayEntries = byDate.get(selected) ?? [];

  function goTo(ymd: string) {
    const d = fromYmd(ymd);
    setSelected(ymd);
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!prompt.trim() || busy || !preview) return;
    if (!preview.ok) { setSubmitError(preview.error); return; }
    setBusy(true);
    setSubmitError(null);
    try {
      // Save exactly what the preview showed (rules or AI), so what you confirmed is what's stored.
      const res = await fetch(editingId ? `/api/entries/${editingId}` : "/api/entries", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, today: todayYmd, value: preview.value, tz: browserTz() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      const jiraNote = data.jiraStatus === "synced" ? ` · logged to ${data.jiraIssue} in Jira`
        : data.jiraStatus === "error" ? ` · Jira sync failed: ${data.jiraError}` : "";
      setFlash((editingId ? "Entry updated" : "Entry added") + jiraNote);
      loadJira();
      setPrompt("");
      setEditingId(null);
      await load();
      goTo(data.date);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function startEdit(entry: Entry) {
    setEditingId(entry.id);
    setPrompt(toPrompt(entry));
    setSubmitError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelEdit() {
    setEditingId(null);
    setPrompt("");
    setSubmitError(null);
  }

  async function remove(entry: Entry) {
    if (!window.confirm(`Delete "${entry.title}"?`)) return;
    const res = await fetch(`/api/entries/${entry.id}`, { method: "DELETE" });
    if (res.ok) {
      const data = res.status === 204 ? null : await res.json().catch(() => null);
      setFlash(data?.warning ?? (entry.jiraStatus === "synced" ? `Entry deleted · removed from ${entry.jiraIssue}` : "Entry deleted"));
      if (editingId === entry.id) cancelEdit();
      await Promise.all([load(), loadJira()]);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? entries.filter((e) =>
          [e.title, e.details ?? "", e.ticket ?? "", e.date, formatShortDate(e.date)]
            .some((s) => s.toLowerCase().includes(q)))
      : entries;
    const groups = new Map<string, Entry[]>();
    for (const e of [...list].reverse()) {
      const g = groups.get(e.date) ?? [];
      g.unshift(e);
      groups.set(e.date, g);
    }
    return { list, groups: [...groups.entries()] };
  }, [entries, query]);

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>◷</span>
          <div>
            <h1>Work Log</h1>
            <p className="muted">
              Type what you did. See it on the calendar.{" "}
              <span className={`ai-state ${aiState}`} data-testid="ai-state"
                title="Messy prompts are interpreted by a local model running in Docker (Ollama)">
                Local AI: {aiState === "ready" ? "ready" : aiState === "missing-model" ? "model not downloaded" : aiState === "checking" ? "…" : "offline"}
              </span>
              {jira.configured && (
                <span className={`ai-state ${jira.user ? "ready" : "offline"}`} data-testid="jira-state"
                  title={jira.user ? `Entries with a Jira ticket are logged as worklogs on ${jira.base}` : jira.error}>
                  Jira: {jira.user ?? "can't connect"}
                </span>
              )}
              {jira.configured && jira.user && jira.pending > 0 && (
                <button className="link jira-sync" onClick={() => syncJira()} disabled={syncing} data-testid="jira-sync">
                  {syncing ? "Syncing…" : `Sync ${jira.pending} pending to Jira`}
                </button>
              )}
              {jira.configured && jira.user && (
                <button className="link jira-sync" data-testid="jira-replace-toggle" aria-expanded={replaceOpen}
                  title="Wipe your Jira worklogs for a date range and log them again from this work log"
                  onClick={() => { if (!replaceOpen) { setReplaceFrom(selected); setReplaceTo(selected); } setReplaceOpen(!replaceOpen); }}>
                  Replace in Jira…
                </button>
              )}
            </p>
          </div>
        </div>
        <nav className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "calendar"} className={tab === "calendar" ? "on" : ""}
            onClick={() => setTab("calendar")} data-testid="tab-calendar">Calendar</button>
          <button role="tab" aria-selected={tab === "list"} className={tab === "list" ? "on" : ""}
            onClick={() => setTab("list")} data-testid="tab-list">All entries ({entries.length})</button>
          <button role="tab" aria-selected={tab === "todo"} className={tab === "todo" ? "on" : ""}
            onClick={() => setTab("todo")} data-testid="tab-todo">To-do ({openTodos})</button>
          {reviews.configured && (
            <button role="tab" aria-selected={tab === "review"} className={tab === "review" ? "on" : ""}
              onClick={() => { setTab("review"); loadReviews(); }} data-testid="tab-review">
              Review{pendingReviews ? <span className="tab-badge">{pendingReviews}</span> : null}
            </button>
          )}
          {tasks.configured && (
            <button role="tab" aria-selected={tab === "tasks"} className={tab === "tasks" ? "on" : ""}
              onClick={() => { setTab("tasks"); loadTasks(); }} data-testid="tab-tasks"
              title={`${activeTasks} in progress`}>
              My tasks ({tasks.tasks.filter((t) => t.category !== "done").length})
            </button>
          )}
          {keyflow.configured && (
            <button role="tab" aria-selected={tab === "keyflow"} className={tab === "keyflow" ? "on" : ""}
              onClick={() => { setTab("keyflow"); loadKeyflow(); }} data-testid="tab-keyflow"
              title={`Every ticket labelled ${keyflow.label ?? "key_flow"}`}>
              Key flow ({keyflow.tasks.filter((t) => t.category !== "done").length})
            </button>
          )}
        </nav>
      </header>

      {replaceOpen && jira.configured && (
        <form className="jira-replace" data-testid="jira-replace" onSubmit={(e) => { e.preventDefault(); replaceJira(); }}>
          <strong>Replace in Jira</strong>
          <label>From <input type="date" value={replaceFrom} max={replaceTo} required onChange={(e) => setReplaceFrom(e.target.value)} data-testid="jira-replace-from" /></label>
          <label>To <input type="date" value={replaceTo} min={replaceFrom} required onChange={(e) => setReplaceTo(e.target.value)} data-testid="jira-replace-to" /></label>
          <button type="submit" className="danger" disabled={replacing} data-testid="jira-replace-run">
            {replacing ? "Replacing…" : "Wipe Jira & re-log"}
          </button>
          <button type="button" onClick={() => setReplaceOpen(false)}>Cancel</button>
          <span className="muted">
            Deletes every worklog {jira.user} logged in Jira on these days, then logs the {count(replaceJiraCount)} here with a Jira ticket. Nothing here is changed.
          </span>
        </form>
      )}
      {fullTab && flash && <p className="flash floating" data-testid="flash">{flash}</p>}
      <form className={`prompt ${editingId ? "editing" : ""}`} onSubmit={submit} hidden={fullTab}>
        <label htmlFor="prompt" className="prompt-label">
          {editingId ? "Edit entry" : "New entry"}
        </label>
        <div className="prompt-row">
          <input
            id="prompt"
            data-testid="prompt-input"
            value={prompt}
            onChange={(e) => { setPrompt(e.target.value); setSubmitError(null); }}
            onKeyDown={(e) => { if (e.key === "Escape" && editingId) cancelEdit(); }}
            placeholder={EXAMPLE}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="primary" disabled={busy || !preview?.ok} data-testid="prompt-submit">
            {editingId ? "Update" : "Add"}
          </button>
          {editingId && (
            <button type="button" onClick={cancelEdit} data-testid="prompt-cancel">Cancel</button>
          )}
        </div>

        <div className="preview" data-testid="preview" aria-live="polite">
          {!local && (
            <span className="muted">
              Format: <code>date - start to end - title (details) - ticket</code>. Date may be
              “today”, “30 Nov”, “2026-11-30”; times like “10:00”, “2pm”, “10:00-11:30”.
            </span>
          )}
          {thinking && (
            <span className="thinking" data-testid="ai-thinking">
              <span className="spinner" aria-hidden /> Not sure how to read that. Asking the local AI…
            </span>
          )}
          {preview && !preview.ok && <span className="error" data-testid="preview-error">{preview.error}</span>}
          {preview?.ok && (
            <>
              {preview.source === "ai" && <span className="chip ai" data-testid="ai-badge" title="Interpreted by the local AI model. Check before saving.">✨ AI</span>}
              <span className="chip"><b>Date</b>{formatShortDate(preview.value.date)}</span>
              <span className="chip"><b>Time</b>{preview.value.start}–{preview.value.end}</span>
              <span className="chip"><b>Duration</b>{formatDuration(dur(preview.value))}</span>
              <span className="chip"><b>Title</b>{preview.value.title}</span>
              {preview.value.details && <span className="chip"><b>Details</b>{preview.value.details}</span>}
              {preview.value.ticket && <span className="chip"><b>Ticket</b>{preview.value.ticket}</span>}
            </>
          )}
        </div>
        {preview && preview.notes.length > 0 && (
          <p className="notes muted" data-testid="preview-notes">{preview.notes.join(" · ")}</p>
        )}
        {submitError && <p className="error" data-testid="submit-error">{submitError}</p>}
        {!fullTab && flash && <p className="flash" data-testid="flash">{flash}</p>}
      </form>

      {loadError && <p className="error banner">{loadError}</p>}

      {tab === "keyflow" ? (
        <Tasks mode="keyflow" data={keyflow} loading={keyflowLoading} onRefresh={() => loadKeyflow(true)}
          onLog={(t) => logTodo({ title: t.summary.replace(/s+-s+/g, " – ").replace(/[()]/g, "").trim() || t.key, jiraIssue: t.key })} />
      ) : tab === "tasks" ? (
        <Tasks data={tasks} loading={tasksLoading} onRefresh={() => loadTasks(true)}
          // " - " and parentheses split a work-log prompt, so soften them in the ticket's title.
          onLog={(t) => logTodo({ title: t.summary.replace(/\s+-\s+/g, " – ").replace(/[()]/g, "").trim() || t.key, jiraIssue: t.key })} />
      ) : tab === "review" ? (
        <Reviews data={reviews} onChanged={loadReviews} onFlash={setFlash} notify={notifyPerm} onEnableNotify={enableNotifications}
          onLog={(r) => logTodo({ title: "Code review", jiraIssue: r.issue })} />
      ) : tab === "todo" ? (
        <Todos todos={todos} today={todayYmd} onChanged={loadTodos} onLog={logTodo} onFlash={setFlash} jiraBase={jiraBase} />
      ) : tab === "calendar" ? (
        <main className="cal-layout">
          <section className="calendar" aria-label="Calendar">
            <div className="cal-head">
              <div className="cal-nav">
                <button aria-label="Previous month" data-testid="prev-month"
                  onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
                <button aria-label="Next month" data-testid="next-month"
                  onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
                <button onClick={() => goTo(todayYmd)}>Today</button>
              </div>
              <h2 data-testid="month-label">
                {month.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
              </h2>
              <span className="muted">
                {count(monthEntries.length)} · {formatDuration(sumMins(monthEntries))}
              </span>
            </div>
            <div className="grid weekdays">
              {WEEKDAYS.map((w) => <div key={w}>{w}</div>)}
            </div>
            <div className="grid days">
              {cells.map((c) => {
                const list = byDate.get(c.ymd) ?? [];
                const due = dueByDate.get(c.ymd) ?? [];
                const cls = [
                  "day",
                  c.inMonth ? "" : "out",
                  c.ymd === todayYmd ? "today" : "",
                  c.ymd === selected ? "sel" : "",
                ].join(" ");
                return (
                  <button key={c.ymd} className={cls} onClick={() => setSelected(c.ymd)}
                    data-testid={`day-${c.ymd}`} aria-label={formatLongDate(c.ymd)} aria-pressed={c.ymd === selected}>
                    <span className="day-top">
                      <span className="num">{c.day}</span>
                      {list.length > 0 && <span className="hours">{formatDuration(sumMins(list))}</span>}
                    </span>
                    {list.slice(0, 3).map((e) => (
                      <span key={e.id} className="pill" title={`${e.start}–${e.end} ${e.title}`}>
                        <span className="pill-time">{e.start}</span> {e.title}
                      </span>
                    ))}
                    {list.length > 3 && <span className="more">+{list.length - 3} more</span>}
                    {due.length > 0 && (
                      <span className={`due-dot ${c.ymd < todayYmd ? "overdue" : ""}`}
                        title={due.map((t) => t.title).join("\n")}>
                        ☐ {due.length} due
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <aside className="agenda" aria-label="Selected day" data-testid="agenda">
            <h2>{formatLongDate(selected)}</h2>
            <p className="muted">
              {dayEntries.length ? `${count(dayEntries.length)} · ${formatDuration(sumMins(dayEntries))}` : "Nothing logged"}
            </p>
            {loading && <p className="muted">Loading…</p>}
            <ul className="entries">
              {dayEntries.map((e) => (
                <EntryCard key={e.id} entry={e} {...cardProps} />
              ))}
            </ul>
            {!loading && !dayEntries.length && (
              <button className="ghost" onClick={() => {
                setPrompt(`${formatShortDate(selected)} - `);
                document.getElementById("prompt")?.focus();
              }}>+ Log something on this day</button>
            )}
            {(dueByDate.get(selected) ?? []).length > 0 && (
              <div className="agenda-todos" data-testid="agenda-todos">
                <h3>To-do due</h3>
                <ul>
                  {(dueByDate.get(selected) ?? []).map((t) => {
                    const dl = dueLabel(t.due!, todayYmd);
                    return (
                      <li key={t.id}>
                        <input type="checkbox" aria-label={`Mark "${t.title}" done`} onChange={async () => {
                          await fetch(`/api/todos/${t.id}`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ done: true }),
                          });
                          await loadTodos();
                        }} />
                        <span className="todo-title">{t.title}</span>
                        {dl.tone === "overdue" && <span className="due overdue">{dl.text}</span>}
                        <button className="link" onClick={() => logTodo(t)}>Log time</button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </aside>
        </main>
      ) : (
        <main className="list-view">
          <div className="list-head">
            <input type="search" placeholder="Search title, details, ticket or date…" value={query}
              onChange={(e) => setQuery(e.target.value)} data-testid="search" />
            <span className="muted" data-testid="list-summary">
              {count(filtered.list.length)} · {formatDuration(sumMins(filtered.list))}
            </span>
          </div>
          {!filtered.groups.length && <p className="muted empty">{query ? "No matches." : "No entries yet."}</p>}
          {filtered.groups.map(([date, list]) => (
            <section key={date} className="group">
              <h3>
                <button className="link" onClick={() => { goTo(date); setTab("calendar"); }}>
                  {formatLongDate(date)}
                </button>
                <span className="muted"> · {formatDuration(sumMins(list))}</span>
              </h3>
              <ul className="entries">
                {list.map((e) => <EntryCard key={e.id} entry={e} {...cardProps} />)}
              </ul>
            </section>
          ))}
        </main>
      )}
    </div>
  );
}

const JIRA_LABEL: Record<Exclude<JiraStatus, "none">, string> = {
  synced: "✓ Logged in Jira", pending: "Not synced to Jira yet", error: "⚠ Jira sync failed",
};

function EntryCard({ entry, onEdit, onDelete, onRetry, jiraBase, syncing }: {
  entry: Entry; onEdit: (e: Entry) => void; onDelete: (e: Entry) => void; onRetry: (e: Entry) => void;
  jiraBase?: string; syncing: boolean;
}) {
  return (
    <li className="entry" data-testid="entry">
      <div className="entry-time">
        <span>{entry.start}–{entry.end}</span>
        <span className="muted">{formatDuration(dur(entry))}</span>
      </div>
      <div className="entry-body">
        <div className="entry-title">{entry.title}</div>
        {entry.details && <div className="entry-details">{entry.details}</div>}
        {entry.ticket && <TicketLink ticket={entry.ticket} jiraBase={jiraBase} />}
        {entry.jiraStatus !== "none" && (
          <span className={`jira-badge ${entry.jiraStatus}`} data-testid="jira-badge"
            title={entry.jiraError ?? (entry.jiraIssue ? `Worklog on ${entry.jiraIssue}` : undefined)}>
            {JIRA_LABEL[entry.jiraStatus]}
          </span>
        )}
      </div>
      <div className="entry-actions">
        {(entry.jiraStatus === "error" || entry.jiraStatus === "pending") && (
          <button onClick={() => onRetry(entry)} disabled={syncing} aria-label={`Sync ${entry.title} to Jira`}>
            {entry.jiraStatus === "error" ? "Retry Jira" : "Sync to Jira"}
          </button>
        )}
        <button onClick={() => onEdit(entry)} aria-label={`Edit ${entry.title}`}>Edit</button>
        <button className="danger" onClick={() => onDelete(entry)} aria-label={`Delete ${entry.title}`}>Delete</button>
      </div>
    </li>
  );
}
