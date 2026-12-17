# USSD Builder: AI Development Instructions

A visual builder for USSD flows. NestJS API (`api/`) with PostgreSQL, Next.js UI (`web/`).
It sits beside the production USSD app (`index.js`) and does not change it.

## Language
- TypeScript only, in both apps: source, config and tests. No `.js` or `.mjs` source files.
- The API is an ES module project. Relative imports end in `.js` (this is how TypeScript ESM works).

## Security: mandatory
- NEVER display, print or copy API keys, tokens, passwords or real API base URLs.
- All environment-specific values come from `.env` files. `.env` stays out of Git.
- Use placeholders such as `YOUR_TEST_API_URL` in examples.
- Do not log customer personal information (phones, ID numbers, dates of birth, request or response bodies).

## Environments
- Sandbox and Live are rows separated by the `environment` column. The server decides what is allowed.
- Live flows are read-only. They arrive only by promoting a saved Sandbox version.
- The simulator runs only when `USSD_ENV=test`, and its "Test API" mode only ever uses `AGENT_TEST_URL`.
- Never let simulated responses run in production.

## Working rules
- Read the code before changing it. Make small, targeted changes.
- Do not add dependencies without explaining why.
- Never assume an endpoint or payload. Confirm against `index.js` or ask.
- Run `npm test` and `npm run build` in `api/`, and `npm run build` in `web/`, before calling work done.
- The user is learning: explain in plain language, one step at a time.
