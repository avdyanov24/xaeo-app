# HTTP API reference

All endpoints live under `/api` and speak JSON.

## Conventions

- **Requests:** bodies are JSON with `Content-Type: application/json`, up to 100 KB. An empty body is read as `{}`.
- **Responses:** JSON, `Cache-Control: no-store`. Every response carries an `X-Request-Id` header; quote it when reporting a problem.
- **Errors:** every error uses the same envelope:

  ```json
  { "error": { "code": "not_found", "message": "Not found." } }
  ```

  | Status | `code`                   | When                                               |
  | ------ | ------------------------ | -------------------------------------------------- |
  | 400    | `bad_request`            | The body is not valid JSON                         |
  | 401    | `unauthorized`           | No valid session, or wrong email or password       |
  | 403    | `forbidden`              | Signed in, but the role does not allow this        |
  | 404    | `not_found`              | No such endpoint or resource                       |
  | 405    | `method_not_allowed`     | The path exists for other methods (see `Allow`)    |
  | 409    | `conflict`               | The resource already exists                        |
  | 413    | `payload_too_large`      | The body is over the size limit                    |
  | 415    | `unsupported_media_type` | A body was sent without `application/json`         |
  | 422    | `validation_failed`      | Input failed validation; `issues` lists each field |
  | 429    | `too_many_requests`      | Too many failed sign-ins; see `Retry-After`        |
  | 500    | `internal_error`         | Unexpected server error                            |

## Endpoints

### `GET /api/health`

Liveness check, used by the Docker health check and CI.

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8

{ "status": "ok", "version": "1.0.0", "uptimeSeconds": 42 }
```

## Pages and static files

These routes return HTML and files rather than JSON. Errors on them still use the JSON error envelope.

### `GET /`

Redirects (`302`) to `/app` when signed in, otherwise to `/login`. Redirects are `Cache-Control: no-store`.

### `GET /app`

The agency web app: serves `src/web/app.html` to a signed-in user. The page is `Cache-Control: no-cache`, so a new version shows on the next navigation. Without a session it redirects to `/login?next=%2Fapp`, and the login page returns there afterwards.

### `GET /login`, `GET /signup`

Serve `login.html` and `signup.html` from `src/web`. A signed-in user is redirected to `/app` instead.

### `GET /report`

The white-label report page: serves `src/web/report.html`. The page reads its data from `GET /api/app/clients/:id/report` or `GET /api/app/reports/:id` and sends the browser to `/login` when those answer `401`, so the HTML itself needs no session. It carries the agency's brand, never Xaeo's.

### `GET /account`

The account page: serves `src/web/account.html`, where a signed-in person changes their password, signs out their other sessions and, as a workspace owner, downloads the workspace data. The page reads `GET /api/session` and sends the browser to `/login?next=%2Faccount` when that answers `401`, so the HTML itself needs no session.

### `GET /team`

The team page: serves `src/web/team.html`, which lists the members and, for an owner, the open invitations, an invite form and a remove button per member; a member can leave. It reads `GET /api/session` and `GET /api/app/team` and sends the browser to `/login?next=%2Fteam` when they answer `401`, so the HTML itself needs no session.

### `GET /admin`

The administrator page: serves `src/web/admin.html`, which lists the workspaces and accounts and has a form to invite an address into a workspace. It reads `GET /api/session` and sends the browser to `/login` when that answers `401` and to `/app` when the user is not an administrator, so the HTML itself needs no session. The data comes from the [administrator routes](#administrator), which check the role themselves.

### `GET /<path>` for files in `src/web`

Any other `GET` or `HEAD` request outside `/api` is looked up in `src/web`, so `/ui/js/main.js`, `/ds/tokens/colors.css` and `/assets/wordmark-48.webp` are the files at the same path in that folder.

| Behaviour    | Detail                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content type | From the file extension (`html`, `css`, `js`, `json`, `svg`, `png`, `webp`, `woff2`, ...).                                                                                                                          |
| Caching      | `.html` is `no-cache`; every other file is `public, max-age=300`.                                                                                                                                                   |
| Validators   | A weak `ETag` and `Last-Modified`. A matching `If-None-Match` returns `304`.                                                                                                                                        |
| `HEAD`       | Same headers, no body.                                                                                                                                                                                              |
| Not served   | Directories, dotfiles (any path segment starting with `.`), and anything that resolves outside `src/web`, including through encoded `..`, encoded slashes, backslashes, NUL bytes and symlinks. These return `404`. |

Other methods on a file path return `404`, and on a page route `405` with `Allow: GET`.

## Authentication

Signing up or in sets an `xaeo_session` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in production). The cookie lasts as long as the session, 14 days by default (`SESSION_TTL_DAYS`, 1 to 90). Browsers send it automatically; endpoints marked **signed in** return 401 without it, and also once the session has expired or the user has left the workspace.

The session body returned by these endpoints:

```json
{
  "user": { "id": 1, "email": "alex@brightline.example", "name": "Alex Morgan", "role": "user" },
  "workspace": { "id": 1, "name": "Brightline Digital", "role": "owner" }
}
```

`user.role` is `user` or `admin`; `workspace.role` is `owner` or `member`.

### `POST /api/signup`

Creates an account and a workspace the new user owns, and signs them in.

| Field           | Rules                       |
| --------------- | --------------------------- |
| `name`          | 1 to 100 characters         |
| `email`         | email address, unique       |
| `password`      | 10 to 200 characters        |
| `workspaceName` | the agency's name, 1 to 100 |

`201` with the session body and the cookie. `409 conflict` if the email is taken, `422` for invalid fields.

### `POST /api/login`

Body: `{ "email", "password" }`. The email is matched in any letter case and without the spaces around it. `200` with the session body and a new cookie; any session the browser already had is ended. `401 unauthorized` with "Email or password is incorrect." for any wrong combination. After 5 failed attempts for the same email (letter case ignored) from the same address within 15 minutes, `429 too_many_requests` with a `Retry-After` header (seconds); a successful login clears the count.

### `POST /api/logout`

Ends the current session and clears the cookie. `204`, also when there was no session.

### `GET /api/session` (signed in)

`200` with the session body for the cookie sent.

## Account

Your own sign-in settings, and for a workspace owner the data download and the deletion of the whole workspace. Every endpoint needs a session; the last four are for the workspace owner (`403 forbidden` for a member).

### `POST /api/account/password` (signed in)

Body: `{ "currentPassword", "newPassword" }`; the new password is 10 to 200 characters. Replaces the password and ends every other session of this user; the browser sending the request stays signed in. `200` with `{ "otherSessionsEnded": 1 }`. `422 validation_failed` on the `currentPassword` field when it is wrong, or on `newPassword` when it is too short or long. After 5 wrong current passwords for the same user within 15 minutes, `429 too_many_requests` with a `Retry-After` header.

### `POST /api/account/sessions/revoke-others` (signed in)

Ends every other session of this user, for example browsers where they forgot to sign out. `200` with `{ "ended": 2 }`.

### `GET /api/account/export` (signed in, workspace owner)

The same file as `GET /api/app/export`: the whole workspace as `xaeo-workspace-export.json`, without password hashes or session tokens.

### `GET /api/account/deletion` (signed in, workspace owner)

`{ "deletion": { "requestedAt", "executeAfter" } }`, or `{ "deletion": null }` when none is pending. Both are ISO timestamps.

### `POST /api/account/deletion-request` (signed in, workspace owner)

Schedules the deletion of the whole workspace seven days ahead and answers `{ deletion }` as above. Until then everything stays readable and usable. Asking again keeps the first date. After the date the workspace is deleted with its clients, scans, fixes, reports and team; accounts that belong to no other workspace are deleted too. The server checks for due deletions at start-up and every hour.

### `POST /api/account/deletion-cancel` (signed in, workspace owner)

Cancels a pending deletion and answers `{ "deletion": null }`. Safe to repeat.

## Team

Who works in the workspace. Reading needs a session; inviting and removing need a workspace owner (`403 forbidden` for a member). Invitations are offers recorded for the owner: no email is sent.

### `GET /api/app/team` (signed in)

The members, owners first, each as `{ "userId", "name", "email", "role", "joinedAt", "you" }` with `role` `owner` or `member`. `invitations` lists the open invitations as `{ "id", "email", "role", "invitedBy", "createdAt" }`, newest first, for an owner; a member gets `[]`.

### `POST /api/app/team/leave` (signed in)

Takes the caller out of the workspace. `200` with `{ "left": true }`, and their session for it stops working. `409 conflict` when they are the only owner. Someone with no other workspace gets one of their own, so signing in again still works.

### `DELETE /api/app/team/members/:userId` (owner)

Removes a member with the same rules as leaving. `200` with `{ "removed": true }`. `404 not_found` when the person is not in this workspace, `409 conflict` for the last owner.

### `POST /api/app/invitations` (owner)

Body: `{ "email", "role" }`; `role` is `owner` or `member` (default `member`). The address is stored in lower case. `201` with `{ "invitation": { ... } }`. `409 conflict` when that person is already a member or the address already has an open invitation.

### `DELETE /api/app/invitations/:id` (owner)

Withdraws an open invitation. `200` with `{ "revoked": true }`; `404 not_found` for an unknown id or one from another workspace.

## App

### `GET /api/app/me` (signed in)

Everything the web app needs to start: the user with their role in the workspace, the workspace with its brand and time zone, and the engines. `workspace.logo` is a URL (see [`GET /api/app/brand/logo`](#get-apiappbrandlogo-signed-in)) or `null`. Answers come from the sample engine, so `engineStatus.mode` is `sample`. `xo` is `true`: the web app shows Xo's panel and the Approvals page only when it is set.

```json
{
  "user": {
    "id": 1,
    "email": "alex@brightline.example",
    "name": "Alex Morgan",
    "role": "user",
    "workspaceRole": "owner"
  },
  "workspace": {
    "id": 1,
    "name": "Brightline Digital",
    "color": "#1F3BFF",
    "website": "",
    "contact": "",
    "timezone": "Europe/London",
    "logo": null
  },
  "engines": [
    { "id": "chatgpt", "name": "ChatGPT" },
    { "id": "claude", "name": "Claude" }
  ],
  "xo": true,
  "engineStatus": {
    "mode": "sample",
    "engines": [
      { "id": "chatgpt", "name": "ChatGPT", "state": "sample" },
      { "id": "claude", "name": "Claude", "state": "sample" }
    ]
  },
  "onboarding": { "client": true, "questions": true, "brand": false, "report": false }
}
```

`onboarding` drives the first-run checklist on the clients list: `client` is true once the workspace has an active client, `questions` once an active client has a question switched on. `brand` is true once the owner has set a logo, a colour other than the default, a website or a contact line; `report` stays `false` until reports exist.

### `GET /api/app/clients` (signed in)

The workspace's clients, newest first. `?archived=1` lists archived clients instead. `archivedCount` is always the number of archived clients, so the app can show the link to them.

```json
{
  "clients": [
    {
      "id": 1,
      "name": "Northside Plumbing",
      "domain": "northsideplumbing.co.uk",
      "type": "Plumber",
      "city": "Leeds",
      "country": "GB",
      "sample": true,
      "status": "active",
      "weekly": true,
      "nextRunAt": "2026-12-03T10:00:00.000Z",
      "questions": 5,
      "fixes": { "todo": 3, "done": 1, "wont": 0, "total": 4 },
      "runningId": null,
      "latest": {
        "id": 1,
        "number": 1,
        "finishedAt": "2026-11-26T10:00:00.000Z",
        "ok": 10,
        "mentioned": 2,
        "failed": 0
      },
      "history": [{ "ok": 10, "mentioned": 2 }],
      "delta": null,
      "nextAction": { "label": "Review fixes", "tab": "fixes" }
    }
  ],
  "archivedCount": 0
}
```

`fixes` counts the client's fixes by status (see [Fixes](#fixes)). `latest` is the newest finished scan, or `null`. `runningId` is the id of the scan in progress, or `null`. `history` holds the totals of up to the last 8 finished scans, oldest first; the clients page draws a trend line from it once it has 3. `delta` is how many more answers name the client than in the scan before, or `null` with fewer than two finished scans. `nextAction` is the button on the client's card: `{ label, run: true }` starts a scan from the list, `{ label, tab }` opens that page of the client (`questions` when it has none, `fixes` while any are to do, `overview` when archived).

### `POST /api/app/clients` (signed in)

Adds a client. Body: `name`, `domain` (a bare host or a pasted address, stored as a bare host), optional `type`, `city`, `country` (two letters), `questions` as `[{ "text", "intent" }]` with intent one of `find`, `compare`, `urgent`, `trust`, and `scan` (true to start the first scan now). The weekly rescan starts on, due in a week. Responds `201` with `{ "id" }`, plus `scanNote` when a scan was asked for but could not start (for example no questions); `422` with the list of invalid fields otherwise.

### `GET /api/app/clients/:id` (signed in)

One client in the shape above, with differences: `questions` is the list `[{ id, text, intent, active }]` in order (in the list it is a count), and it adds `running`, the scan in progress or `null`, and everything the client overview page draws.

- `scans`: the finished scans (done or cancelled), **oldest first**, each with `id`, `number`, `ok`, `mentioned`, `failed`, `finishedAt` and `comparisonToPrevious` (`{ comparable, reasons }`). A queued or running scan is `running`, not listed here.
- `latest.finishedAt` and every `scans[].finishedAt` are **milliseconds since the epoch** here (the chart does arithmetic on them); the other routes send ISO strings.
- `engines`: `[{ id, name, ok, mentioned }]` for ChatGPT and Claude, counted over the latest scan; an engine with no answers has `ok: 0`.
- `kpis`: `{ ok, mentioned, cited, avgPosition, firstPlace, topRival, fixesDone, fixesTotal }` for the latest scan, or `null` before the first scan. `topRival` is `{ name, count }` or `null`.
- `competitors` (`[{ name, count }]`) and `sources` (`[{ name, kind, count }]`, `kind` is `Client site` or `Other site`), most named or cited first.
- `comparison` (`{ matchedPairs, previousOk, currentOk, complete }`) and `changes` (`{ gained, lost }`, each `[{ answerId, engine, question }]`) set the latest scan beside the one before it; `comparison` is `null` on the first scan and `changes` is empty. `comparisonAvailability` says whether that comparison is like for like, and `latestConfiguration` how the latest answers were collected.
- `failed` and `skipped`: answers in the latest scan that failed, and that came from engines that are not connected (always `0`: both engines are always connected). `latestScanId` is the latest scan's id, or `null`.
- `topFix` (the first open fix, in the shape of `GET /api/app/clients/:id/fixes`, or `null`), `estimate` (`{ current, total, projected }` or `null`) and `doneMarkers` (`[{ doneAt, title }]`, `doneAt` in milliseconds, one per fix marked done).
- `reportsList`: the client's saved reports, newest first, `[{ id, type, createdAt }]` with `createdAt` in milliseconds.

Only this route carries the overview fields; the routes that change a client respond with the client without them. `404` for a client in another workspace.

### `POST /api/app/clients/:id` (signed in)

Changes the fields sent: `name`, `domain`, `type`, `city`, `country`, and `weekly` (switches the weekly rescan on or off; ignored for an archived client). Responds with the client as `GET` returns it. `PATCH` does the same.

### `PATCH /api/app/clients/:id` (signed in)

Same as `POST /api/app/clients/:id`.

### `POST /api/app/clients/:id/archive` (signed in)

Hides the client from the list and turns its weekly rescan off. Responds `204`.

### `POST /api/app/clients/:id/unarchive` (signed in)

Brings an archived client back. The weekly rescan stays off until it is switched on again. Responds `204`.

### `POST /api/app/sample` (signed in)

Adds the Northside Plumbing example client with its five questions and a finished first scan (named in 2 of 10 answers). A workspace has one: calling this again returns its id with `200`. Responds `201` with `{ "id" }` when it was added.

### `GET /api/app/stats` (signed in)

The agency-wide numbers above the clients list, counted from each active client's latest finished scan. The sample client is left out, so with only the sample client `scanned` is `false` and the web app hides the block.

```json
{
  "scanned": true,
  "totals": { "ok": 10, "mentioned": 2, "cited": 1, "doneFixes": 0, "openFixes": 0 },
  "previous": null,
  "byEngine": [
    { "id": "chatgpt", "name": "ChatGPT", "ok": 5, "mentioned": 0 },
    { "id": "claude", "name": "Claude", "ok": 5, "mentioned": 2 }
  ],
  "weeks": [{ "start": "2026-11-23T00:00:00.000Z", "ok": 10, "mentioned": 2, "fixesDone": 0 }],
  "sampleExcluded": true,
  "weeklyAggregation": { "description": "..." },
  "nextRescan": "2026-12-03T10:00:00.000Z",
  "nextRescanCount": 1,
  "rescansPaused": false
}
```

`previous` is the same totals for the scan before each client's latest, and only when every client has one; otherwise `null`. `weeks` runs from the week of the first scan (at most the last 8 weeks, Monday starts, UTC) to the current week, each week adding up every client's latest scan to that point; it is a description, not a controlled comparison. `nextRescan` is the soonest weekly rescan and `nextRescanCount` how many clients fall on that day. `doneFixes`, `openFixes` and `fixesDone` stay `0`: only the example client has fixes, and these totals leave the example client out.

### `GET /api/app/engines` (signed in)

The engines scans ask, and where their answers come from. Xaeo asks ChatGPT and Claude only. Every engine is in the `sample` state because answers come from a scripted sample set, which the engines view shows as such.

```json
{
  "mode": "sample",
  "engines": [
    { "id": "chatgpt", "name": "ChatGPT", "provider": "OpenAI", "state": "sample" },
    { "id": "claude", "name": "Claude", "provider": "Anthropic", "state": "sample" }
  ]
}
```

### `GET /api/app/clients/:id/answers` (signed in)

The Answers tab's grid for one scan: the questions down the side, the engines across, one cell per answer. Without a query it is the newest finished scan; `?scan=<id>` opens an older one (a finished or cancelled scan of this client). `scans` lists the scans that can be opened, newest first, for the scan picker.

```json
{
  "scan": {
    "id": 1,
    "number": 1,
    "state": "done",
    "status": "done",
    "finishedAt": "2026-11-26T10:00:00.000Z",
    "ok": 10,
    "mentioned": 2,
    "failed": 0,
    "configuration": {
      "state": "recorded",
      "source": "sample",
      "snapshot": { "methodology": "..." }
    },
    "comparisonToPrevious": { "comparable": false, "reasons": [{ "message": "..." }] }
  },
  "scans": [
    {
      "id": 1,
      "number": 1,
      "state": "done",
      "finishedAt": "2026-11-26T10:00:00.000Z",
      "ok": 10,
      "mentioned": 2,
      "failed": 0
    }
  ],
  "questions": [{ "id": "1", "text": "Who is the best emergency plumber in Leeds?" }],
  "engines": [
    { "id": "chatgpt", "name": "ChatGPT" },
    { "id": "claude", "name": "Claude" }
  ],
  "cells": {
    "1": {
      "claude": { "id": "2", "status": "ok", "label": "Mentioned", "position": 2, "error": null }
    }
  }
}
```

`cells` is keyed by question id, then engine id. Ids inside `questions` and `cells` are strings. `label` is `Cited` (named, and the client's site is a source), `Mentioned`, `Not mentioned` or `Failed`. `comparisonToPrevious.comparable` is true when the previous finished scan asked the same questions; otherwise the scan starts a new baseline and `reasons` says why. A client with no finished scan gets `scan: null` and empty lists. `404` for an unknown client, an unknown or malformed `scan`, or anything in another workspace.

### `GET /api/app/answers/:id` (signed in)

One answer in full, for the reader that opens from a grid cell (`id` is the cell's `id`).

```json
{
  "id": "2",
  "scanId": 1,
  "engine": "Claude",
  "status": "ok",
  "label": "Mentioned",
  "position": 2,
  "question": "Who is the best emergency plumber in Leeds?",
  "clientName": "Northside Plumbing",
  "text": "...",
  "error": null,
  "competitors": ["Rapid Flow"],
  "citations": [{ "url": "https://...", "title": "...", "domain": "..." }],
  "mode": "sample",
  "method": "Read from the scripted sample answer set. No engine was asked.",
  "collectedAt": "2026-11-26T10:00:00.000Z"
}
```

`engine` is the display name. `position` is the client's place among the businesses named, or `null` when it is not named. A failed answer has `status: "failed"`, an `error` and no text. `404` for an unknown or malformed id, or an answer in another workspace.

### `GET /api/app/clients/:id/questions` (signed in)

The client's questions in order, without the deleted ones: `[{ "id", "text", "intent", "active" }]`.

### `GET /api/app/suggest` (signed in)

Buyer questions to start a client with. Query: `name` (required), `type` and `city` (optional, up to 100 characters each). Answers `{ "questions": [{ "text", "intent", "on" }] }`: six questions written from fixed templates and the details sent, so the same details always give the same questions. The first five have `on: true`; the sixth names the client and is offered switched off. No model is called. `422` when `name` is missing.

### `POST /api/app/clients/:id/questions` (signed in)

Adds a question at the end. Body: `text` (3 to 200 characters) and optional `intent` (default `find`). A client has at most 50 questions (`409` beyond that). Responds `201` with the client as `GET /api/app/clients/:id` returns it.

### `POST /api/app/questions/:id` (signed in)

Changes `text`, `intent` or `active` (a switched-off question is skipped by scans). Responds with the client. Answers already collected keep the wording they were asked with. `PATCH` does the same.

### `PATCH /api/app/questions/:id` (signed in)

Same as `POST /api/app/questions/:id`.

### `POST /api/app/questions/:id/delete` (signed in)

Removes the question from the list; past answers keep it. Responds with the client. `DELETE /api/app/questions/:id` does the same.

### `DELETE /api/app/questions/:id` (signed in)

Same as `POST /api/app/questions/:id/delete`.

### `POST /api/app/clients/:id/scans` (signed in)

Starts a scan: every switched-on question asked of every engine, one answer at a time, in this process (no job queue). Responds `201` with the scan in state `queued`:

```json
{
  "id": 2,
  "clientId": 1,
  "number": 2,
  "state": "queued",
  "total": 10,
  "completed": 0,
  "error": null,
  "createdAt": "2026-11-26T10:00:00.000Z",
  "startedAt": null,
  "finishedAt": null,
  "ok": 0,
  "mentioned": 0,
  "failed": 0
}
```

States are `queued`, `running`, `done`, `failed` and `cancelled`. `409` when the client is archived or already has a scan in progress; `400` when no question is switched on.

### `GET /api/app/scans/:id` (signed in)

The scan in the shape above. The web app polls it while the scan runs: `completed` out of `total` is the progress, and `ok`, `mentioned` and `failed` count the answers stored so far.

### `POST /api/app/scans/:id/cancel` (signed in)

Stops a queued or running scan and keeps the answers already stored. `409` once it has finished.

### `POST /api/app/scans/:id/retry` (signed in)

Starts a failed or cancelled scan again from the first answer, replacing its stored answers. `409` when the scan cannot be retried or the client already has one in progress. A scan that was running when the server restarted is marked `failed` at start-up and can be retried.

## Fixes

A fix is ranked work that follows from missed answers: a page to publish, structured data to add, copy to change. Fix ids are strings. Marking a fix done records what the agency says; nothing here fetches or checks the client's website.

### `GET /api/app/clients/:id/fixes` (signed in)

The client's fixes in rank order, with what the Fixes view needs to draw them:

```json
{
  "fixes": [
    {
      "id": "1",
      "kind": "fix",
      "title": "Add LocalBusiness structured data to the home page",
      "type": "jsonld",
      "status": "done",
      "impact": "High",
      "evidence": "Strong",
      "url": "https://northsideplumbing.co.uk/",
      "engines": ["ChatGPT", "Claude"],
      "why": "...",
      "code": "...",
      "lang": "jsonld",
      "verify": "...",
      "gain": 1,
      "doneAt": "2026-11-27T09:00:00.000Z",
      "evidenceAnswers": [
        {
          "id": "9",
          "engine": "ChatGPT",
          "question": "...",
          "label": "Not mentioned",
          "position": null
        }
      ],
      "postDoneScan": false,
      "latestAnswers": [],
      "latestReturned": 0,
      "nowMentioned": 0,
      "canVerify": false,
      "originalObservationId": null,
      "verification": { "latest": null, "history": [] }
    }
  ],
  "estimate": { "current": 2, "total": 10, "projected": 6 },
  "allDone": false,
  "definitions": { "impact": { "High": "..." }, "evidence": { "Strong": "..." } }
}
```

`type` is `jsonld`, `page`, `listing`, `copy` or `crawler`; `status` is `todo`, `done` or `wont`; `impact` is `High`, `Medium` or `Low`; `evidence` is `Strong`, `Medium` or `Weak`. `engines` are display names. A done fix is `postDoneScan` once a scan finished after `doneAt`; `latestAnswers`, `latestReturned` and `nowMentioned` then say how the answers it is linked to read in the latest scan. `estimate` is `null` before the first finished scan; `projected` is what the count would be if every open fix, and every done fix not yet measured by a scan, wins back the `gain` answers it is linked to. It is an estimate, never a promise. `allDone` is true when every fix is done. `404` for a client in another workspace.

### `POST /api/app/fixes/:id/status` (signed in)

Body: `{ "status": "todo" | "done" | "wont" }`. Marks the fix done (recording `doneAt`), sets it aside, or reopens it, and answers with the client's fixes as above. Repeating a status changes nothing. `404` for a fix in another workspace, `422` for an unknown status.

### `POST /api/app/fixes/:id/verify` (signed in, workspace owner)

Body: `{ beforeObservationId, afterObservationId, targetUrl, condition: { kind: "title" | "schemaType", value }, reviewed: true }`. Compares two saved website observations for a fix. Xaeo saves no website observations, so no fix has a pair to compare: every well-formed request for an existing fix answers `409`, and `canVerify` stays `false`. `403` for a member, `404` for a fix in another workspace, `422` for a malformed body or `reviewed` not `true`.

### `GET /api/app/clients/:id/fixes.csv` (signed in)

The client's fixes as a CSV file, one record per fix, so they can go to whoever makes the change. The columns are `Fix ID`, `Title`, `Client`, `Domain`, `Page`, `Type`, `Engines`, `Impact`, `Evidence`, `Status`, `Why`, `Draft change` and `How to verify`. The file is RFC 4180 (comma-separated, CRLF records, fields with commas, quotes or line breaks in double quotes) in UTF-8 with a byte order mark, sent as an attachment named after the client. A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe so a spreadsheet reads it as text, never as a formula. `?only=new` leaves out fixes already exported and unchanged since. Reading the file records nothing; use `POST /handoffs` once the download succeeded.

### `GET /api/app/clients/:id/handoffs` (signed in)

Which fixes have been exported: `{ "handoffs": [{ "fixId": "1", "csv": { "state": "sent", "count": 1, "lastAt": "2026-11-27T10:00:00.000Z" } }] }`. `state` is `sent` when the fix is unchanged since its last export and `changed` when it was edited (its status included) afterwards. A fix never exported is not listed.

### `POST /api/app/clients/:id/handoffs` (signed in)

Records that fixes went into an export. Body: `{ "fixIds": ["1", "2"], "channel": "csv" }`, one to 100 ids as the Fixes view has them. Answers `{ "recorded": 2 }`. Repeated ids count once. `404` when any id is not this client's fix, and then nothing is recorded; `422` for a malformed list.

## Reports

A report is the white-label document an agency gives a client: the fix report (what the engines said, who they recommend instead, the proposed fixes with their code) or the progress report (how the answers changed since the first scan). It is built from the answers of one finished scan. A preview saves nothing; a report is saved when the person confirms they reviewed it and prints it, and from then on it reopens with the numbers of the scan it was saved with. Any member of the workspace can open and save reports. Printing to PDF is the browser's print dialog; there is no PDF route and no email route.

### `GET /api/app/clients/:id/reports` (signed in)

The client's saved reports: `{ "reports": [{ "id": 1, "type": "fix", "createdAt": 1796000000000 }] }`, newest first, `createdAt` in milliseconds. With `?check=1` (and optionally `&type=fix|progress`) it answers whether a report can be built now: `{ "ready": true }`, or `{ "ready": false, "error": "..." }` before the client's first finished scan. `404` for a client in another workspace; `422` for an unknown `type`.

### `POST /api/app/clients/:id/reports` (signed in)

Saves the report the person just reviewed. Body: `{ "type": "fix" | "progress", "answers": false, "estimates": false, "reviewed": true, "reviewedScanId": 3 }`. `answers` adds the full answers as an appendix and `estimates` adds the estimated gains; both default to `false`. `reviewed` must be `true` and `reviewedScanId` the id of the scan the preview showed. Responds `201` with `{ "id" }`. `409` when no scan has finished or a newer one finished since the preview opened (open the preview again and review it again), `404` for a client in another workspace, `422` for a malformed body or `reviewed` not `true`.

### `GET /api/app/clients/:id/report` (signed in)

A preview built from the client's latest finished scan, `?type=fix` (default) or `progress`. The document holds `date` (milliseconds), `client`, `workspace` (the agency's name, colour, website, contact and logo URL), `source` (`scanId`, `clientId`, `sample`, `configuration`, `comparisonAvailability`), `method`, `definitions`, `coverage`, `engines`, `engineNames`, `summary` (`ok`, `mentioned`, `cited`), `grid` (one row per buyer question with a cell per engine, or `null` where no answer came back), `competitors`, `sources`, `fixes` and `estimate` (as in `GET /api/app/clients/:id/fixes`), `answers`, and `progress`. `progress` is `null` until a second scan has finished; then it holds `scans` (`[{ date, ok, mentioned }]`, oldest first), `baseline` and `latest` (`{ date, ok, mentioned, perEngine }`), `matchedPairs` and `done` (`[{ title, doneAt }]`). `409` before the first finished scan, `404` for a client in another workspace, `422` for an unknown `type`.

### `GET /api/app/reports/:id` (signed in)

A saved report, in the same document as the preview but built from the scan it was saved with (and the finished scans up to it), plus `reportType` and `reportOptions` (`{ answers, estimates }`). Fixes show their status now. `404` for a report in another workspace.

## Workspace settings

The agency's own name, brand and time zone. Anyone in the workspace can read them (they arrive in `GET /api/app/me`); changing them is for the workspace owner, and a member gets `403`.

### `POST /api/app/brand` (signed in, workspace owner)

Saves the agency name and the brand shown on reports. Body: `name` (1 to 100 characters), `color` (`#RRGGBB`, default `#1F3BFF`), `website` and `contact` (up to 200 characters each, default empty). Answers with the same document as `GET /api/app/me`. `422` lists invalid fields.

### `POST /api/app/brand/logo` (signed in, workspace owner)

Uploads the logo. The body is the image itself, not JSON: send the file with `Content-Type: image/png`, `image/jpeg` or `image/svg+xml`, up to 300 KB. The bytes must be that kind of image (the type in the header is not taken on trust), and an SVG that carries script or embedded content is refused. Replaces any earlier logo and answers with the same document as `GET /api/app/me`, whose `workspace.logo` is the new URL. `413` over 300 KB, `415` for another type, `422` when the bytes are not that image or the body is empty.

### `POST /api/app/brand/logo/delete` (signed in, workspace owner)

Removes the logo and answers with the same document as `GET /api/app/me`. Safe to repeat.

### `GET /api/app/brand/logo` (signed in)

The logo file, with the type it was uploaded as. It is sent with `Content-Security-Policy: default-src 'none'; sandbox`, so an SVG opened directly cannot run script. The URL in `workspace.logo` ends in `?v=<upload time>`, so a new logo is a new URL. `404` when the workspace has no logo.

### `POST /api/app/workspace/timezone` (signed in, workspace owner)

Sets the workspace time zone, which the web app uses to show when weekly rescans run. Body: `{ "timezone": "Europe/Sofia" }`, an IANA zone name or `UTC`. Answers `{ "timezone": "Europe/Sofia" }`; the new value is in `workspace.timezone` of `GET /api/app/me` from then on. `400` for a zone the server does not know (offsets such as `+01:00` are not zones), `422` when the field is missing.

### `GET /api/app/export` (signed in, workspace owner)

Downloads everything the workspace holds as one JSON file, `xaeo-workspace-export.json`: `exportedAt`; `workspace` (name, brand colour, website, contact line, time zone, and `hasLogo`: the logo file itself is not included); `members` (name, email, role in the workspace, when they joined); and `clients`, each with its details (archived clients and pending deletion dates included), `questions`, `scans` with their `answers`, and `fixes` with `answerIds` (the answers that justify them) and `handoffs` (the exports they went into). Password hashes and session tokens are never part of it, nor is any other workspace's data. `403` for a member.

## Client deletion

Deleting a client is a request first and a deletion seven days later, so a mistake can be undone. Only an archived client can be asked about, and the client stays archived and readable until the deletion runs. All of these are for the workspace owner (`403` for a member) and answer `404` for a client in another workspace. The deletion removes the client with its questions, scans, answers, fixes and Xo drafts; the server checks for due deletions at start-up and every hour. Unarchiving a client cancels a pending deletion.

### `GET /api/app/lifecycle/clients/:id` (signed in, workspace owner)

`{ "deletion": { "requestedAt", "executeAfter" } }`, or `{ "deletion": null }` when none is pending. Both are ISO timestamps.

### `POST /api/app/lifecycle/clients/:id/deletion-request` (signed in, workspace owner)

Schedules the deletion and answers `{ deletion }` as above. Asking again keeps the first date. `409` when the client is not archived.

### `POST /api/app/clients/:id/deletion-request` (signed in, workspace owner)

Same as `POST /api/app/lifecycle/clients/:id/deletion-request`; the client settings page uses this address.

### `POST /api/app/lifecycle/clients/:id/deletion-cancel` (signed in, workspace owner)

Cancels a pending deletion and answers `{ "deletion": null }`. Safe to repeat.

## Xo, the assistant panel

Xo answers from a scripted reply set: a message is matched to an intent by keyword and the reply is filled in from the workspace's own numbers. No request leaves the server. A chat belongs to the person who started it; a draft belongs to the workspace.

### `POST /api/app/xo/turn` (signed in)

Sends one message and streams the reply as server-sent events (`text/event-stream`). Body: `{ "text": "...", "conversationId": 4, "uiState": { "clientId": "7" } }`. `text` is 1 to 4000 characters; leave out `conversationId` to start a chat; `uiState.clientId` says which client "this client" means, and otherwise the newest active client is used. The events, in order:

| Event     | Data                        | Meaning                                                    |
| --------- | --------------------------- | ---------------------------------------------------------- |
| `start`   | `{ conversationId }`        | The chat the message went to                               |
| `tool`    | `{ id, label, phase, ok? }` | A step Xo shows as it works; `phase` is `start` then `end` |
| `text`    | `{ delta }`                 | The next words of the reply                                |
| `card`    | `{ card }`                  | A scan or draft card to show under the reply               |
| `ui`      | `{ hash }`                  | A route the app should open, such as `#/clients/7/answers` |
| `refresh` | `{}`                        | Something changed that the open page should reload         |
| `done`    | `{ grounding, stopReason }` | The reply is complete                                      |

Errors before the stream starts are normal JSON errors: 422 for a bad body, 404 for a chat that is not yours, 409 `conversation_closed` once a chat holds 40 messages.

### `GET /api/app/xo/conversations` (signed in)

The signed-in person's chats, most recently active first: `{ conversations: [{ id, title, status, updatedAt }] }`. `status` is `open` or `closed`; times are milliseconds since the epoch.

### `GET /api/app/xo/conversations/:id` (signed in)

One chat for the panel to redraw: `{ conversation, messages, cards }`. A card carries the time it was made, so the panel can place it after the reply it belongs to. Another person's chat is a 404.

### `GET /api/app/xo/suggestions` (signed in)

The chips in the empty panel: `{ suggestions: [{ label, message } | { label, hash }] }`. A `message` chip sends that text; a `hash` chip opens that route. Optional query `clientId`.

### `GET /api/app/xo/usage` (signed in)

`{ blocked: null, rateLimit: null }`. Scripted replies have no allowance, so nothing is ever limited; the panel reads this to decide whether to close its composer.

### `GET /api/app/xo/approvals` (signed in)

The approvals queue: `{ approvals, pendingCount, client }`. Query `status` is `pending` (default), `approved`, `rejected`, `stale` or `all`; `clientId` narrows to one client and fills `client`. Each approval is `{ id, artifactId, status, kind, title, requestedAt, clientName, card }`, newest first; an edited draft has an older `stale` request next to its current one. `pendingCount` counts the whole workspace, whatever the filter.

### `POST /api/app/xo/approvals/:id/decide` (signed in, workspace owner)

Approves or rejects one request. Body: `{ "decision": "approve" | "reject", "contentHash": "<sha-256 of the reviewed content>" }`. Answers `{ card }`. `403` for a member, `404` for a request in another workspace, `409 stale_approval` when the request was already decided, the draft was edited, or the hash does not match what is stored, and `409 approve_blocked` when approval is not possible yet (placeholders left, invalid JSON, Xaeo or Xo branding in the code).

### `GET /api/app/xo/artifacts/:id` (signed in)

One draft for the drawer: `{ card, versions, audit }`. `versions` lists each saved version with its content hash; `audit` is the history of who drafted, edited, approved or exported which version, oldest first.

### `POST /api/app/xo/artifacts/:id/edit` (signed in)

Saves a new version. Body: `{ "version": 1, "title": "...", "code": "...", "fill": { "FILL_IN_PHONE": "..." } }`; only `version` is required and it must be the current one (`409 stale_approval` otherwise). `fill` replaces placeholders, escaped for JSON drafts. Answers `{ card, artifact: { version }, staleApprovalIds }`: the earlier open requests go stale and a new one is opened. An edit that changes nothing saves nothing.

### `POST /api/app/xo/artifacts/:id/apply` (signed in)

Marks an approved draft as exported. Body: `{ "approvalId": 12 }`, which must be the approved request for the current version (`409 stale_approval` otherwise). Safe to repeat. Answers `{ card, downloadPath }`. Xaeo does not change the client's site; the person copies or downloads the code and ships it.

### `GET /api/app/xo/artifacts/:id/download` (signed in)

The approved draft as a file attachment, named after the client's domain (`llms.txt` for an llms.txt draft). `400` until the draft is approved.

### `POST /api/app/xo/cards/:id/dismiss` (signed in)

"Not now" on a scan card in a chat. `:id` is the `cardId` the card carries (`card-12`). Answers `{ card }` with the card in its `dismissed` state. `409 card_not_open` when the card was already answered, `404` for a draft card or a card in another workspace.

## Administrator

These routes read across workspaces, so they are the one area outside the workspace scope. They need a session whose user has the `admin` role: `401` without a session and `403 forbidden` for everyone else. They return names, counts and dates, never a client's questions, answers or fixes.

### `GET /api/admin/users` (admin)

Every account, oldest first, as `{ "users": [{ "id", "name", "email", "role", "createdAt", "workspaceCount", "workspaceName" }] }`. `role` is `user` or `admin`; `workspaceName` is the workspace the person joins on sign-in, or `null` when they have none.

### `GET /api/admin/workspaces` (admin)

Every workspace, oldest first, as `{ "workspaces": [{ "id", "name", "createdAt", "memberCount", "clientCount", "deletionExecuteAfter" }] }`. `clientCount` leaves out archived clients; `deletionExecuteAfter` is the date the workspace will be deleted when an owner asked for it, otherwise `null`.

### `GET /api/admin/workspaces/:id` (admin)

One workspace as `{ "workspace": { ...the fields above, "members", "invitations" } }`. `members` and `invitations` have the shapes of [`GET /api/app/team`](#get-apiappteam-signed-in). `404 not_found` for an unknown id.

### `GET /api/admin/invites` (admin)

The open invitations of every workspace, newest first, as `{ "invitations": [{ "id", "workspaceId", "workspaceName", "email", "role", "createdAt" }] }`.

### `POST /api/admin/invites` (admin)

Invites an address into any workspace. Body: `{ "workspaceId", "email", "role" }`; `role` is `owner` or `member` (default `member`). The address is stored in lower case. `201` with `{ "invitation": { ...the fields above } }`. `404 not_found` when the workspace does not exist, `409 conflict` when that person is already a member or the address already has an open invitation, `422` for a missing or invalid field.
