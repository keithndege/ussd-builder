# USSD Builder vs Agent USSD: what is different

Written on 21 December 2026, by comparing this folder (`ussd-builder`) with `../agentussd`.
No API addresses, keys or passwords appear in this file.

---

## 1. The short answer

The two projects serve the same business journey, but they do not do the same job yet.

| | `agentussd` | `ussd-builder` |
|---|---|---|
| What it is | The **real** USSD app that agents dial | A **design and test tool** for USSD journeys |
| Talks to Africa's Talking | Yes | **No, not yet** |
| Real agents use it | Yes | No. Only the person building flows |
| The journey lives in | Code (`index.js`, written by hand) | Data (a drawing of boxes and arrows, saved in a database) |
| To change the journey | Edit the code and redeploy | Drag boxes on a canvas and save a new version |

Think of it this way: `agentussd` is the **shop that is open to customers**. `ussd-builder` is the
**workshop where you design and try out the shop's layout**. The workshop can copy the shop's
current layout (the "Existing USSD journey" template) and let you walk through it in a phone
simulator. But it cannot serve real callers yet, because the piece that would answer Africa's
Talking from a "Live" flow has not been built.

---

## 2. Bugs found in `agentussd` (fix these first)

These stop the production app from working. They are not differences in design.

### 2.1 The app crashes on start-up
At about line 2190 of `index.js` there is a leftover copy of the "Step 2B" status-check code.
It sits **outside** any function, so Node runs it the moment the file loads. It fails at once:

```
ReferenceError: statusSession is not defined   (index.js:2191)
```

This was checked by running a copy with fake settings (nothing was sent to any API).
`node --check index.js` does not catch it, because the code is valid syntax and only fails when it runs.

**Fix:** delete the duplicate block, from the second `// Step 2B` comment down to the stray
`return "END Invalid selection. Thank you.";` just above `// Main USSD application`.

### 2.2 `USSD_ENV` is missing from `agentussd/.env`
The `.env` file was updated on 21 December. It has `AGENT_TEST_URL`, `AGENT_PROD_URL` and
`AGENT_API_KEY`, but **no `USSD_ENV`**. The first thing `index.js` checks is:

```js
if (!["test", "production"].includes(USSD_ENV)) {
  throw new Error('USSD_ENV must be set to "test" or "production"');
}
```

**Fix:** add `USSD_ENV=test` to `agentussd/.env` while developing.

### 2.3 Small text bugs
- Main menu: `Hello, Jane!Select an option:` has no line break after the `!`.
- The registration phone prompt says `phone number(start with 07/01)`, with no space.
- "Next of kin succesfully created" is misspelled.
- `node_modules` is not installed in `agentussd`, so `dotenv` cannot load. Run `npm install` there.

---

## 3. How the two projects are built

| | `agentussd` | `ussd-builder` |
|---|---|---|
| Language | JavaScript (CommonJS) | TypeScript everywhere (ES modules) |
| Server | Node's built-in `http` module, port 3000 | NestJS API (port 4000) + Next.js UI |
| Size | One file, about 2,800 lines | About 45 source files split by job |
| Dependencies | `dotenv` only | NestJS, TypeORM, PostgreSQL, React Flow, Vitest and others |
| Where session state lives | Five in-memory `Map`s in the server process | Simulator sessions in memory; flows and versions in PostgreSQL |
| Database | None | PostgreSQL (in Docker) |
| Tests | None | 33 unit tests (validators, engine, template) |
| Login | Agents are checked by phone number via `check-agent` | **No login at all yet**. Run it only on your own computer |
| Planned hosting | AWS Lambda + API Gateway | Not decided |

**Why this matters:** `agentussd` keeps state in memory. On AWS Lambda each request may run on a
different machine, so that memory can be lost between steps of one USSD session. The builder will
face the same question when it starts serving real calls. Both will need a shared store
(for example a database or Redis) before going to Lambda.

---

## 4. Environment settings (`.env`)

| Setting | `agentussd` | `ussd-builder` |
|---|---|---|
| `USSD_ENV` | Required, but **missing** right now | In `api/.env`. The simulator only runs when it is `test` |
| `AGENT_TEST_URL` | Used when `USSD_ENV=test` | Used only by the simulator's "Test API" mode |
| `AGENT_PROD_URL` | Used when `USSD_ENV=production` | **Not used, on purpose.** The builder can never call production |
| `AGENT_API_KEY` | Required | Optional (only for "Test API" mode) |
| Database settings | None | `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` |
| Other | None | `PORT`, `CORS_ORIGINS`, and `NEXT_PUBLIC_API_URL` for the UI |
| Real `.env` files present? | Yes (`agentussd/.env`, kept out of Git) | **No.** Only the `.env.example` files exist |

To run the builder you still need to create three files from their examples:
`ussd-builder/.env`, `ussd-builder/api/.env` and `ussd-builder/web/.env.local`.

---

## 5. Test vs production

| | `agentussd` | `ussd-builder` |
|---|---|---|
| How it picks | `USSD_ENV` chooses the test or production URL | Two separate areas inside one app: **Sandbox** and **Live** |
| Editing | Change the code | Sandbox is editable. Live is read-only |
| Going live | Deploy new code | **Promote** a saved Sandbox version (you must type the flow name) |
| Undo | Redeploy old code | **Roll back** a Live flow to an older version |
| Fake API answers | Allowed only when `USSD_ENV=test` (rule in AGENTS.md) | "Mock replies" in the simulator. The simulator refuses to run unless `USSD_ENV=test` |

---

## 6. The journey itself

The builder's "Existing USSD journey" template (`api/src/templates/existing-journey.ts`)
redraws what `index.js` does. Most of it matches exactly.

### 6.1 What is the same
- **All 13 backend endpoints**, with the same query values (`companyRegionId=1`, `limit=500`, and so on).
- **The `ussd-api-key` header.** Like `index.js`, the builder leaves out `is_encrypted` for the two TDH calls.
- **Every request body**: lead, KYC, TDH, pump choice, next of kin, CDS1 (form 30, version 150, the
  same five answer keys) and conversion. Gender is sent in upper case. Depth and tank height default
  to 0, and a skipped farm size is left out.
- **How API replies are read**: "system down" (`_success_ === false`, 502, 503), "already exists"
  (409), "not found" (404 or an empty body), and errors. The `leadId` and lead name are found the same way.
- **Input checks**: phone (07/01 numbers become 254…), names, ID numbers (6–10 digits),
  measurements, whole numbers, future dates and date of birth (18 or older).
- **Wording**: almost all prompts and confirmation screens are word for word.

### 6.2 Differences the builder already lists (README and `TEMPLATE_NOTES`)

| Area | `agentussd` | `ussd-builder` |
|---|---|---|
| Lead source numbers | Start at **0** | Start at **1** |
| Provider search results | First 10 matches | 6 per page, with `98. More` |
| Pump price | `45,000` | `45000` |
| Picking a pump | By the pump's option number | By its position in the list |
| Cancel and some retry exits | Go back to the main menu | End the session |
| Lead at final stage (7) | Offers "Back to main menu" | Ends with a message |
| Agent check | Calls `check-agent` on every request | The simulator fills in a test agent |

### 6.3 Differences the builder does not list yet

| Area | `agentussd` | `ussd-builder` |
|---|---|---|
| Wrong phone number at registration | One retry, then `END Too many attempts.` | Asks again, with no limit |
| Invalid client first or last name | Ends the session | Asks again |
| Location length | Up to 80 characters | Up to 160 characters |
| Provider search | Needs at least 2 letters, says "No matching provider found", offers `99. Search again` | None of these |
| Status check, option 1 | Changes with the stage: "Perform KYC", "Add TDH", "Add Next of Kin Details", "Continue to CDS", "Proceed to conversion" | Always "Continue to next stage" |
| Pump menu | Has `0. Return to main menu` | No such option |
| TDH calculation fails | Shows the API's own error message | Shows a fixed message |
| Registration fails a second time | Ends the session | Lets you retry again |
| Confirm screen | `First Name:`, `Last Name:`, `Lead Source:` on separate lines | `Name:` and `Source:` |
| Dates ("today") | Worked out in UTC | Worked out in Nairobi time, which is correct between midnight and 3 am |

None of these change **what is sent to the backend**. They change what the agent sees and how
forgiving the menus are. So testing in the builder's simulator will feel slightly different
from dialling the real code.

---

## 7. What the builder needs before it can replace `agentussd`

1. **An Africa's Talking endpoint.** A route that receives `sessionId`, `phoneNumber` and `text`,
   runs the **Live** flow and answers `CON …` or `END …`. Today the builder has no such route.
2. **Agent verification.** Call `check-agent` at the start of every session, as `index.js` does.
3. **The production URL, used safely.** The Live runtime would need `AGENT_PROD_URL`. The
   simulator must keep using only `AGENT_TEST_URL`.
4. **Login and roles** for the builder screens: anyone may edit Sandbox, only admins may promote.
5. **Database migrations** instead of `synchronize` (which creates tables automatically).
6. **Shared session storage**, so a USSD session survives on AWS Lambda.
7. **Close the gaps in section 6.3**, or decide on purpose to keep the new behaviour.
8. **Run both side by side in test** and compare the screens step by step before switching over.

---

## 8. Suggested order of work

1. Fix `agentussd`: add `USSD_ENV=test`, run `npm install`, remove the duplicate block (section 2).
2. Create the three `.env` files for the builder and run it locally (section 4).
3. Decide which differences in section 6.3 should be fixed in the template.
4. Plan the Africa's Talking runtime (section 7) as its own step.

---

## 9. Stage 3 decisions (22 December 2026)

Each difference in sections 6.2 and 6.3 was reviewed. The template in
`api/src/templates/existing-journey.ts` now follows these choices, and each one has a test in
`api/src/engine/engine.spec.ts`.

| Difference | Decision | What the agent sees now |
|---|---|---|
| Retry limits (phone, names, second failed registration) | **Keep the builder** | Wrong answers are asked again, with no limit |
| Provider search | **Old checks + paging** | "Enter at least 2 characters.", "No matching provider found.", `99. Search again`; matches paged 6 at a time |
| Status check, option 1 | **Old stage names** | "Perform KYC", "Add TDH", "Add Next of Kin Details", "Continue to CDS", "Proceed to conversion"; stage 7 offers "Back to main menu" |
| Cancel / retry exits, pump menu `0`, final stage | **Return to main menu** | Cancel on the KYC, next of kin, CDS1 and conversion confirm screens, and "Return to main menu" after a failed save, go to the main menu. The pump menu has `0. Return to main menu` |
| Lead source numbers, pump picking | **Builder style** | Lists start at 1 and are picked by position |
| Pump price | **Old format** | `45,000` |
| Confirm screen | **Old layout** | `First Name:`, `Last Name:`, `Lead Source:` on separate lines; `Provider:` only when there is one |
| TDH calculation fails | **Old behaviour** | The backend's own message, or the fixed message when it gives none |
| Location length | **Keep 160** | Up to 160 characters |
| Dates | **Keep Nairobi time** | Correct between midnight and 3 am |
| "Failed to save" wording | **Old wording** | e.g. "KYC details could not be saved." |

Still different on purpose: the pump option `tag` (index.js adds " (tag)" after the price when the
backend sends one) is not shown, and the provider list header is "Matching providers:" without the count.
Agent verification (`check-agent`) is built in Stage 4.

To get these changes into a Sandbox flow, copy the "Existing USSD journey" template to Sandbox again.
