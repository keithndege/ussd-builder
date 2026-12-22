# USSD Builder

Design USSD flows by dragging steps onto a canvas, test them in a phone simulator, then promote a saved version from **Sandbox** to **Live**.

- `api/` is NestJS with PostgreSQL. It stores flow designs, versions and the Sandbox/Live rules, and runs the simulator.
- `web/` is Next.js with React Flow. It has the white and orange drag-and-drop canvas.
- Everything is TypeScript.

## What it is, and what it is not (yet)

It is a builder, a tester and a USSD runtime. Flows are designed and tested in Sandbox, promoted to Live, and a Live flow linked to a USSD code answers real Africa's Talking calls (see "Answering real calls" below). Until you point the Africa's Talking callback here, your current USSD service is untouched.

The builder has **no login yet**. Run it on your own computer or a private network only.

## Run it

You need Node.js 20 or newer and Docker.

1. **Database.** In this folder:
   ```bash
   cp .env.example .env        # then edit the three values; pick your own password
   docker compose up -d
   ```
   The compose file publishes PostgreSQL on host port 5433 by default so it does not conflict with projects using 5432. Set `DB_HOST_PORT` in the root `.env` if 5433 is also in use.
2. **API.**
   ```bash
   cd api
   cp .env.example .env        # match the DB values; add AGENT_TEST_URL and AGENT_API_KEY if you want "Test API" mode
   npm install
   npm run start:dev           # http://localhost:4000/api/health should say connected
   ```
   For a host-running API, `DB_PORT` must match the published host port (5433 by default). Docker containers that connect to this database by Compose network would still use port 5432 internally.
3. **UI.**
   ```bash
   cd web
   cp .env.example .env.local
   npm install
   npm run dev                 # prints the address, e.g. http://localhost:3000 (moves to the next free port if busy)
   ```

Open the address `npm run dev` printed. Use **View the journey** to see your existing `index.js` flow drawn on the canvas, then **Copy to Sandbox** to edit a copy.

## How Sandbox and Live work

| | Sandbox | Live |
|---|---|---|
| Edit the canvas | Yes | No, read-only |
| Phone simulator | Yes | No |
| Save versions | Yes | No |
| How a flow gets there | Create it, or copy a template | Promote a saved Sandbox version |
| Undo a mistake | Open an older version | Roll back (saved as a new version) |

Promote and roll back ask you to type the flow name. The server enforces every rule above, so the UI cannot bypass them.

## The simulator

- **Mock replies:** nothing leaves your computer. Each API step returns the mock result you set on it (Success, Already exists, System down, and so on).
- **Test API:** calls the backend at `AGENT_TEST_URL`. It can never reach the production URL.
- It only runs when the API has `USSD_ENV=test`. In `production` mode it answers 403.
- The step being run glows green on the canvas.

Screen steps can offer **0. Back** to the previous screen (a switch in their settings).

## Signing in

Everyone signs in with a work email and password (a temporary setup until Google Workspace
sign-in is approved; the same accounts and roles will carry over).

- **First time:** put a code you make up (16+ characters) in `AUTH_SETUP_CODE` in `api/.env`, restart
  the API, open the web app, and choose **Create the first admin**.
- **Editors** build and test in Sandbox. **Admins** can also promote, roll back, link USSD codes and
  manage people on the **Users** page.
- New people get a temporary password from an admin and choose their own at first sign-in.
- 5 wrong passwords lock an account for 15 minutes (an admin can clear it by setting a temporary password).
- Each saved, promoted or rolled-back version, and each linked code, records who did it.
- The Africa's Talking callback does not need a sign-in; the secret in its address protects it.

## Reports

The **Reports** page (link in the header) shows sessions answered by Live flows: sessions per day,
where agents drop off, average time to finish, and a list you can filter by flow and by how each
session ended (completed, dropped, refused, error, resumed later).

What is kept per session: the flow and version, the steps walked, the last step, timings, how it
ended, and the **last 3 digits** of the agent's number. Typed answers and full numbers are never kept.
A session with no reply for 10 minutes is marked *dropped*. Logs are deleted after
`LOG_RETENTION_DAYS` (90 by default).

## Answering real calls (Africa's Talking)

1. In `api/.env` set `USSD_CALLBACK_SECRET` to a long random value (`openssl rand -hex 32`).
2. On the **Live** page, under **USSD codes**, link a code such as `*384*123#` to a Live flow.
3. In Africa's Talking, set the callback URL to `https://<your server>/api/ussd/callback/<the secret>`.

How it behaves:

- Every new session first checks the agent with `check-agent`. Unknown numbers and backend problems get the same messages as index.js.
- The runtime uses `AGENT_TEST_URL` when `USSD_ENV=test` and `AGENT_PROD_URL` only when `USSD_ENV=production`. The simulator only ever uses the test URL.
- Sessions are kept in PostgreSQL, so a restart mid-session is fine. Typed answers are deleted as soon as a session ends, and every session row is deleted 10 minutes after its last request.
- A repeated request gets the same reply without calling the backend again, so nothing is saved twice.
- A session keeps the Live version it started on, even if a new version is promoted meanwhile.
- If an agent's session drops and they dial the same code again within 10 minutes, they are asked "1. Continue where you left off / 2. Start again". The number is matched by a keyed hash, never stored as is.
- The log shows how long each reply took. Phone numbers, answers and bodies are never logged. The Live page shows average and slowest reply times.

Try it locally (with `USSD_ENV=test`, so only the test backend is called):

```bash
curl -X POST http://localhost:4000/api/ussd/callback/$USSD_CALLBACK_SECRET \
  -d sessionId=test-1 -d phoneNumber=%2B2547XXXXXXXX -d 'serviceCode=*384*123%23' -d text=
```

## Step types

| Step | Use it for |
|---|---|
| Menu | Numbered choices, or a list from an API call (paged 6 at a time with 98 more and 97 back). A list can have extra choices such as `99. Search again` or `0. Return to main menu` |
| Question | A typed answer, checked as phone, name, ID number, measurement, whole number, future date, date of birth, or your own pattern with its own message |
| Confirm | 1 confirm, 2 cancel |
| Message | Show text, then go on |
| End | Close the session |
| API call | GET or POST to a named connection (`agent` by default, more in `api/.env`), with exits for Success, Not found, Already exists, System down and Error. Only reads (GET) are retried |
| Condition | Branch yes or no on a saved value |

Saved answers are inserted with `{{name}}`. Reach into an API response with dots (`{{lead.leadId}}`). Use `{{price:comma}}` to show 45000 as 45,000. In JSON bodies use `{{count:number}}` for a number, `{{farmSize:optional}}` for a number that is left out when skipped, and `{{gender:upper}}` for upper case. After a lead API call, `{{lead.leadId}}` and `{{lead.leadName}}` always work, whichever shape the backend answers with.

Dates are checked in the Africa/Nairobi time zone.

## How the existing journey template differs from `index.js`

These were reviewed one by one in Stage 3 (see COMPARISON.md, section 9). What is left on purpose:

- Lists from the API are numbered from 1 and picked by position (index.js numbers lead sources from 0 and picks pumps by option number).
- Provider search shows every match six at a time, where index.js shows the first 10.
- Wrong answers are asked again with no limit, where index.js ends the session after some mistakes.
- Location answers can be up to 160 characters (index.js: 80).
- The agent is filled in by the simulator. In index.js `check-agent` verifies them first.

## Tests and builds

```bash
cd api && npm test && npm run build     # validators, engine, flow check, the template, CORS
cd web && npm test && npm run build     # canvas editing: reorder, insert, move, copy, tidy
```

## Before this goes near production

- Add login and roles (anyone may edit Sandbox, only admins may promote).
- Replace `synchronize` with database migrations (it creates tables automatically, which is fine for learning).
- Run the API behind HTTPS and keep `.env` out of Git.

## Layout

```
api/src/engine      flow walker, validators, templating, graph checks
api/src/flows       entities, Sandbox/Live rules, promote, rollback
api/src/simulator   sessions, mock and test-API calls
api/src/runtime     Africa's Talking callback, agent check, sessions in PostgreSQL, USSD codes
api/src/templates   your existing journey as a flow
web/src/app         dashboard, flow editor, template viewer
web/src/components  canvas, palette, inspector, simulator, versions
```
