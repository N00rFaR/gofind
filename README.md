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

## Run it locally

You need **Node.js 20 or newer** (`node -v`).

```bash
git clone <this repository>
cd gofind
npm install
cp .env.example .env        # then edit .env: set DEV_ACCOUNT_PASSWORD to any password
npm start                   # → http://localhost:3000
```

Three **test accounts** are created on first start, all using the `DEV_ACCOUNT_PASSWORD` you chose. You can sign in with the ID or the email:

| Role | AUI ID | Email |
|---|---|---|
| Student | `110001` | `test.student@aui.ma` |
| Student | `110002` | `test.student2@aui.ma` |
| Staff | `900001` | `test.staff@aui.ma` |

These are test accounts, not real AUI accounts. The role (student or staff) comes from the account, never from the login form.

## Run the tests

```bash
npm test            # all 45 tests: 27 unit tests + 18 API tests
npm run test:unit   # only the unit tests (fast, no server needed)
npm run test:api    # only the API tests (starts a throwaway server)
```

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
gofind/
├── server/              Back end (Node.js + Express)
│   ├── index.js         App setup, security headers, routes
│   ├── config.js        Settings from environment variables
│   ├── db.js            SQLite database: users, reports, updates, notifications
│   ├── auth.js          Sign-in, sessions, student/staff permissions
│   ├── reports.js       Reports: create, track, staff desk, photos
│   ├── assistant.js     AI assistant (built-in, optional Claude)
│   ├── matching.js      Reads descriptions and scores possible matches
│   ├── events.js        Live updates (Server-Sent Events)
│   ├── statuses.js      The five statuses and what they mean
│   └── vocab.json       Categories, colours, campus areas
├── public/              Front end (HTML, CSS, JavaScript, AUI logo)
│   └── js/views/        One file per page: login, home, forms, My Reports, assistant, staff desk
├── tests/
│   ├── unit/            Unit tests
│   ├── api.test.js      API tests
│   └── e2e_browser.py   Browser test
├── .env.example         Every setting, with placeholders (copy to .env)
├── render.yaml          Hosting setup for Render
└── Dockerfile           Container build (used for hosting on Hugging Face Spaces)
```

## Configuration

All settings are environment variables (see `.env.example`). **No passwords or API keys are stored in the code.**

| Variable | Purpose |
|---|---|
| `DEV_ACCOUNT_PASSWORD` | Password for the three test accounts. Without it, no test accounts are created |
| `ANTHROPIC_API_KEY` | Optional. Lets Claude help the assistant understand messages; matches and statuses always come from the database |
| `NODE_ENV=production` | Secure cookies and HTTPS-only settings when hosted |
| `TRUST_PROXY` | Set to `1` when hosted behind a proxy (Hugging Face, Render) |

## Hosting

The live app runs on **Hugging Face Spaces** (free) using the `Dockerfile`. The Space builds straight from this repository. On the free plan the app sleeps when nobody uses it, so **the first visit can take a minute**, and the database starts fresh after each restart.

`render.yaml` is also included for hosting on Render instead.

## Known limitations

- Sign-in uses test accounts. Connecting real AUI accounts needs IT to provide the directory (LDAP) details; the code for it is in `server/auth.js` but untested against AUI.
- Notifications are in-app only (no email yet).
- The smart drop-off box is a design idea, not built.
