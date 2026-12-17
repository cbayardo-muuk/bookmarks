# Bookmarks app

## Stack
- TypeScript monorepo, npm workspaces `server` + `web` (root package.json).
- /server: Express 4 + better-sqlite3 + zod, run with tsx. /web: React 18 + Vite 5.
- Vitest for unit/integration (server uses supertest, web uses jsdom + Testing Library).
- Playwright for E2E in /tests/e2e.

## Layout
/specs feature specs with ACs (PM-owned)
/contracts openapi.yaml + types.ts (architect-owned; keep both in sync)
/tasks task briefs, one file per task (format: tasks/TEMPLATE.md)
/server backend · /web frontend · /tests cross-cutting tests
.claude/agents/ agent roles

## Commands
```
npm run dev            # server :3001 + web :5173 (Vite proxies /bookmarks, /health)
npm run test:server | npm run test:web | npm test
npm run test:e2e       # needs `npm run e2e:install` once; uses ports 3001, 3002, 5173
npm run build -w web   # only typecheck available (web only)
```

## Facts
- DB file: env DB_PATH (default data.db). Schema lives in server/src/db.ts:
  idempotent CREATE IF NOT EXISTS + guarded ALTER; there is no migration tool.
- Server and web import shared types from contracts/types.ts.
- Tests sit next to the code as *.test.ts(x).
- E2E runs on 1 worker, with a "legacy" server on a pre-tags DB.

## Rules
1. Run the relevant tests before saying a task is done. Paste the result.
2. Never change files in /contracts unless you are the architect.
3. If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
4. Small commits with clear messages; never commit failing tests.

## Read on demand
- API shape / validation → contracts/openapi.yaml, contracts/types.ts
- Feature ACs → specs/<feature>.md
- Your task → tasks/NNN-*.md
- UI choices already made → tasks/ui-decisions.md
- Agent roles & handoffs → .claude/agents/*.md, agents-nodes.md
- E2E setup, ports, fixtures → tests/e2e/playwright.config.ts, tests/e2e/helpers.ts
