---
name: code-change-analysis
description: Analyzes the current Git changes (staged, unstaged, untracked and the branch's commits vs an optional base ref, default main) and writes a fixed-format report of affected components, risks with severity, and recommended tests. Use before a review, commit or PR, or when asked what a change impacts. Read-only.
argument-hint: "[base-ref]"
allowed-tools: Read, Grep, Glob, Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git show:*), Bash(git merge-base:*), Bash(git rev-parse:*), Bash(git branch --show-current)
---
# Code change analysis

Project context (stack, layout, rules, facts) comes from CLAUDE.md. Read it
first and apply it; do not restate it in the report.

## Rules
- Read-only. Never edit, create or delete files, and never run a command that
  changes the repo, the index or the working tree (no add, commit, checkout,
  stash, reset, restore, `--output`), and no tests, builds or installs.
- Contracts are the source of truth. A mismatch with /contracts is a finding,
  never something to fix or to propose changing the contract for.
- Every finding cites evidence: `file:line` or a diff hunk. Anything you could
  not verify goes under Assumptions, not Risks.

## Base ref
`BASE` is the first argument ($ARGUMENTS) if given, otherwise `main`. Check it
with `git rev-parse --verify BASE`; if it does not resolve, stop and say so
instead of falling back silently.

## Procedure
1. Collect every change source, and say in the report which ones were empty:
   - `git status --short`
   - staged: `git diff --cached`
   - unstaged: `git diff`
   - branch commits: `git log --oneline BASE..HEAD` and `git diff BASE...HEAD`
   - untracked: Git shows no diff for these, so read the relevant ones in full
     with Read (source, tests, specs, contracts, config). List but skip
     generated or local files (build output, test-results, reports, *.db, logs).
   Start with `--stat` on each diff; read full hunks only for files that matter.
2. Classify each changed file by component, using the layout in CLAUDE.md.
3. Consult other sources only when relevant:
   - contracts: when routes, request/response shapes, validation or shared types change
   - specs/tasks: when behaviour tied to an acceptance criterion changes
   - existing tests: to check whether the changed code is already covered
4. Rate each risk:
   - **High**: breaks the contract or shared types, unsafe schema change, data
     loss, or breaks compatibility with existing (pre-tags) DBs.
   - **Medium**: changed behaviour without a test, missing validation, or an
     unhandled edge case from the spec.
   - **Low**: maintainability, naming, dead code.
5. Recommend tests at the lowest level that proves the behaviour, each tied to a
   risk or AC.

## Report format (always this, in this order; write "None" for empty sections)

# Change analysis: `<current branch>` vs `BASE`
Use the resolved ref name, e.g. `feature/tags vs main` or `HEAD vs v1.2.0`.

### Summary
Scope analyzed (BASE and its short SHA, staged / unstaged / untracked / N
commits since BASE) and a one-paragraph verdict.

### Affected components
| Component | Files | Change type |

### Risks
| Severity | Risk | Evidence | Spec AC / contract |

### Recommended tests
| Level (unit / API / component / E2E) | Scenario | Covers |

### Assumptions and open questions
