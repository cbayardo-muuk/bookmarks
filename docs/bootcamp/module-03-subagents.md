# Module 03 — Subagents: review → regression test

## Goal
Find a defect in the uncommitted change with a read-only reviewer subagent. Then have a second
subagent turn one finding into a regression test. The main session only delegates and relays.

## Roles and tools
| Role | Defined in | Tools | Job in this session |
|---|---|---|---|
| Main session | — | all | Delegates, passes findings between agents, reports results |
| `code-reviewer` | `.claude/agents/code-reviewer.md` | Read, Grep, Glob, Bash | Read-only analysis of the changes vs `HEAD` |
| `test-engineer` | `.claude/agents/test-engineer.md` (model: sonnet) | Read, Write, Edit, Bash, Grep, Glob | Writes the regression test for F-1 and runs the web tests |

Reused skill: `code-change-analysis`. `code-reviewer` used it with base ref `HEAD`, so it analysed
only the uncommitted working tree.

## Constraints
- `code-reviewer`: no file edits, no test runs.
- `test-engineer`: F-1 only. Append to `web/src/search.test.ts` only. No app code changes, no fix,
  no edits to existing tests, no commit, no other agents.
- Ownership exception: the agent file gives web-level tests to `frontend-dev` and would only return
  a handoff. The user asked for the test in `web/src/search.test.ts`, so the main session granted
  `test-engineer` a one-time exception, limited to appending cases to that file.

## Isolated context
Each subagent starts with a fresh context. It knows only its agent definition and the prompt the main
session writes. Its tool calls and file reads stay out of the main context; only its final report
comes back. Findings therefore had to be copied in full into the `test-engineer` prompt, together
with the feature name (`search`).

## Controlled defect
An uncommitted one-line change in `web/src/search.ts:20`:
```diff
- foldAscii(bookmark.url)
+ foldAscii(bookmark.url.split("#")[0])
```
The client's `matchesSearch` ignores the URL fragment. The server (`server/src/bookmarks.ts:196-200`)
still matches the full stored URL, which `contracts/openapi.yaml` and `specs/search.md` D21 require.

## Real findings (code-reviewer)
| ID | Severity | Finding | Evidence / ref |
|---|---|---|---|
| F-1 | blocker | Client matches only the URL before `#`; a new bookmark that matches only in the fragment wrongly clears the active search | Diff vs server `url LIKE`; D17, D21, D22, D26, AC54–AC57 |
| F-2 | should-fix | A term containing `#` (e.g. `page#intro`) can never match the URL on the client | `specs/search.md` lines 116–118, D4, AC12–AC14 |
| F-3 | should-fix | No test covers URLs with a fragment | `grep "#"` in `search.test.ts` found nothing |
| F-4 | nit | Trailing whitespace; doc comment at lines 8–10 still says "full url" | Diff hunk |

## Severity normalization
The reviewer's risk table used High/Medium/Low. Its findings table for `test-engineer` already used
blocker/should-fix/nit, the scale in the `test-engineer` input format. F-1 was passed on as
`blocker` with its description and evidence unchanged.

## Generated test
Appended to the existing `describe` block in `web/src/search.test.ts`, using the file's `bm()` helper:
```ts
it("F-1 / D21: matches a term that only appears in the URL fragment", () => {
  expect(matchesSearch(bm("Notes", "https://x.com/page#intro"), "intro")).toBe(true);
  expect(matchesSearch(bm("Notes", "https://x.com/page#intro"), "page#intro")).toBe(true);
  expect(matchesSearch(bm("Notes", "https://x.com/page#intro"), "nope")).toBe(false);
});
```
`nope` is a negative control, so a "fix" that matches everything still fails.

## RED → GREEN (`npm run test:web`)
- **RED** (from `test-engineer`, defect present): `Tests 1 failed | 177 passed (178)`, duration 2.89s.
  Only the new test failed: `expected false to be true` at `src/search.test.ts:96`.
- **GREEN** (run by the user after restoring the file): 178 passed, 0 failed, 7.10s.

We restored `web/src/search.ts` to `HEAD`, removing the controlled defect, and kept
`web/src/search.test.ts` as a permanent regression test.

## Sequence
```mermaid
sequenceDiagram
  actor U as User
  participant M as Main session
  participant R as code-reviewer
  participant T as test-engineer
  U->>M: Review changes vs HEAD
  M->>R: Prompt (base HEAD, read-only)
  R->>R: code-change-analysis skill
  R-->>M: Findings F-1..F-4
  M-->>U: Full findings table
  U->>M: Delegate F-1 only
  M->>T: F-1 row + feature + one-time exception
  T->>T: Append test, npm run test:web
  T-->>M: RED: 1 failed, 177 passed
  M-->>U: File, test, run output
  U->>U: Restore search.ts, rerun: GREEN 178 passed
```

## Not covered
- Server tests (`npm run test:server`) and E2E (`npm run test:e2e`) were not run.
- F-2, F-3 and F-4 have no dedicated tests yet. The new test also exercises `page#intro`, which
  touches F-2.

## Caveat: instructions are not a sandbox
"Read-only" and "only this file" were prompt and agent-definition rules, not enforced permissions.
`code-reviewer` has Bash, and `test-engineer` has Write/Edit across the repo. Compliance was checked
afterwards with `git status`, not prevented by the harness.
