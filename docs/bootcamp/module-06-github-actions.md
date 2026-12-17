# Module 06 — Continuous Integration with GitHub Actions

## Objective
Add a CI pipeline that runs on every Pull Request and blocks broken changes before they reach
`main`. The pipeline runs the same checks a developer runs locally (see `CLAUDE.md` → Commands):

- static analysis (TypeScript typecheck of `server`, `tsc` + `vite build` of `web`),
- unit and integration tests (Vitest for `server` and `web`),
- end-to-end tests (Playwright on Chromium),
- and it keeps the Playwright reports as downloadable artifacts.

The workflow lives in `.github/workflows/ci.yml`. No application code, contracts or tests were
changed to support it.

## What CI is
Continuous Integration means every change is built and tested automatically, in a clean
environment, before it is merged. A change only counts as "green" when that environment says so,
not when it works on one laptop. In GitHub Actions this environment is a fresh virtual machine
(a **runner**) created for each job and thrown away afterwards.

## Architecture

```mermaid
flowchart TD
  PR[Pull Request<br/>opened / synchronize / reopened] --> WF[Workflow: Continuous Integration]
  WF --> CG{Concurrency group<br/>ci-pr-&lt;PR number&gt;}
  CG -- newer run cancels older --> CHECKS

  subgraph CHECKS[Job: checks · ubuntu-latest · 15 min]
    C1[Checkout] --> C2[Set up Node.js 20 + npm cache]
    C2 --> C3[npm ci]
    C3 --> C4[Typecheck backend]
    C3 --> C5[Build frontend]
    C3 --> C6[Server tests]
    C3 --> C7[Web tests]
  end

  CHECKS -- needs: checks<br/>only if successful --> E2E

  subgraph E2E[Job: e2e · ubuntu-latest · 20 min]
    E1[Checkout] --> E2[Set up Node.js 20 + npm cache]
    E2 --> E3[npm ci]
    E3 --> E4[Install Chromium --with-deps]
    E4 --> E5[npm run test:e2e]
    E5 --> E6[Upload Playwright artifacts]
  end

  E6 --> ART[(Artifact<br/>playwright-pr-N-attempt-M<br/>14 days)]
  CHECKS --> STATUS[PR status checks]
  E2E --> STATUS
```

The four steps after `npm ci` in `checks` run one after another (steps in a job are always
sequential). The diagram fans them out because each one depends only on `npm ci`, not on the
step before it (see [Exit codes](#exit-codes-and-how-failures-propagate)).

## YAML structure

A workflow file has three levels: the **workflow** (`name`, `on`, `permissions`, `concurrency`),
its **jobs**, and the **steps** inside each job.

```yaml
name: Continuous Integration

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read

concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  checks:
    ...
  e2e:
    needs: checks
    ...
```

## Triggers (`on`)

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened]
```

| Activity type | When it fires |
|---|---|
| `opened` | A PR is created |
| `synchronize` | New commits are pushed to the PR branch |
| `reopened` | A closed PR is reopened |

There is **no** `push` trigger, so a direct push to `main` (or to a branch without a PR) does not
run CI. For `pull_request`, GitHub checks out the **merge commit** of the PR branch into the base
branch, so the tests run against the code as it would look after merging.

## Jobs and runners

| Job | Runner | Timeout | Depends on |
|---|---|---|---|
| `checks` | `ubuntu-latest` | 15 min | — |
| `e2e` | `ubuntu-latest` | 20 min | `checks` |

```yaml
jobs:
  checks:
    runs-on: ubuntu-latest
    timeout-minutes: 15
```

- `runs-on: ubuntu-latest` uses a GitHub-hosted Linux runner. Each job gets its **own** fresh VM,
  so `e2e` does not see the `node_modules` installed by `checks`: it repeats checkout, Node setup
  and `npm ci`.
- `timeout-minutes` stops a job that hangs (for example a Playwright `webServer` that never
  becomes ready) instead of waiting for GitHub's default 6-hour limit.

## Steps: `uses`, `with`, `run`

A step either runs a published **action** (`uses`), optionally with inputs (`with`), or runs a
shell command (`run`).

```yaml
      - name: Checkout
        uses: actions/checkout@v4          # action from the Marketplace, pinned to major v4

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:                              # inputs for the action
          node-version: 20
          cache: npm

      - name: Install dependencies
        id: install                        # lets later steps read steps.install.outcome
        run: npm ci                        # shell command on the runner
```

| Key | Meaning | Used here for |
|---|---|---|
| `uses` | Runs an action, `owner/repo@ref` | `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4` |
| `with` | Inputs for that action | Node version, npm cache, artifact name/path/retention |
| `run` | A shell command (`bash` on Linux) | `npm ci`, typecheck, build, tests |
| `id` | A name other steps can refer to | `install` |
| `if` | Condition to run the step | Keep running checks after a failure; always upload artifacts |

Actions are pinned by **major tag** (`@v4`), not by commit SHA. See [Security](#security).

## Variables and contexts

The workflow has no `env:` block. It only reads values from GitHub **contexts** through
`${{ ... }}` expressions:

| Expression | Value | Used in |
|---|---|---|
| `github.event.pull_request.number` | PR number | Concurrency group, artifact name |
| `github.run_attempt` | 1 for the first run, 2+ for re-runs | Artifact name |
| `steps.install.outcome` | `success`, `failure`, `cancelled` or `skipped` | `if` of the `checks` steps |

GitHub also sets default environment variables on every runner. One of them matters here:
`CI=true`. The Playwright config reads it:

```ts
// tests/e2e/playwright.config.ts
forbidOnly: !!process.env.CI,
```

So a test left as `test.only(...)` fails the E2E run in CI instead of silently skipping every
other test.

## Secrets and `GITHUB_TOKEN`

- **No repository secrets are used.** The app needs no API keys, and the E2E tests use local
  SQLite files in a temp directory.
- **`GITHUB_TOKEN`** is created by GitHub for every run and expires when the job ends. The
  workflow never references it directly, but `actions/checkout` uses it by default
  (`token: ${{ github.token }}`) to clone the repository, and `actions/upload-artifact` uses the
  run's own credentials to store the artifact.
- For PRs **from forks**, GitHub does not pass repository secrets and gives `GITHUB_TOKEN`
  read-only access, whatever the workflow asks for.

## Permissions

```yaml
permissions:
  contents: read
```

This sets the `GITHUB_TOKEN` scope for every job. With a top-level `permissions` block, every
scope **not** listed is `none`. The token can read the repository and nothing else: it cannot
push, comment on the PR, create releases or change issues. This follows least privilege: the
pipeline only needs to check out code.

Uploading artifacts does not need an extra permission, because it goes through the Actions
runtime, not through the `contents` API.

## Dependency installation: `npm ci`

```yaml
      - name: Install dependencies
        id: install
        run: npm ci
```

`npm ci` is used instead of `npm install` because it:

- installs **exactly** what `package-lock.json` says, and fails if `package.json` and the lockfile
  disagree, so CI never picks up dependency versions nobody reviewed;
- deletes any existing `node_modules` first, so the install is always clean;
- never writes to `package-lock.json`.

With npm workspaces, one `npm ci` at the root installs `server` and `web` together.

## Cache

```yaml
      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
```

`cache: npm` makes `setup-node` save and restore npm's **download cache** (`~/.npm`), keyed on a
hash of `package-lock.json`. On a cache hit, `npm ci` still builds `node_modules` from scratch but
takes packages from the cache instead of downloading them. The key changes whenever the lockfile
changes.

What is **not** cached:

- `node_modules` itself (rebuilt by every `npm ci`, as intended);
- the Playwright Chromium download (`npm run e2e:install -- --with-deps` runs on every E2E job).

## Concurrency

```yaml
concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
```

All runs for the same PR share one group. When a new commit is pushed while a run is still going,
GitHub cancels the old run and keeps only the newest one. This saves runner minutes, and the PR
only shows results for its latest commit. Different PRs have different groups, so they never
cancel each other.

## Job dependencies: `needs`

```yaml
  e2e:
    needs: checks
```

`e2e` starts only after `checks` **finishes successfully**. If the typecheck, build or unit tests
fail, `e2e` is marked **skipped**. The slow browser tests only run on code that already compiles
and passes the fast tests.

## Static analysis

```yaml
      - name: Typecheck backend
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npx --no -- tsc -p server/tsconfig.json

      - name: Build frontend (tsc + vite build)
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run build -w web
```

- **Backend:** `server/tsconfig.json` has `"strict": true` and `"noEmit": true`, so `tsc` only
  type-checks `server/src` (including the `*.test.ts` files next to the code) and writes nothing.
  `npx --no` uses the locally installed `tsc` and refuses to download one if it is missing.
- **Frontend:** the `web` build script is `tsc && vite build`. It type-checks, then produces a
  production bundle, which also catches import and bundling errors that tests might miss.

There is no linter (ESLint) in this repo, so static analysis is limited to the TypeScript
compiler. That matches `CLAUDE.md`, which says typecheck is the only check available.

## Tests

| Step | Command | Tool | Scope |
|---|---|---|---|
| Server tests | `npm run test:server` → `vitest run` in `server` | Vitest + supertest | API and DB, unit and integration |
| Web tests | `npm run test:web` → `vitest run` in `web` | Vitest + jsdom + Testing Library | Components and helpers |
| End-to-end tests | `npm run test:e2e` | Playwright (Chromium) | Full app in a real browser |

```yaml
      - name: Install Chromium with system dependencies
        run: npm run e2e:install -- --with-deps

      - name: End-to-end tests
        run: npm run test:e2e
```

- `--with-deps` also installs the Linux system libraries Chromium needs. A clean Ubuntu runner
  does not have them.
- The Playwright config starts three `webServer`s itself: the API on `:3001`, a "legacy" API on
  `:3002` backed by a pre-tags database, and Vite on `:5173`. Each run uses a new temp directory
  for its SQLite files, so CI needs no database service.
- E2E runs with `workers: 1` and `retries: 0`, so a flaky test fails the run instead of passing
  on a retry.

## Artifacts

```yaml
      - name: Upload Playwright artifacts
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: playwright-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            playwright-report/
            reports/results/playwright.json
            test-results/
          if-no-files-found: ignore
          retention-days: 14
```

| Path | Produced by | Content |
|---|---|---|
| `playwright-report/` | `html` reporter | Browsable HTML report |
| `reports/results/playwright.json` | `json` reporter | Machine-readable results (read by `failure-reporter`) |
| `test-results/` | `outputDir` | Traces and screenshots, **only for failed tests** |

- `if: ${{ !cancelled() }}` uploads even when E2E **fails**, which is exactly when the report is
  most useful. It does not upload when the run was cancelled.
- The name includes the attempt number, so a re-run does not clash with the artifact from the
  first attempt.
- `if-no-files-found: ignore` keeps the step green when a folder does not exist, for example
  `test-results/` on a fully passing run.
- Artifacts are deleted after 14 days.
- The `checks` job uploads nothing. Vitest output is only visible in the job log.

## Exit codes and how failures propagate

Every `run` step fails when its command exits with a **non-zero** code. `tsc`, `vite build`,
`vitest run` and `playwright test` all exit with `1` (or another non-zero code) on an error or a
failing test, and `0` on success.

Normally a failed step stops the job. In `checks` the four check steps use this condition
instead:

```yaml
if: ${{ !cancelled() && steps.install.outcome == 'success' }}
```

| Situation | Result |
|---|---|
| `npm ci` fails | All four checks are skipped (nothing to check without dependencies) |
| Typecheck fails | Build, server tests and web tests **still run** |
| Any check step fails | The `checks` job is marked failed → `e2e` is skipped |
| Run cancelled (new push) | Remaining steps are skipped |

This way one run reports **every** broken check, not just the first one. A plain
`if: success()` would have hidden the later failures.

## Observed results

> Fill these in from real runs only. Do not add numbers, durations or artifact names that were
> not seen in a terminal or in the GitHub UI.

### Local results

Commands, run from the repository root, that mirror the CI steps:

```bash
npm ci
npx --no -- tsc -p server/tsconfig.json
npm run build -w web
npm run test:server
npm run test:web
npm run e2e:install
npm run test:e2e
```

| Check | Observed result |
|---|---|
| `npm ci` | _Pending: paste observed result_ |
| Typecheck backend | _Pending_ |
| Build frontend | _Pending_ |
| Server tests | _Pending_ |
| Web tests | _Pending_ |
| E2E tests | _Pending_ |

### GitHub Actions results

| Item | Observed result |
|---|---|
| PR / run link | _Pending_ |
| Job `checks` | _Pending_ |
| Job `e2e` | _Pending_ |
| Concurrency cancellation seen | _Pending: only if a newer push cancelled a run_ |
| Artifact uploaded | _Not confirmed: record the name and contents only after seeing it in the run's Artifacts section_ |

### Actions runtime warning (`@v4` actions)

`actions/checkout@v4`, `actions/setup-node@v4` and `actions/upload-artifact@v4` run on the
Node.js runtime bundled with the runner, not on the project's Node 20. GitHub shows an annotation
in the run summary when the runtime used by an action is deprecated.

> _Pending: paste the exact annotation text here **only if** it appears in the run summary, and
> list which steps it names. If no warning appears, write "No runtime warning observed."_

A warning like this does not fail the run. The fix is to move to the action's next major
version once it is released (for example `@v5`), after checking its release notes for breaking
changes.

## Security

- **Least privilege:** `permissions: contents: read`. The token cannot write to the repository.
- **No secrets:** nothing sensitive is stored or exposed in logs.
- **`pull_request`, not `pull_request_target`:** code from a PR runs with the PR's own limited
  context. It never gets the base repository's secrets or a write token, which matters for fork
  PRs.
- **Reproducible installs:** `npm ci` with a committed lockfile.
- **Third-party actions:** only official `actions/*` actions are used. They are pinned to a
  major tag, which picks up fixes automatically but trusts the tag owner. Pinning to a full
  commit SHA would be stricter.
- **Artifacts:** Playwright traces and screenshots can contain whatever the page showed. Here
  that is only test data. Anyone with read access to the repository can download them for
  14 days.

## Limitations

- CI runs only on Pull Requests, not on pushes to `main` or on a schedule.
- Only Chromium, Linux and Node 20 are tested (no browser, OS or Node version matrix).
- No linter or formatter check; static analysis is just `tsc`.
- Playwright browsers are downloaded on every E2E run (not cached).
- `checks` and `e2e` each run `npm ci` because jobs do not share a filesystem.
- Vitest results are only in the logs (no JUnit/JSON report or artifact for unit tests).
- Making these checks **required** for merging is a branch protection setting in GitHub. It is
  not part of this workflow file and is not covered here.
- Actions are pinned by major tag, not by SHA.

## Steps to reproduce

1. Make sure `package-lock.json` is committed and `npm ci` works locally.
2. Commit `.github/workflows/ci.yml` (content shown above) on a branch.
3. Push the branch and open a Pull Request against `main`. The **Continuous Integration**
   workflow appears in the PR's Checks tab.
4. Wait for `checks`, then `e2e`. Open each job to read the step logs.
5. Open the run summary and look in **Artifacts** for
   `playwright-pr-<PR number>-attempt-<attempt>`. Download it and open
   `playwright-report/index.html` to see the E2E report.
6. Push another commit while the run is in progress. The older run should be cancelled by the
   concurrency group.
7. To check that a failure is caught, break a test on a throwaway branch. The failing step goes
   red, the remaining checks still run, and `e2e` is skipped.
8. Write down what you saw in [Observed results](#observed-results).
