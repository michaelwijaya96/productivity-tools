"use client";

import { useState } from "react";

// Mirrors ReviewItem in lib/jira.ts (kept local so no server code is bundled into the browser).
export type ReviewItem = {
  id: number;
  issue: string;
  summary: string;
  assignee: string | null;
  state: "pending" | "approved" | "rejected" | "gone" | "skipped";
  reason: string | null;
  enteredAt: string;
  decidedAt: string | null;
};

export type ReviewData = {
  configured: boolean;
  base?: string;
  everyMinutes?: number;
  targets?: { approve: string; reject: string };
  last?: { at: string; found: number; added: string[]; error?: string } | null;
  items: ReviewItem[];
};

function ago(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d > 1 ? "s" : ""} ago`;
}

const STATE_LABEL: Record<Exclude<ReviewItem["state"], "pending">, string> = {
  approved: "✓ Approved",
  rejected: "✗ Changes requested",
  gone: "Moved in Jira",
  skipped: "Not mine",
};

type Body =
  | { decision: "approve" }
  | { decision: "reject"; reason: string }
  | { decision: "skip" }
  | { decision: "unskip" };

export default function Reviews({ data, onChanged, onFlash, onLog, notify, onEnableNotify }: {
  data: ReviewData;
  onChanged: () => Promise<void>;
  onFlash: (msg: string) => void;
  onLog: (item: ReviewItem) => void;
  notify?: NotificationPermission | "unsupported";
  onEnableNotify?: () => void;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<{ id: number; msg: string } | null>(null);
  const [checking, setChecking] = useState(false);

  if (!data.configured) {
    return (
      <main className="review-view" data-testid="review-view">
        <p className="muted empty">
          Connect Jira to see tickets waiting for your review: set <code>JIRA_BASE_URL</code> and your credentials in{" "}
          <code>.env</code> (see the README).
        </p>
      </main>
    );
  }

  const targets = data.targets ?? { approve: "Staging Preparation", reject: "Development" };
  const pending = data.items.filter((i) => i.state === "pending");
  const decided = data.items.filter((i) => i.state !== "pending");
  const link = (key: string) => (data.base ? `${data.base}/browse/${key}` : undefined);

  async function decide(item: ReviewItem, body: Body) {
    setBusy(item.id);
    setError(null);
    try {
      const res = await fetch(`/api/jira/reviews/${item.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error ?? `HTTP ${res.status}`);
      setRejecting(null);
      setReason("");
      onFlash({
        approve: `${item.issue} approved · moved to ${out.status}`,
        reject: `${item.issue} sent back to ${out.status} · reason commented in Jira`,
        skip: `${item.issue} marked not yours · left in Code Review for someone else`,
        unskip: `${item.issue} is back on your list`,
      }[body.decision]);
      await onChanged();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (body.decision === "unskip") onFlash(msg); // Recent rows have no error slot
      else setError({ id: item.id, msg });
    } finally {
      setBusy(null);
    }
  }

  function approve(item: ReviewItem) {
    if (!window.confirm(`Approve ${item.issue} and move it to "${targets.approve}" in Jira?`)) return;
    decide(item, { decision: "approve" });
  }

  async function checkNow() {
    setChecking(true);
    try {
      const res = await fetch("/api/jira/reviews", { method: "POST" });
      const out = await res.json().catch(() => ({}));
      if (out.error) onFlash(`Jira check failed: ${out.error}`);
      else onFlash(out.added?.length ? `New in review: ${out.added.join(", ")}` : "No new tickets in review");
      await onChanged();
    } catch (e) {
      onFlash(`Jira check failed (${String(e)})`);
    } finally {
      setChecking(false);
    }
  }

  return (
    <main className="review-view" data-testid="review-view">
      <div className="todo-bar">
        <p className="muted review-status">
          {data.last?.error
            ? <span className="error" title={data.last.error}>⚠ Last Jira check failed: {data.last.error}</span>
            : <>Tickets others move to <b>Code Review</b> appear here{data.everyMinutes ? ` (checked every ${data.everyMinutes} min)` : ""}.</>}
        </p>
        <span className="review-tools">
        {notify === "default" && onEnableNotify && (
          <button className="link" onClick={onEnableNotify} data-testid="review-notify"
            title="Get a desktop notification when a ticket needs your review, even while another tab is open">
            🔔 Turn on notifications
          </button>
        )}
        {notify === "denied" && <span className="muted review-status" title="Allow notifications for this site in the browser's site settings">🔕 Notifications blocked</span>}
        <button className="link" onClick={checkNow} disabled={checking} data-testid="review-check">
          {checking ? "Checking Jira…" : "Check Jira now"}
        </button>
        </span>
      </div>

      {!pending.length && <p className="muted empty" data-testid="review-empty">Nothing waiting for your review.</p>}

      <ul className="reviews">
        {pending.map((item) => (
          <li key={item.id} className="review-card" data-testid="review-item">
            <div className="review-head">
              <a className="ticket" href={link(item.issue)} target="_blank" rel="noreferrer" title={`Open ${item.issue} in Jira`}>
                {item.issue}
              </a>
              <span className="review-summary">{item.summary || <span className="muted">(no summary)</span>}</span>
            </div>
            <p className="muted review-meta">
              {item.assignee ?? "Unassigned"} · in review since {ago(item.enteredAt)}
            </p>

            {rejecting === item.id ? (
              <form className="reject-form" onSubmit={(e) => { e.preventDefault(); decide(item, { decision: "reject", reason }); }}>
                <label htmlFor={`reason-${item.id}`}>
                  Why are you sending {item.issue} back? This is posted as a comment in Jira.
                </label>
                <textarea id={`reason-${item.id}`} data-testid="reject-reason" autoFocus rows={3} value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape") { setRejecting(null); setReason(""); } }}
                  placeholder="e.g. Missing tests for null credit source; please handle the empty case in CreditsService." />
                <div className="review-actions">
                  <button type="submit" className="danger" disabled={!reason.trim() || busy === item.id} data-testid="reject-submit">
                    {busy === item.id ? "Sending…" : `Comment & move to ${targets.reject}`}
                  </button>
                  <button type="button" onClick={() => { setRejecting(null); setReason(""); }}>Cancel</button>
                </div>
              </form>
            ) : (
              <div className="review-actions">
                <button className="primary" onClick={() => approve(item)} disabled={busy === item.id} data-testid="review-approve"
                  title={`Move to ${targets.approve}`}>
                  {busy === item.id ? "Moving…" : "Approve"}
                </button>
                <button className="danger" onClick={() => { setRejecting(item.id); setReason(""); setError(null); }}
                  disabled={busy === item.id} data-testid="review-reject" title={`Comment the reason, then move to ${targets.reject}`}>
                  Reject
                </button>
                <button onClick={() => decide(item, { decision: "skip" })} disabled={busy === item.id} data-testid="review-skip"
                  title="Not your review: remove it from your list. Nothing changes in Jira; it stays in Code Review for someone else.">
                  Not mine
                </button>
                <button onClick={() => onLog(item)} title="Log the time you spent reviewing on this ticket">Log time</button>
              </div>
            )}
            {error?.id === item.id && <p className="error" data-testid="review-error">{error.msg}</p>}
          </li>
        ))}
      </ul>

      {decided.length > 0 && (
        <>
          <h3 className="review-recent-title">Recent</h3>
          <ul className="reviews recent">
            {decided.map((item) => (
              <li key={item.id} className={`review-done ${item.state}`} data-testid="review-done">
                <a className="ticket" href={link(item.issue)} target="_blank" rel="noreferrer">{item.issue}</a>
                <span className="review-summary">{item.summary}</span>
                <span className={`review-state ${item.state}`}>{STATE_LABEL[item.state as keyof typeof STATE_LABEL]}</span>
                {item.decidedAt && <span className="muted">{ago(item.decidedAt)}</span>}
                {item.state === "skipped" && (
                  <button className="link" onClick={() => decide(item, { decision: "unskip" })} disabled={busy === item.id}
                    data-testid="review-unskip" title="Put it back on your list">Undo</button>
                )}
                {item.reason && <p className="muted review-reason">“{item.reason}”</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
