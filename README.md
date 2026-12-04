# GoFind: AUI Lost & Found

GoFind helps Al Akhawayn University students get their lost belongings back. Today a student reports a lost item at Security in Building 9, then keeps going back to ask for news. With GoFind:

- **Students** report a lost or found item once, get a code (e.g. `GF-L-1001`), and follow every update in **My Reports**.
- **Staff** see new reports appear live on one records desk, search by code, update the status and message the student.
- **An AI assistant** helps students describe an item one question at a time, checks real found reports for *possible* matches (never "confirmed"), and logs the report only when the student confirms.

CSC 3324 Software Engineering · Al Akhawayn University · Fall 2026

## Team

| Name |
|---|
| Nour El Houda Farih |
| Omar Belkady |
| Hanae Cherkaoui |
| Hiba Ait Salah |
| Aya Drissi |

## Links

| What | Link |
|---|---|
| Hosted app | https://agent-6b120293b0aba8e--project-deployment-300a2a.netlify.app/#/ |
| Code repository | https://github.com/N00rFaR/gofind |
| Figma prototype | https://www.figma.com/design/tGutKgSkWH0jzjgAJoi2te/AUI-Lost-And-Found?node-id=8-2 |
| Testing notes (login details, sample inputs) | [`TESTING.md`](TESTING.md) |

## How it runs on Netlify

| Part | Where it lives | Netlify feature |
|---|---|---|
| Front end (HTML, CSS, JavaScript, AUI logo, fonts) | `public/` | Static files on the CDN |
| API (`/api/*`): sign-in, reports, staff desk, assistant, live updates | `netlify/server/index.js` → `server/` | Netlify Server (Express) |
| Users, sessions, reports, updates, notifications | `db/schema.ts`, migrations in `netlify/database/migrations/` | Netlify Database (Postgres) |
| Report photos | `server/reports.js` | Netlify Blobs (`report-photos` store) |
| Assistant language understanding | `server/assistant.js` | AI Gateway (Claude, no API key needed) |

Data is permanent: reports, accounts and photos survive restarts and redeploys. Netlify applies database migrations automatically on each deploy.

## Test accounts

Three **test accounts** are created when the `DEV_ACCOUNT_PASSWORD` environment variable is set (in Netlify: open Manage and search for "environment variables", scope it to Functions, then redeploy). All three use that password, and you can sign in with the ID or the email:

| Role | AUI ID | Email |
|---|---|---|
| Student | `110001` | `test.student@aui.ma` |
| Student | `110002` | `test.student2@aui.ma` |
| Staff | `900001` | `test.staff@aui.ma` |

These are test accounts, not real AUI accounts. The role (student or staff) comes from the account, never from the login form. If you change `DEV_ACCOUNT_PASSWORD` and redeploy, the test accounts switch to the new password.

## Run it locally

You need **Node.js 24 or newer** and the Netlify CLI.

```bash
npm install
netlify dev --port 8889     # → http://localhost:8889
```

`netlify dev` serves `public/` and runs the API with local Netlify Database and Blobs.

## Run the tests

```bash
npm test            # 27 unit tests (fast, no server or database needed)
npm run test:api    # 18 API tests against a running GoFind with a fresh, empty database
```

The API tests need the server's test password and the built-in assistant, for example:

```bash
DEV_ACCOUNT_PASSWORD=<test password> ASSISTANT_ENGINE=built-in netlify dev --port 8889
DEV_ACCOUNT_PASSWORD=<test password> GOFIND_URL=http://localhost:8889 npm run test:api
```

Never point the API tests at the live site: they create reports with the test accounts.

| Test file | Kind | What it checks |
|---|---|---|
| `tests/unit/validation.test.js` | Unit | Report form checks (empty, too short, exactly 10 characters, future date, bad phone), AUI ID / email sign-in rules, the five statuses |
| `tests/unit/matching.test.js` | Unit | Reading a description (category, colour, place, date) and scoring matches, including a regression test for the "blue sticker" bug |
| `tests/unit/assistant.test.js` | Unit | How the assistant reads a conversation: lost / found / status, brand and model, exact spot, the "Lost & Found desk" regression |
| `tests/api.test.js` | API / integration | Full workflows over HTTP: sign-in, roles, students blocked from staff pages, reports, tracking, live staff updates, duplicate protection, photos, and the assistant's behaviour (evals) |
| `tests/e2e_browser.py` | End-to-end (optional) | A real browser runs the student, staff and theme workflows. Needs Python + Playwright |

Unit tests cover the **deterministic** parts (input checks, calculations, text parsing). The **AI decisions** are covered by the assistant cases in `tests/api.test.js`, which act as our evals: it must ask before guessing, never invent a match, and never reveal another student's report.

## Project structure

```
├── public/                  Front end (served as static files)
│   ├── _headers             Security headers (strict Content Security Policy)
│   └── js/views/            One file per page: login, home, forms, My Reports, assistant, staff desk
├── netlify/
│   ├── server/index.js      Netlify Server entry: runs the API on /api/*
│   └── database/migrations/ Database migrations (applied by Netlify on deploy)
├── server/                  Back end (Node.js + Express)
│   ├── app.js               App setup, security headers, routes
│   ├── config.js            Settings from environment variables
│   ├── db.js                Netlify Database queries, report codes, test accounts
│   ├── auth.js              Sign-in, sessions, rate limiting, student/staff permissions
│   ├── reports.js           Reports: create, track, staff desk, photos (Netlify Blobs)
│   ├── assistant.js         AI assistant (built-in rules + Claude via AI Gateway)
│   ├── matching.js          Reads descriptions and scores possible matches
│   ├── events.js            Live updates (Server-Sent Events)
│   ├── statuses.js          The five statuses and what they mean
│   └── vocab.js             Categories, colours, campus areas
├── db/schema.ts             Database tables (Drizzle ORM)
├── drizzle.config.ts        Migration generator settings
├── tests/                   Unit, API and browser tests
└── .env.example             Every setting, with placeholders
```

After changing `db/schema.ts`, create a migration with `npx drizzle-kit generate --name <what_changed>`.

## Configuration

All settings are environment variables (see `.env.example`). **No passwords or API keys are stored in the code.**

| Variable | Purpose |
|---|---|
| `DEV_ACCOUNT_PASSWORD` | Password for the three test accounts. Without it, no test accounts are created |
| `ASSISTANT_ENGINE` | Optional. Set to `built-in` to switch off Claude and use only the rule-based assistant |
| `ANTHROPIC_MODEL` | Optional. Claude model for the assistant (default `claude-sonnet-5-5`). Matches and statuses always come from the database |
| `AUTH_PROVIDER` | `local` (test accounts, default) or `ldap` (AUI directory, needs the `LDAP_*` settings) |

## Known limitations

- Sign-in uses test accounts. Connecting real AUI accounts needs IT to provide the directory (LDAP) details; the code for it is in `server/auth.js` but untested against AUI.
- Notifications are in-app only (no email yet).
- Live updates reach browsers connected to the same server instance instantly; if Netlify runs several instances at once, other browsers see the change within 30 seconds.
- The smart drop-off box is a design idea, not built.
