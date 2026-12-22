# USSD Builder

Design USSD flows by dragging steps onto a canvas, test them in a phone simulator, then promote a saved version from **Sandbox** to **Live**.

- `api/` is NestJS with PostgreSQL. It stores flow designs, versions and the Sandbox/Live rules, and runs the simulator.
- `web/` is Next.js with React Flow. It has the white and orange drag-and-drop canvas.
- Everything is TypeScript.

## What it is, and what it is not (yet)

It is a builder and a tester. Flows saved here are **not yet connected to Africa's Talking**. Your production USSD still runs on `index.js`, which this project never touches. "Live" means "promoted and frozen", ready for a future step where the API runs live flows for real callers.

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

## Step types

| Step | Use it for |
|---|---|
| Menu | Numbered choices, or a list from an API call (paged 6 at a time with 98 more and 97 back) |
| Question | A typed answer, checked as phone, name, ID number, measurement, whole number, future date or date of birth |
| Confirm | 1 confirm, 2 cancel |
| Message | Show text, then go on |
| End | Close the session |
| API call | GET or POST to your backend, with exits for Success, Not found, Already exists, System down and Error |
| Condition | Branch yes or no on a saved value |

Saved answers are inserted with `{{name}}`. Reach into an API response with dots (`{{lead.leadId}}`). In JSON bodies use `{{count:number}}` for a number, `{{farmSize:optional}}` for a number that is left out when skipped, and `{{gender:upper}}` for upper case. After a lead API call, `{{lead.leadId}}` and `{{lead.leadName}}` always work, whichever shape the backend answers with.

Dates are checked in the Africa/Nairobi time zone.

## How the existing journey template differs from `index.js`

- Lists from the API are numbered from 1 (index.js numbers lead sources from 0).
- Provider search shows matches six at a time.
- Cancel and some retry exits end the session, where index.js returns to the main menu.
- Pump prices show without thousands separators, and pumps are picked by list position.
- A lead at the final stage ends with a message instead of offering "Back to main menu".
- The agent is filled in by the simulator. In index.js `check-agent` verifies them first.

## Tests and builds

```bash
cd api && npm test && npm run build     # 33 unit tests on validators, engine and the template
cd web && npm run build
```

## Before this goes near production

- Add login and roles (anyone may edit Sandbox, only admins may promote).
- Replace `synchronize` with database migrations (it creates tables automatically, which is fine for learning).
- Build the runtime that answers Africa's Talking callbacks from Live flows.
- Run the API behind HTTPS and keep `.env` out of Git.

## Layout

```
api/src/engine      flow walker, validators, templating, graph checks
api/src/flows       entities, Sandbox/Live rules, promote, rollback
api/src/simulator   sessions, mock and test-API calls
api/src/templates   your existing journey as a flow
web/src/app         dashboard, flow editor, template viewer
web/src/components  canvas, palette, inspector, simulator, versions
```
