# MCP Setup

Model Context Protocol servers configured for this project. Configuration lives in
[`.mcp.json`](../.mcp.json) at the project root and is checked into git, so the team shares one
MCP topology.

## Active MCPs

| Server            | Transport | URL / Command                         | Auth      | Purpose                                                     |
| ----------------- | --------- | ------------------------------------- | --------- | ----------------------------------------------------------- |
| `payloadcms-docs` | stdio     | `uvx --from mcpdoc`                   | None      | Search PayloadCMS documentation (`payloadcms.com/llms.txt`) |
| `cloudflare-docs` | HTTP      | `https://docs.mcp.cloudflare.com/mcp` | None      | Search Cloudflare R2 / Stream / Images docs                 |
| `playwright`      | stdio     | `@playwright/mcp@latest`              | None      | Run headless-browser checks against the UI                  |
| `sentry`          | HTTP      | `https://mcp.sentry.dev/mcp`          | OAuth     | Query production error monitoring                           |
| `railway`         | stdio     | `railway mcp`                         | CLI login | Query Railway projects, deployments and logs                |

GitHub has no server here: reach it with `gh api`
(why: sydevs/claude-workflow docs/why.md#github-is-gh-api-rest).

## Playwright

The server runs headless with `--isolated`: each session starts with a fresh, in-memory browser
profile, so admin cookies never carry over from another session. Click and type by the element
references in `browser_snapshot`, not by CSS selectors. SahajAtlasWeb and WeMeditateWeb run the
same server.

## Authentication

Sentry starts its OAuth flow on the first tool call — a browser opens, and the token then
persists locally. `railway` carries the Railway CLI's own login. Claude Code stores either
credential outside the repo, so `.mcp.json` holds no secrets.

## Tool prefixes (for permission allow-lists)

- `mcp__payloadcms-docs__*`
- `mcp__cloudflare-docs__*`
- `mcp__playwright__*` — ten tools, allow-listed individually in `.claude/settings.json`:
  `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_fill_form`,
  `browser_take_screenshot`, `browser_evaluate`, `browser_wait_for`, `browser_console_messages`,
  `browser_close`
- `mcp__sentry__*`
- `mcp__railway__*` — not allow-listed, so every call prompts

## When to use which MCP

| Question                                          | Use                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| How does PayloadCMS X work?                       | `mcp__payloadcms-docs__*`                                          |
| How does Cloudflare X work?                       | `mcp__cloudflare-docs__*`                                          |
| Did this code path error in production?           | `mcp__sentry__*`                                                   |
| What is the state of PR #N? What issues are open? | `gh api`, or locally `gh pr` / `gh issue`                          |
| Check a UI change in the running app              | `mcp__playwright__*`, after you start the dev server               |
| Any other research                                | `WebFetch` / `WebSearch` — already allow-listed for common domains |
