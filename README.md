<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/xaeo-wordmark-white.png">
    <img src="docs/media/xaeo-wordmark.png" alt="Xaeo" width="260">
  </picture>
</p>

<p align="center">
  <strong>See how your clients show up in AI answers, and fix it.</strong>
</p>

<p align="center">
  <img src="docs/media/walkthrough.gif" alt="A walkthrough of Xaeo: log in, open the client Northside Plumbing, read its answers and fixes, ask Xo for a draft, approve it and open the report" width="800">
</p>

<p align="center">
  <a href="https://github.com/avdyanov24/xaeo-app/actions/workflows/ci.yml"><img src="https://github.com/avdyanov24/xaeo-app/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.13-339933?logo=node.js&logoColor=white" alt="Node.js 22.13 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue" alt="License: GPL-3.0"></a>
  <a href="https://prettier.io"><img src="https://img.shields.io/badge/code_style-prettier-ff69b4?logo=prettier&logoColor=white" alt="Code style: Prettier"></a>
  <a href="https://www.conventionalcommits.org"><img src="https://img.shields.io/badge/commits-conventional-fe5196?logo=conventionalcommits&logoColor=white" alt="Conventional Commits"></a>
</p>

Xaeo is a web app for SEO and marketing agencies. When a potential customer asks ChatGPT or Claude "who is the best plumber in Leeds?", some businesses get recommended and others are never mentioned. Xaeo asks those buyer questions for each of an agency's clients, records who gets recommended and which pages are cited, and turns the gaps into prioritised fixes. Xo, the built-in assistant, drafts each fix for a person on the agency team to review and approve, and the results go into white-label reports the agency sends to its client.

## Screenshots

All screens show the seeded sample data (Brightline Digital and its example client Northside Plumbing). [The user guide](docs/user-guide.md) walks through them.

| Clients                                        | Client overview                                                |
| ---------------------------------------------- | -------------------------------------------------------------- |
| ![Clients](docs/media/screenshots/clients.png) | ![Client overview](docs/media/screenshots/client-overview.png) |

| Answers                                        | Fixes                                      |
| ---------------------------------------------- | ------------------------------------------ |
| ![Answers](docs/media/screenshots/answers.png) | ![Fixes](docs/media/screenshots/fixes.png) |

| Xo assistant                                     | White-label report                           |
| ------------------------------------------------ | -------------------------------------------- |
| ![Xo panel](docs/media/screenshots/xo-panel.png) | ![Report](docs/media/screenshots/report.png) |

| Log in                                      | Administrator                                      |
| ------------------------------------------- | -------------------------------------------------- |
| ![Log in](docs/media/screenshots/login.png) | ![Administrator](docs/media/screenshots/admin.png) |

To regenerate them, set `CHROME_BIN` to a Chrome or Chromium executable and run `npm run docs:screenshots`. The walkthrough at the top is `docs/media/walkthrough.gif`, with the same run as [an MP4](docs/media/walkthrough.mp4); `npm run docs:walkthrough` records both and needs `CHROME_BIN` and `ffmpeg`.

## Contents

- [Screenshots](#screenshots)
- [Project status](#project-status)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Test accounts](#test-accounts)
- [Scripts](#scripts)
- [Configuration](#configuration)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Authors](#authors)
- [License](#license)

## Project status

Version 1.0.0 covers every area below; see the [changelog](CHANGELOG.md) for what changes next. Each box is ticked when its area is in `main`:

- [x] HTTP server with routing, input validation, a consistent JSON error format and a health check
- [x] CI: lint, formatting, tests on Node.js 22 and 24, Docker image build and smoke test
- [x] Static file server and the agency web app shell (pages, scripts, design tokens, fonts)
- [x] Database layer and accounts (sign up, log in, sessions, user and admin roles)
- [x] Agency web app: clients, buyer questions, scans and answers
- [x] Xo assistant and approvals: scripted replies, drafts with placeholders, owner approval and export
- [x] Fixes and workspace settings: ranked fixes with status and a CSV handoff, agency brand and logo, time zone, workspace export, client deletion with a grace period
- [x] White-label client reports: fix and progress reports under the agency's brand, printed through the browser
- [x] Account and team: password change, signing out other sessions, team and invitations with owner checks, workspace download and deletion with a grace period
- [x] Admin pages: workspaces, accounts and invitations for administrators
- [x] Documentation: user guide, screenshots, a recorded walkthrough, architecture notes and the complete HTTP API reference

## Architecture

```mermaid
flowchart LR
  browser["Browser<br/>HTML, CSS, JavaScript"] -->|JSON over HTTP| router
  subgraph server["Node.js server"]
    router["http/<br/>router, body parsing"] --> routes["routes/<br/>validate input"]
    routes --> services["services/<br/>business logic"]
    services --> repositories["repositories/<br/>SQL"]
  end
  repositories --> db[("SQLite")]
```

One request flows one way: the router matches the path, a route validates input and calls a service, the service applies the business rules, and only repositories run SQL. Errors become one JSON shape, `{ "error": { "code", "message" } }`, at the edge. Details in [docs/architecture.md](docs/architecture.md); the reasons for these choices are in [ADR 0001](docs/adr/0001-plain-node-layered-architecture.md).

**Tech stack:** Node.js (ES modules, no framework, no build step), `node:sqlite`, `node:test`, ESLint, Prettier, Docker, GitHub Actions.

## Getting started

Requirements: Node.js 22.13 or newer (`nvm use` picks the version in `.nvmrc`).

```sh
git clone https://github.com/avdyanov24/xaeo-app.git
cd xaeo-app
npm ci
cp .env.example .env
npm run db:seed
npm run dev
```

The server listens on <http://127.0.0.1:3000>. Check it with:

```sh
curl http://127.0.0.1:3000/api/health
```

The web app is at <http://127.0.0.1:3000/app>. Without a session it sends you to the login page; sign in with a [test account](#test-accounts).

### With Docker

```sh
docker compose up --build
```

The container runs as a non-root user and reports its health through `/api/health`.

## Test accounts

`npm run db:seed` creates the Brightline Digital workspace with one account per role. The passwords are for local use and are published here on purpose; seeding refuses to run in production.

| Role  | Email                   | Password             | In the workspace |
| ----- | ----------------------- | -------------------- | ---------------- |
| User  | `user@brightline.test`  | `brightline-user-1`  | Owner            |
| Admin | `admin@brightline.test` | `brightline-admin-1` | Member           |

`npm run db:reset` deletes the local database and seeds it again. You can also create a new workspace at `/signup`.

## Scripts

| Command                    | What it does                                                      |
| -------------------------- | ----------------------------------------------------------------- |
| `npm start`                | Start the server (reads `.env` when present)                      |
| `npm run dev`              | Start the server and restart it when files change                 |
| `npm run db:seed`          | Create the sample workspace and test accounts (not in production) |
| `npm run db:reset`         | Delete the local database, recreate it and seed it again          |
| `npm test`                 | Run unit and integration tests with `node --test`                 |
| `npm run test:coverage`    | Run the tests with a coverage report                              |
| `npm run docs:screenshots` | Capture the README screenshots (needs `CHROME_BIN`)               |
| `npm run docs:walkthrough` | Record the walkthrough GIF and MP4 (needs `CHROME_BIN`, `ffmpeg`) |
| `npm run lint`             | Lint with ESLint (`lint:fix` applies safe fixes)                  |
| `npm run format`           | Format with Prettier (`format:check` only checks)                 |
| `npm run check`            | Lint, format check and tests: the same checks as CI               |

## Configuration

Configuration comes from environment variables, validated at start-up; the server refuses to start and lists every invalid value. Copy `.env.example` to `.env` for local development.

| Variable           | Default        | Description                                                                              |
| ------------------ | -------------- | ---------------------------------------------------------------------------------------- |
| `NODE_ENV`         | `development`  | `development`, `test` or `production`                                                    |
| `HOST`             | `127.0.0.1`    | Interface to bind (`0.0.0.0` in the Docker image)                                        |
| `PORT`             | `3000`         | Port to listen on                                                                        |
| `LOG_LEVEL`        | `info`         | `debug`, `info`, `warn`, `error` or `silent`                                             |
| `DATABASE_PATH`    | `data/xaeo.db` | SQLite file, created on first start; `:memory:` in tests (`/app/data/xaeo.db` in Docker) |
| `SESSION_TTL_DAYS` | `14`           | How long a sign-in lasts, 1 to 90 days                                                   |

## Testing

```sh
npm test
```

Tests use the built-in Node.js test runner. Unit tests in `tests/unit` cover single modules; integration tests in `tests/integration` start the real HTTP server on a random port and call it. CI runs the suite on Node.js 22 and 24 for every pull request.

## Project structure

```
.
├── .github/              CI workflow, Dependabot, issue and pull request templates
├── docs/
│   ├── adr/              architecture decision records
│   ├── media/            screenshots and the walkthrough GIF and MP4
│   ├── api.md            HTTP API reference
│   ├── architecture.md   how the server is organised
│   └── user-guide.md     a tour of the app
├── scripts/              database seed and reset, screenshot and walkthrough recorders
├── src/
│   ├── web/              the browser UI: app.html, ui/js, design tokens, fonts, assets
│   └── server/
│       ├── db/           SQLite connection, migrations and seed data
│       ├── http/         router, JSON body parsing, response helpers, static files
│       ├── routes/       HTTP handlers, one module per area
│       ├── services/     business logic (engines, scans, fixes and xo have their own folders)
│       ├── repositories/ SQL access
│       ├── lib/          errors, logger, password hashing, rate limit, validation
│       ├── app.js        builds the request handler
│       ├── config.js     environment configuration
│       └── index.js      process entry point
├── tests/
│   ├── unit/
│   ├── integration/
│   └── helpers/
├── Dockerfile
└── compose.yaml
```

## Documentation

- [User guide](docs/user-guide.md)
- [Architecture](docs/architecture.md)
- [HTTP API reference](docs/api.md)
- [Architecture decision records](docs/adr/README.md)
- [Changelog](CHANGELOG.md)

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the branch, commit and review workflow. Everyone taking part agrees to the [code of conduct](CODE_OF_CONDUCT.md). Report security issues privately as described in [SECURITY.md](SECURITY.md).

## Authors

- **Aleksandar Dyanov**, co-founder and CEO ([@avdyanov24](https://github.com/avdyanov24))
- **Velin Markov**, co-founder and CTO ([@VVMarkov24](https://github.com/VVMarkov24))

## License

Copyright (C) 2026 The Xaeo team. Released under the GNU General Public License v3.0 only; see [LICENSE](LICENSE).
