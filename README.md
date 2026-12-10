# ErrorPulse

**Self-hosted error monitoring and crash analytics for Node.js / Express applications.**

ErrorPulse captures exceptions from your backend, groups identical crashes into a single
issue using a fingerprint hash, stores every individual occurrence, and streams updates to a
real-time React dashboard where developers can triage issues as `UNRESOLVED`, `IN_PROGRESS`,
or `RESOLVED`.

Think of it as a lightweight, self-hosted alternative to Sentry for small teams.

> Repository: <https://github.com/CodeShaman-08/ERRORPULSE>

---

## Table of contents

- [How it works](#how-it-works)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [SDK integration](#sdk-integration)
- [Jira integration](#jira-integration)
- [API reference](#api-reference)
- [How error grouping works](#how-error-grouping-works)
- [Real-time events](#real-time-events)
- [Data model](#data-model)
- [Security notes](#security-notes)
- [Known limitations](#known-limitations)
- [License](#license)

---

## How it works

```
  Your Express app                     ErrorPulse backend                     Dashboard
 ┌──────────────────┐   POST /ingest   ┌────────────────────┐   Socket.IO   ┌───────────────┐
 │  ErrorPulse SDK  │ ───────────────► │  Ingest Controller │ ────────────► │  React + Vite │
 │  (SDK/index.js)  │   x-api-key      │        │           │  live events  │   (frontend)  │
 └──────────────────┘                  │        ▼           │               └───────────────┘
                                       │  fingerprint hash  │                       ▲
                                       │        │           │                       │
                                       │        ▼           │      REST polling     │
                                       │  ┌───────────┐     │ ──────────────────────┘
                                       │  │  MongoDB  │     │
                                       │  │ issues +  │     │
                                       │  │  events   │     │
                                       │  └───────────┘     │
                                       └────────────────────┘
```

1. **Capture** – the SDK installs `uncaughtException` / `unhandledRejection` handlers and
   exposes an Express error middleware. It filters noisy errors locally (e.g. `401`, `404`,
   "jwt expired") so nothing is sent over the network.
2. **Ingest** – `POST /api/v1/ingest` validates the project API key, computes a fingerprint,
   and performs one atomic MongoDB upsert that increments the issue counter and refreshes its
   metadata, then writes a detailed `ErrorEvent` record.
3. **Notify** – the ingest controller emits `new_error_event` / `issue_updated` to the
   `developers-room` Socket.IO room.
4. **Triage** – the dashboard lists issues, shows full stack traces and the last 50
   occurrences, and lets you change status; status changes are broadcast to every connected
   developer in real time.

---

## Features

- **Automatic exception capture** via SDK global handlers and Express middleware
- **Smart local filtering** – ignore by HTTP status code, message pattern (string/regex), or a
  custom `beforeSend` callback; ignored errors never hit the network
- **Fingerprint-based grouping** – identical crashes collapse into one issue with a counter,
  first-seen and last-seen timestamps
- **Per-occurrence event log** – route, HTTP method, request headers, and user context for each
  crash (last 50 shown in the UI)
- **Project / branch API keys** – each app (branch) gets its own `ep_…` key
- **Real-time dashboard** – Socket.IO pushes new errors and status changes instantly
- **Analytics** – totals by status, total crash events, and top 5 failing routes
- **Search and status filters** in the dashboard, with paginated issue listing in the API
- **Developer assignment + Jira sync** – assign an issue to a developer in the dashboard and
  ErrorPulse creates/updates a Jira ticket for them automatically
- **Plain, fast dashboard** – a light internal-tool UI with loading and empty states, error
  banners, keyboard `Esc` to close the issue drawer, and one-click stack-trace copy

---

## Tech stack

| Layer     | Technology                                                     |
| --------- | -------------------------------------------------------------- |
| Backend   | Node.js, Express 5, Mongoose 9, Socket.IO 4                    |
| Database  | MongoDB (Atlas or local)                                       |
| SDK       | Node.js, Axios                                                 |
| Frontend  | React 19, Vite 8, Axios, Socket.IO client, lucide-react, CSS   |

---

## Project structure

```
errorpulse/
├── server.js                     # HTTP + Socket.IO server entry point
├── src/
│   ├── app.js                    # Express app, route mounting, health check
│   ├── config/
│   │   ├── db.js                 # MongoDB connection
│   │   └── jira.js               # Jira env configuration
│   ├── controllers/
│   │   ├── ingestController.js   # Error ingestion + grouping
│   │   ├── issueController.js    # List / detail / status / assignment
│   │   ├── branchController.js   # Project registration + API keys
│   │   ├── developerController.js# Developers + Jira account IDs
│   │   └── analyticsController.js# Dashboard stats + top routes
│   ├── models/
│   │   ├── issue.model.js        # Grouped issue + assignee/Jira state
│   │   ├── errorevent.model.js   # Single occurrence
│   │   ├── branch.model.js       # App/project + API key + Jira routing
│   │   └── developer.model.js    # Assignable developer
│   ├── services/
│   │   ├── jiraService.js        # Jira REST client + ADF builders
│   │   └── jiraSyncService.js    # Durable outbox worker with retries
│   ├── routes/                   # Express routers
│   └── utils/fingerprint.js      # MD5 fingerprint generator
├── SDK/index.js                  # Client SDK for Node/Express apps
├── test/jiraService.test.js      # Jira client + ADF tests (`npm test`)
└── frontend/                     # React dashboard (Vite)
```

---

## Getting started

### Prerequisites

- Node.js 18+ (tested on Node 22)
- A MongoDB instance (local or MongoDB Atlas)

### 1. Backend

```bash
# from the project root
npm install
cp .env.example .env      # Windows: copy .env.example .env
```

Edit `.env`:

```env
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>/errorpulse
PORT=2000

# Optional — enable Jira assignment
JIRA_BASE_URL=https://your-domain.atlassian.net
JIRA_EMAIL=you@company.com
JIRA_API_TOKEN=your-api-token
JIRA_AUTH_TYPE=basic
JIRA_PROJECT_KEY=ENG
JIRA_ISSUE_TYPE=Bug
```

Then start the API:

```bash
npm run dev     # nodemon, auto-restarts
# or
npm start
```

Check it is alive: <http://localhost:2000/health> → `{"status":"OK"}`

> If you use MongoDB Atlas, add your current IP under **Network Access** in the Atlas console,
> otherwise the connection will time out and the process exits.

### 2. Register your first project (branch)

```bash
curl -X POST http://localhost:2000/api/v1/branches \
  -H "Content-Type: application/json" \
  -d '{"branchName":"my-api","environment":"production"}'
```

The response contains the generated `apiKey` (`ep_…`). Use it in the SDK.

### 3. Frontend dashboard

```bash
cd frontend
npm install
npm run dev
```

Open the printed URL (usually <http://localhost:5173>). The dashboard expects the API on
`http://localhost:2000`; override with `VITE_API_URL` / `VITE_SOCKET_URL` in
`frontend/.env` if needed.

---

## SDK integration

```js
import express from 'express';
import ErrorPulse from './SDK/index.js';

const app = express();

const pulse = ErrorPulse.init({
  apiKey: 'ep_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  serverUrl: 'http://localhost:2000',
  environment: 'production',

  // Optional: noise filtering (defaults shown)
  ignoreStatus: [400, 401, 403, 404],
  ignoreErrors: [/jwt expired/i, /invalid credentials/i, /unauthorized/i],

  // Optional: mutate or drop payloads before sending
  beforeSend: (payload, error) => {
    if (payload.route === '/health') return null; // null = do not send
    return payload;
  },
});

// Report errors from Express route handlers
app.use(pulse.expressErrorHandler());

app.get('/boom', (req, res) => {
  throw new Error('Something exploded');
});

app.listen(3001);
```

`uncaughtException` and `unhandledRejection` are captured automatically once an API key is
provided. You can also report manually:

```js
await pulse.captureException(new Error('Manual report'), {
  route: '/checkout',
  httpMethod: 'POST',
  userContext: { id: 'user_123' },
});
```

---

## Jira integration

ErrorPulse can push an issue into Jira **the moment a developer assigns it in the dashboard**.
Assignment is a manual action, so Jira is only touched when you choose an owner.

### How it works

1. A developer opens an issue and picks an assignee.
2. `PATCH /api/v1/issues/:id/assignee` writes the assignee and queues a Jira sync.
3. A durable, database-backed worker calls Jira:
   - **First assignment** → creates a Jira issue, assigns it to the developer, and stores the
     ticket key/URL on the ErrorPulse issue.
   - **Re-assignment** → updates the existing Jira ticket's assignee instead of creating a
     duplicate.
4. The dashboard shows the Jira key, a link, and the sync status (`Syncing`, `Synced`,
   `Failed` with a Retry button).

The worker is intentionally asynchronous: a slow or unavailable Jira never blocks error
ingestion or dashboard requests. State lives in MongoDB, so retries survive restarts. Failed
jobs retry with exponential backoff up to `JIRA_MAX_ATTEMPTS` (default 5), and atomic claims
prevent two workers from creating duplicate tickets.

### 1. Configure credentials

```env
JIRA_BASE_URL=https://your-domain.atlassian.net   # Jira Server: https://jira.company.com
JIRA_EMAIL=you@company.com
JIRA_API_TOKEN=your-api-token
JIRA_AUTH_TYPE=basic                               # bearer for Jira Server personal access tokens
JIRA_API_VERSION=3                                 # 2 for Jira Server/Data Center
JIRA_PROJECT_KEY=ENG                               # fallback if a branch has no project key
JIRA_ISSUE_TYPE=Bug
JIRA_SYNC_INTERVAL_MS=15000
JIRA_MAX_ATTEMPTS=5
```

For Jira Cloud, create an API token at <https://id.atlassian.com/manage-profile/security/api-tokens>.
For Jira Server/Data Center, set `JIRA_API_VERSION=2` and either use `JIRA_AUTH_TYPE=basic`
with username + password, or `JIRA_AUTH_TYPE=bearer` with a personal access token.

### 2. Route a project to a Jira project (optional)

```bash
curl -X POST http://localhost:2000/api/v1/branches \
  -H "Content-Type: application/json" \
  -d '{"branchName":"my-api","environment":"production","jiraProjectKey":"ENG","jiraIssueType":"Bug"}'
```

You can also update an existing branch:

```bash
curl -X PATCH http://localhost:2000/api/v1/branches/<branchId> \
  -H "Content-Type: application/json" \
  -d '{"jiraProjectKey":"ENG"}'
```

If a branch has no project key, `JIRA_PROJECT_KEY` is used.

### 3. Add developers

```bash
curl -X POST http://localhost:2000/api/v1/developers \
  -H "Content-Type: application/json" \
  -d '{"name":"Ada Lovelace","email":"ada@company.com","jiraAccountId":"5b10ac8d82e05b22cc7d4ef5"}'
```

`jiraAccountId` is required for Jira Cloud assignment. Find it in Jira under your profile →
**Account settings**, or via `GET /rest/api/3/users/search`. Jira Server/Data Center uses the
username instead.

### 4. Assign an issue

Use the **Assigned developer** dropdown in the issue drawer, or:

```bash
curl -X PATCH http://localhost:2000/api/v1/issues/<issueId>/assignee \
  -H "Content-Type: application/json" \
  -d '{"assigneeId":"<developerId>"}'
```

Send `{ "assigneeId": null }` to unassign. If a sync fails, retry it with:

```bash
curl -X POST http://localhost:2000/api/v1/issues/<issueId>/jira/retry
```

> Jira Cloud API v3 requires rich-text descriptions in Atlassian Document Format (ADF);
> ErrorPulse builds that automatically and includes the route, occurrence count, timestamps,
> stack trace, and a link back to the dashboard. Jira Server uses plain text (`JIRA_API_VERSION=2`).

---

## API reference

Base URL: `http://localhost:2000/api/v1`

| Method  | Endpoint                  | Description                                              |
| ------- | ------------------------- | -------------------------------------------------------- |
| `POST`  | `/ingest`                 | Ingest an error. Requires `x-api-key` header.            |
| `GET`   | `/issues`                 | List issues. Query: `status`, `page`, `limit` (default 20). |
| `GET`   | `/issues/:id`             | Issue detail + 50 most recent events.                    |
| `PATCH` | `/issues/:id/status`      | Body `{ "status": "UNRESOLVED" \| "IN_PROGRESS" \| "RESOLVED" }` |
| `PATCH` | `/issues/:id/assignee`    | Body `{ "assigneeId": "<developerId>" \| null }` → syncs to Jira. |
| `POST`  | `/issues/:id/jira/retry`  | Retry a failed Jira sync.                                |
| `GET`   | `/branches`               | List registered apps (includes API keys).                |
| `POST`  | `/branches`               | Body `{ "branchName", "environment", "jiraProjectKey", "jiraIssueType" }` → creates API key. |
| `PATCH` | `/branches/:id`           | Update branch settings (environment, Jira project routing). |
| `GET`   | `/developers`             | List assignable developers.                              |
| `POST`  | `/developers`             | Body `{ "name", "email", "jiraAccountId" }`.             |
| `PATCH` | `/developers/:id`         | Update a developer.                                      |
| `DELETE`| `/developers/:id`         | Remove a developer and unassign their issues.            |
| `GET`   | `/analytics/stats`        | Total / unresolved / in-progress / resolved / events.    |
| `GET`   | `/analytics/top-routes`   | Top 5 routes by crash count.                             |
| `GET`   | `/health`                 | Liveness probe (outside `/api/v1`).                      |

### Ingest payload

```json
{
  "message": "Cannot read properties of undefined (reading 'id')",
  "stack": "TypeError: ...\n    at handler (/app/routes/user.js:12:5)",
  "environment": "production",
  "route": "/api/users/42",
  "httpMethod": "GET",
  "headers": { "user-agent": "..." },
  "userContext": { "id": "user_123" },
  "timestamp": "2026-01-01T12:00:00.000Z"
}
```

---

## How error grouping works

`src/utils/fingerprint.js` builds an MD5 hash from:

1. the lower-cased, trimmed error message, and
2. the **first stack frame** with line/column numbers stripped.

This means the same bug keeps the same fingerprint even if code shifts a few lines, while
different messages or different call sites stay separate. The fingerprint is `unique` in the
`issue` collection, so the ingest upsert is atomic and race-safe.

---

## Real-time events

The server joins every socket to the `developers-room` room.

| Event                  | Emitted when                       | Payload                                            |
| ---------------------- | ---------------------------------- | -------------------------------------------------- |
| `new_error_event`      | First occurrence of an issue       | `{ issueId, title, count, status, lastSeen, … }`   |
| `issue_updated`        | A repeat occurrence                | Same shape                                         |
| `issue_status_changed` | Status updated (REST or socket)    | `{ issueId, status }`                              |
| `issue_assigned`       | Assignee changed                   | `{ issueId, assigneeId, jiraSyncStatus }`          |
| `issue_jira_synced`    | Jira create/update finished        | `{ issueId, jiraSyncStatus, jiraIssueKey, … }`     |

The dashboard listens for all of these: issue events trigger a refetch, while assignment and
Jira events patch the affected issue in place so the drawer stays open and up to date.

---

## Data model

**branch** – `branchName`, `apiKey` (unique), `environment` (`development` / `staging` /
`production`), `jiraProjectKey`, `jiraIssueType`

**developer** – `name`, `email` (unique), `jiraAccountId` (Jira Cloud account ID or Jira Server
username)

**issue** – `fingerprint` (unique), `branchId`, `title`, `stackTrace`, `count`, `status`,
`firstSeen`, `lastSeen`, `assigneeId`, `jiraIssueKey`, `jiraIssueUrl`, `jiraSyncStatus`,
`jiraSyncAttempts`, `jiraNextAttemptAt`, `jiraLastError`, `jiraSyncedAt`, timestamps

**errorevent** – `issueId`, `branchId`, `route`, `httpMethod`, `headers`, `userContext`,
timestamps

---

## Security notes

- **Never commit `.env`.** This repository ships `.env.example` only; `.env` is git-ignored.
- `POST /branches` and all dashboard endpoints are **unauthenticated** – they are meant for a
  trusted internal network or a private deployment. Add auth before exposing them publicly.
- `GET /branches` returns API keys; treat that endpoint as sensitive.
- CORS is currently open (`cors()` / `origin: '*'`). Restrict it for production.
- The ingest endpoint accepts client-supplied headers and user context. Redact secrets in the
  SDK's `beforeSend` before sending.
- Jira credentials are read from environment variables only; `JIRA_API_TOKEN` is never stored
  or returned by the API. The developer/assignment endpoints are also unauthenticated — protect
  them before exposing the dashboard publicly.
- If a database password was ever shared or committed, rotate it in MongoDB Atlas.

### Production checklist

- [ ] Rotate the MongoDB password and store `MONGO_URI` in a secret manager
- [ ] Restrict CORS to your dashboard origin
- [ ] Put the API behind HTTPS and add authentication / rate limiting
- [ ] Set `NODE_ENV=production` and use `npm start`
- [ ] Build the dashboard with `npm run build` and serve `frontend/dist`

---

## Known limitations

- No authentication or multi-tenancy yet; one deployment = one team.
- The dashboard loads the first 20 issues (the API default) and filters/searches them in the
  browser; pagination controls are not wired into the UI yet.
- No retention policy: `errorevent` documents grow forever, so add a TTL index for production.
- `issue.status` is reset to `UNRESOLVED` whenever a new occurrence arrives, so a resolved
  issue reopens automatically if it happens again.
- Tests currently cover the Jira client and ADF builders; API/database and dashboard tests are
  still missing.
- The Jira outbox is in-process and database-backed. Running multiple API instances is safe
  (atomic claims prevent duplicate tickets), but a dedicated queue is a better fit at scale.

---

## License

ISC
