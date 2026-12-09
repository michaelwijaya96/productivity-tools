# productivity-tools

**Work Log**: record your work with time. Type a one-line prompt and see everything you've done on a calendar.

```
30 Nov 2026 - 10:00 to 11:30 - Confirming Vini Raphael Question (credits source become null) - CRD-123
└── date ──┘ └── time ──────┘ └── title ─────────────────────┘ └── details ────────────────┘ └ ticket ┘
```

That's the tidy form, but you don't have to be tidy. These all work:

```
30 nov 2026 10:00 ot 11;30 Confirming Vini question CRD-12     typos, no separators
30 Novmber 2026 - 1000 to 1130 - Confirming question           misspelled month, 24h digits
yday from half 2 till 4pm pairing w/ Ana on export bug         "yday", "half 2" = 14:30
fixed the credits null bug 1-2:30pm today (Vini's report) CRD-77
10:00 for 90 minutes - 30 Nov 2026 - Planning                  duration, any order
last friday 9am for 45 mins standup and sprint planning        → local AI
this morning 9 to 10.30 reviewd PR for payment retries #431    → local AI
```

- **Date**: `30 Nov 2026`, `30th of November`, `Nov 30`, `2026-11-30`, `30/11/2026`, `today`/`yday`/`tmr`. Typos in month names are fixed. If you leave the date out, it defaults to today.
- **Time**: `10:00 to 11:30`, `10-11:30`, `2pm-3:15pm`, `1000 to 1130`, `10:00 11:30`, `half 2 till 4`, `quarter to 10`, `10:00 for 90 minutes`. A bare `3 to 5` is read as the afternoon, with a note saying so.
- **Details** (optional): text in `( … )`
- **Ticket** (optional): the last ` - ` segment, or a trailing `ABC-123`, `#42` or URL

### How messy prompts are understood

1. **Rules (instant, in the browser).** They handle everything above except the "→ local AI" lines. Any guess is shown as a note under the preview, for example *Read “Novmber” as November*.
2. **Local AI (about 2 s).** If the rules fail, or leftover words like "this morning" or "last friday" suggest they misread something, the prompt goes to **qwen2.5:3b**. The model runs in Docker through Ollama, so nothing leaves your machine. It only decides the date and times and quotes the words it read them from. The title, details and ticket are then cut from *your own text*, so no word you typed is dropped or reworded. Anything the rules were sure about overrides the model.
3. **You confirm.** AI results get a **✨ AI** badge, and what you save is exactly what the preview showed. Real mistakes, such as an end time before the start, are reported instead of being guessed away.

The header shows the AI status (ready, offline, or model not downloaded). Without the AI, the app still works with rules only.

### To-do list

The **To-do** tab is a quick-add list. You can put a due date in the text: `Reply to Vini by tomorrow`, `Deploy hotfix - due 2 Dec`, `Plan sprint on Mon 7 Dec`. You can also pick one with the date field.

- Filter by Open, Done or All. Double-click a title to edit it.
- Open to-dos show on their due day in the calendar, and overdue ones are shown in red.
- **Log time** turns a to-do into a work-log prompt. The date and title are filled in, so you only type the time.

### Jira sync (log hours automatically)

If an entry's ticket is a Jira key (`CRD-123`) or a `…/browse/CRD-123` link, saving the entry logs the time as a **worklog** on that issue. The title and details become the worklog comment.

- **Edit** an entry and its worklog is updated. Change the ticket and the hours move to the new issue.
- **Delete** an entry and its worklog is removed.
- If Jira can't be reached, the entry is still saved and marked **⚠ Jira sync failed** (hover to see why), with a **Retry Jira** button.
- **Sync N pending to Jira** in the header pushes entries that were never synced, such as ones logged before you set this up.
- Tickets that aren't Jira keys (`#431`, GitHub links, free text) are never sent.

**Review tab.** Every minute the app asks Jira for tickets in **Code Review** that someone else owns, and lists each new one on the **Review** tab (the tab shows how many are waiting). A ticket is listed once each time it enters review: if it goes back to development and returns, it is listed again.

- **Approve** moves the ticket to **Staging Preparation**.
- **Reject** asks for a reason, posts it on the ticket as a comment (`Code review: changes requested.` plus your reason), then moves the ticket to **Development**.
- **Not mine** takes it off your list without touching Jira: the ticket stays in Code Review for whoever owns the review. It shows as *Not mine* under **Recent** (with **Undo**), and is listed again only if it leaves review and comes back.
- **Log time** fills in the work log with the ticket's key, so your review time is logged on it.
- If someone moves the ticket out of review in Jira first, it leaves the list and shows as *Moved in Jira* under **Recent**.
- If Jira doesn't allow the move from the ticket's current status, nothing is changed and the card shows where it can go.

**Notifications.** While the app is open in any tab (even in the background), it notifies you of each new review: a desktop notification once you click **🔔 Turn on notifications** on the Review tab, a message in the app, and the waiting count in the browser tab's title, e.g. *(2) Work Log*. Clicking the notification opens the Review tab. Reviews already waiting when you first open the app don't notify.

**Check Jira now** (or `POST /api/jira/reviews`) checks right away. Set `JIRA_REVIEW_STATUS` if your column has a different name (for example `In Review`), `JIRA_APPROVE_STATUS` / `JIRA_REJECT_STATUS` if your target columns do, `JIRA_REVIEW_JQL` to use your own query, or `JIRA_REVIEW_POLL_MINUTES=0` to turn this off.

**My tasks tab.** Every Jira ticket assigned to you, grouped by its current status: in progress first, then to do, then anything finished in the last 14 days. It syncs when the page loads, when you open the tab, every 5 minutes, and on **Sync now**. Filter by Open / In progress / Done, or type a key or words from the title. **Log time** fills in the work log for that ticket. Nothing is stored: it is read from Jira each time (`GET /api/jira/tasks`). Set `JIRA_TASKS_DONE_DAYS` to change how far back finished tasks go, or `JIRA_TASKS_JQL` for your own query (for example only the current sprint).

**Replace in Jira.** Click **Replace in Jira…** in the header, pick a date range (it starts on the selected day) and click **Wipe Jira & re-log**. After you confirm, every worklog *you* logged in Jira on those days is deleted (never your teammates', and only in `JIRA_PROJECTS` if set), then each entry here in that range with a Jira ticket is logged again. Use it when Jira has drifted from your work log, for example after logging or editing time directly in Jira. The work log itself is not changed. If something fails, those entries show as pending with **Retry Jira** (`POST /api/jira/replace {from, to}`).

**Key flow tab.** Every Jira ticket labelled `key_flow`, in any project and assigned to anyone, grouped by status with who has it. Within each status, highest priority comes first, then the oldest created. Same filters, search (by key, title, status or assignee), **Sync now** and **Log time** as My tasks. Read live from Jira (`GET /api/jira/keyflow`). Set `JIRA_KEYFLOW_LABEL` to use another label.

Setup: `cp .env.example .env`, fill it in, then run `docker compose up -d`. The header then shows **Jira: your name**.

| Variable | |
|---|---|
| `JIRA_BASE_URL` | `https://your-team.atlassian.net` |
| `JIRA_EMAIL` + `JIRA_API_TOKEN` | Jira Cloud. [Create a token](https://id.atlassian.com/manage-profile/security/api-tokens) |
| `JIRA_PAT` | Jira Server / Data Center: personal access token (use this instead of email + token) |
| `JIRA_PROJECTS` | Optional, e.g. `CRD,OPS`: only sync these projects |
| `JIRA_TIMEZONE` | Optional, e.g. `Asia/Jakarta`. Defaults to your browser's time zone |

## Run

```bash
docker compose up -d --build          # dev mode, hot reload: edits on save appear in ~2–4s
docker compose run --rm ollama-pull   # first time only: download the AI model (~2 GB)
docker compose logs -f app            # watch compile output / errors
```

After you change `package.json`, run `docker compose up -d --build -V` to reinstall the dependencies inside the container.

| Service    | URL / port              |
|------------|-------------------------|
| App        | http://localhost:3005   |
| PostgreSQL | `localhost:5440` (user/pass/db: `worklog`) |
| Ollama     | `localhost:11440` (model `qwen2.5:3b`) |

All services use `restart: unless-stopped`, so after the first `up` they start again whenever Docker starts.

- **Ports:** `APP_PORT=3010 DB_PORT=5450 OLLAMA_PORT=11450 docker compose up -d`
- **Model:** `OLLAMA_MODEL=qwen2.5:1.5b docker compose up -d`, then run `ollama-pull`
- **No NVIDIA GPU:** `docker compose -f docker-compose.yml -f docker-compose.cpu.yml up -d`
- **Production build** (no hot reload): `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`

On a GTX 1650 (4 GB), the model runs fully on the GPU. The first AI parse after startup takes about 10 s while the model loads, and later ones take 1.5–2 s. The model stays loaded for 30 minutes after its last use.

## Tests

```bash
# Parser unit tests (50 cases of sloppy prompts)
docker run --rm -v "$PWD":/w -w /w node:22-alpine npm run test:unit

# End-to-end tests, recorded to video in e2e/test-results/*/video.webm
docker compose --profile e2e run --rm e2e
```

The e2e tests create their own tagged entries and delete them when they finish. Recorded runs:
[work log](docs/e2e-demo.mp4), [to-do](docs/e2e-todo.mp4), [messy prompts + local AI](docs/e2e-ai.mp4).
There is also a test that fails on any browser console error.

## API

| Method | Path                | Body                                                   |
|--------|---------------------|--------------------------------------------------------|
| GET    | `/api/entries`      | (none)                                                 |
| POST   | `/api/entries`      | `{ "prompt": "..." }` or `{ "prompt", "value": {date,start,end,title,details,ticket} }` |
| PUT    | `/api/entries/:id`  | same as POST                                           |
| DELETE | `/api/entries/:id`  | (none)                                                 |
| POST   | `/api/parse`        | `{ "prompt": "...", "today": "YYYY-MM-DD" }`, returns how it would be read (`source`: `rules`/`ai`) |
| GET    | `/api/parse`        | AI status                                              |
| GET    | `/api/todos`        | (none)                                                 |
| POST   | `/api/todos`        | `{ "title", "due"? }`                                  |
| PATCH  | `/api/todos/:id`    | any of `{ "title", "due", "done" }`                    |
| DELETE | `/api/todos/:id`    | (none)                                                 |
| GET    | `/api/health`       | (none)                                                 |
