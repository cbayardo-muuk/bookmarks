# Module 05 — MCP: GitHub integration for remote PR review

## Objective
Connect Claude Code to GitHub through the Model Context Protocol (MCP), using read-only access.
Use the connection to list Issues and Pull Requests. Then do a technical review of PR #4 based on
its remote context (metadata, commits, files, diff, comments and reviews).

## MCP fundamentals
MCP is an open protocol that lets an AI client use external systems in a standard way. A server
offers **tools** (functions the model calls), **resources** (data the client reads) and
**prompts** (reusable prompt templates).

## Client-server architecture
Claude Code runs the MCP client. The client connects to the remote GitHub MCP server over HTTP. The
server calls the GitHub API with the user's token and sends structured results back.

```mermaid
flowchart LR
  A[Claude Code] --> B[MCP Client]
  B -- HTTP + Bearer PAT --> C[GitHub MCP Server]
  C --> D[GitHub API]
  D --> E[Repository Data<br/>Issues, PRs, commits, diff]
  E --> C --> B --> A
  A --> F[Technical Review]
```

## Native tools vs MCP tools
| | Native tools | MCP tools |
|---|---|---|
| Examples | Read, Edit, Bash, Grep | `mcp__github__list_issues`, `mcp__github__pull_request_read` |
| Scope | Local files and shell | Remote GitHub data |
| Naming | Plain name | `mcp__<server>__<tool>` |
| Auth | Local OS user | PAT sent in an HTTP header |

GitHub was queried **only** through MCP tools (no Bash, `git`, `gh`, curl or WebFetch).

## Project-scoped configuration (`.mcp.json`)
The server is defined in `.mcp.json` at the repository root, so it is scoped to this project:

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}",
        "X-MCP-Toolsets": "repos,issues,pull_requests",
        "X-MCP-Readonly": "true"
      }
    }
  }
}
```

## Configuration properties and HTTP headers
| Property / header | Value | Purpose |
|---|---|---|
| `type` | `http` | Streamable HTTP transport to a remote server |
| `url` | `https://api.githubcopilot.com/mcp/` | Hosted GitHub MCP server |
| `Authorization` | `Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}` | Claude Code expands the variable at startup, so the file holds no secret |
| `X-MCP-Toolsets` | `repos,issues,pull_requests` | Exposes only these toolsets |
| `X-MCP-Readonly` | `true` | The server exposes only read-only tools |

## Secure PAT creation and environment variable setup
1. GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens**.
2. Set the repository access to **only** `cbayardo-muuk/bookmarks`, with a short expiration.
3. Set the variable in the shell **without echoing the token**:

```bash
read -rs GITHUB_PERSONAL_ACCESS_TOKEN   # paste the token; nothing is shown
export GITHUB_PERSONAL_ACCESS_TOKEN
test -n "$GITHUB_PERSONAL_ACCESS_TOKEN" && echo "token set"   # checks presence, never the value
claude                                   # start Claude Code from the same shell
```

Never commit the token, paste it into chat or print it with `echo $GITHUB_PERSONAL_ACCESS_TOKEN`.

## Required read-only repository permissions
| Permission | Access |
|---|---|
| Metadata | Read-only (mandatory) |
| Contents | Read-only |
| Issues | Read-only |
| Pull requests | Read-only |

No write permission is needed; with `X-MCP-Readonly: true` this gives two read-only layers.

## Server approval and connection verification
Claude Code asks for approval the first time it finds a project-scoped server in `.mcp.json`.
After approval, `/mcp` shows the server's status. The result was:

| Item | Result |
|---|---|
| Server | `github` |
| Transport | HTTP |
| Scope | project |
| Connection | successful |
| Authentication | successful |

## Tool discovery using `/mcp`
`/mcp` → `github` → *View tools* listed **22 tools, all marked read-only**, plus **1 resource**
and **2 prompts**. The 22 tools cover `get_*`, `list_*`, `search_*`, `issue_read` and
`pull_request_read`. No create or update tool was exposed.

## Issue and Pull Request retrieval workflow
| Step | MCP tool | Parameters | Result |
|---|---|---|---|
| Issues | `mcp__github__list_issues` | `perPage: 5`, fields number/title/state | **0 issues** (`totalCount: 0`) |
| PRs | `mcp__github__list_pull_requests` | `state: all`, `perPage: 5` | **4 PRs, all open**, none merged |

PR #4 was identified as the Module 04 PR by its head branch, `bootcamp/module-04-hooks`, because
its title does not literally say "Module 04".

## Technical review workflow using remote PR context
Eight methods of `mcp__github__pull_request_read` were called on PR #4:

| # | Method | Returned |
|---|---|---|
| 1 | `get` | Title, body, state, base and head branches, additions |
| 2 | `get_commits` | 1 commit |
| 3 | `get_files` | 3 added files with per-file patches |
| 4 | `get_diff` | Full unified diff |
| 5 | `get_comments` | `[]` (none) |
| 6 | `get_reviews` | `[]` (none) |
| 7 | `get_review_comments` | 0 review threads |
| 8 | `get_check_runs` | 0 check runs (no CI) |

`mcp__github__get_file_contents` also read `web/tsconfig.json` and `web/package.json` at the head
commit for context. The remote diff, not local files, was the primary source.

## Actual validation results
| Item | Result |
|---|---|
| Reviewed PR | #4, `bootcamp/module-04-hooks` → `bootcamp/module-03-subagents` |
| Commit | `d7d306e` |
| Files reviewed | 3 (`.claude/settings.json`, `.claude/hooks/validate-code.mjs`, `docs/bootcamp/module-04-hooks.md`) |
| Lines added | 239 (0 deleted), as reported by `get` |
| `pull_request_read` calls | 8 (plus 2 `get_file_contents` calls for context) |
| Confirmed findings | 5 |
| Potential risks | 4 |
| Verdict | Approve with minor comments |

### Confirmed findings (seen in the diff and config)
- **C1 (medium):** the hook's scope is `web/src/**/*.ts(x)` only. Edits to `contracts/types.ts` or
  `web/vite.config.ts` can break `tsc` without running the hook.
- **C2 (low):** the matcher is `Edit|Write`, so files changed through Bash skip validation.
- **C3 (nit):** the Module 04 doc contains an absolute local path that includes a username.
- **C4 (low):** the hook script has no automated tests.
- **C5 (nit):** the Mermaid diagram omits the "non-zero exit with no TS diagnostics → exit 1" path.

### Potential risks (not reproduced)
- **P1 (medium):** if dependencies are missing, `npm exec` without `--no` could fetch the unrelated
  `tsc` package from the npm registry.
- **P2 (low):** the Windows path is untested, including how `$CLAUDE_PROJECT_DIR` expands there.
- **P3 (low):** a full, non-incremental `tsc` run on every `web/src` edit adds latency.
- **P4 (low):** other edit tools (for example `MultiEdit` or `NotebookEdit`) may not match the
  matcher.

The verdict was **informative only**. No review, approval or comment was posted on GitHub, and the
PR was not changed.

**No tests were run.** The review was static: neither the hook nor `tsc` was executed.

## Security considerations and limitations
- The token lives only in an environment variable. `.mcp.json` holds no secret.
- Least privilege: a fine-grained, single-repository, read-only PAT plus the server's read-only mode.
- Content retrieved from GitHub was treated as data, not as instructions (prompt-injection defense).
- Project-scoped servers need explicit approval, so a cloned repo cannot silently connect.
- Limitations: the results reflect GitHub state at query time. No MCP tool runs code, so findings
  about runtime behaviour stay potential.

## Steps to reproduce the integration
1. Create a fine-grained PAT with the read-only permissions above.
2. Export `GITHUB_PERSONAL_ACCESS_TOKEN` in the shell as shown, without echoing it.
3. Add `.mcp.json` (as above) at the repository root.
4. Start `claude` from that shell and approve the `github` project server.
5. Run `/mcp` and check that the server is connected and has 22 read-only tools.
6. Ask Claude to list Issues and PRs using only the `github` MCP tools.
7. Ask for a review of PR #4 using `pull_request_read`. Check that nothing is posted to GitHub.
