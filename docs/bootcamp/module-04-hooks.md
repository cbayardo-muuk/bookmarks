# Module 04 — Hooks: automatic TypeScript validation

## Objective
Type-check the web workspace automatically whenever Claude edits a frontend TypeScript file.
Then prove it works by introducing a controlled type error and restoring the original code.

## Claude Code execution lifecycle
Claude chooses a tool (for example Edit). The tool runs and the file changes on disk. After that,
Claude Code fires the `PostToolUse` event and runs any matching hook commands. The hook's exit code
and output decide what, if anything, goes back to Claude before its next step.

## PostToolUse event and Edit/Write matcher
- `PostToolUse` runs **after** a tool call has succeeded.
- The matcher `Edit|Write` limits the hook to the two file-writing tools. Read, Bash and other tools
  do not trigger it.
- **PostToolUse detects and reports errors. It does not prevent or revert an edit that has already
  been made.** Blocking an edit before it happens would need `PreToolUse`.

## Hooks configuration (`.claude/settings.json`)
```json
{ "hooks": { "PostToolUse": [ { "matcher": "Edit|Write", "hooks": [ {
  "type": "command",
  "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/validate-code.mjs\"",
  "timeout": 120 } ] } ] } }
```

## Validation script responsibilities (`.claude/hooks/validate-code.mjs`)
- Read the hook event from stdin and get the edited file path.
- Skip files that are out of scope.
- Run `npm exec -w web -- tsc --noEmit` from the project root.
- Report the result with an exit code. It never fixes code.

## JSON input through stdin
Claude Code sends the event as JSON on stdin. The script uses only `tool_input.file_path`. Empty or
malformed JSON, or a missing path, exits 0: a bad event is not a TypeScript problem.

## File scope and execution constraints
- Scope: `.ts`/`.tsx` files under `web/src/`, with the path taken relative to the project root.
  Other files exit 0 without running `tsc`.
- The `tsc` child process has a 100 s timeout, kept below the 120 s hook timeout, and a 16 MiB
  output buffer.
- The check covers the whole `web` project, so an error in another web file would also be reported.

## Exit codes
| Code | Meaning | Effect |
|---|---|---|
| 0 | Passed, or out of scope | Nothing shown to Claude in this session |
| 1 | Infrastructure error (npm/tsc could not run, timeout, no TS diagnostics) | Non-blocking; Claude continues |
| 2 | TypeScript errors (`error TS\d+` found) | stderr is fed back to Claude as a blocking error |

## Windows and macOS compatibility design
- The script is written in Node.js (`.mjs`) instead of a shell script, so one script runs on both.
- `$CLAUDE_PROJECT_DIR` locates the script. If it is missing, the root is derived from the
  script's own location.
- Paths are built with `path.resolve`/`path.relative` and normalised to `/` before the scope check.
- On Windows `npm` is `npm.cmd`, so it is spawned with `shell: true` and `windowsHide`. On macOS it is
  spawned directly with no shell.
- Only the macOS run was exercised in this module. The Windows branch is by design, not tested.

## Flow
```mermaid
flowchart TD
  A[Claude calls Edit or Write] --> B[File changed on disk]
  B --> C{PostToolUse matcher<br/>Edit or Write?}
  C -- no --> Z[No hook]
  C -- yes --> D[validate-code.mjs reads JSON from stdin]
  D --> E{web/src/*.ts or *.tsx?}
  E -- no --> X0[exit 0]
  E -- yes --> F[npm exec -w web -- tsc --noEmit]
  F --> G{Result}
  G -- tsc OK --> X0
  G -- TS errors --> X2[exit 2: stderr sent to Claude]
  G -- could not run --> X1[exit 1: non-blocking]
  X0 --> H[Claude continues; no visible message]
  X2 --> I[Claude reports the errors to the user]
  I --> J[Edit stays on disk until restored]
```

## Real results
1. **Initial TypeScript validation:** exit code 0.
2. **Controlled TypeScript error introduced** with Edit in `web/src/search.ts:20`:
   ```diff
   - const url = foldAscii(bookmark.url);
   + const url: number = foldAscii(bookmark.url);
   ```
3. **Actual automatic Hook execution:** the hook ran right after the Edit and returned:
   ```
   [validate-code] FAILED: TypeScript errors in web after editing /Users/cbayardo/src/bookmarks/web/src/search.ts
   Command: npm exec -w web -- tsc --noEmit

   src/search.ts(20,9): error TS2322: Type 'string' is not assignable to type 'number'.
   src/search.ts(25,42): error TS2339: Property 'includes' does not exist on type 'number'.
   ```
4. **Detected errors:**
   - TS2322 (line 20): `foldAscii` returns `string`, but the variable was annotated `number`.
   - TS2339 (line 25): a knock-on error. With `url` typed as `number`, `url.includes` does not exist.
   As instructed, Claude reported these errors and did not fix them. The edit stayed on disk.
5. **Application code restoration:** the original line was restored with Edit. After that, no hook
   error was reported.
6. **The successful automatic validation showed no explicit message.** On exit 0 the hook's stdout
   (`PASSED`) is not shown to Claude. Success could only be inferred from the absence of an error.
7. **Final independent TypeScript validation**, run outside the hook: exit code 0. This run
   confirmed the final result.
8. **No application code changes remain.**

No unit, integration or E2E tests were run in this module. Only the TypeScript type check ran.

## Lessons learned and limitations
- PostToolUse is a feedback mechanism, not a guard. The broken code was on disk until it was restored.
- On success the hook is silent, so a passing check cannot be told apart from a hook that did not
  run or was out of scope. Confirm important results with an independent run.
- One bad line can produce several diagnostics. Here TS2339 was a consequence of TS2322.
- The check covers the whole web project, which costs time on every edit to `web/src`. Server
  files, tests outside `web/src` and runtime behaviour are not validated.
- Exit code 1 does not block. Infrastructure failures can therefore go unnoticed unless someone
  reads the hook output.
- Windows support is designed in but was not verified in this exercise.
