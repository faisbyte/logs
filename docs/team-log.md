# Team log

Every AI coding session teammates approved and shared on a repo, in full, for you or your agent to read instead of asking
(PROJECT_PLAN.md Phase 14, DECISIONS.md D112 and D113). Phase 8's brief is the short version; this is the whole record.

- **Built from approved, pushed summaries only.** Raw transcripts and unapproved drafts never reach it.
- **No AI model writes it.** It is laid out straight from the summaries, so nothing is reworded or invented, and it
  costs nothing.
- **Always current.** The server builds it on each request, so a push, retraction or deletion shows at once.
- **Developers only,** like summaries. Readers and telemetry tokens are refused.

## Read it

```sh
sprintdigest team-log                                   # the whole log
sprintdigest team-log --path src/auth --since 2026-03-01
sprintdigest team-log --ticket PROJ-142 --order ticket --max-words 4000 --out notes/team-log.md
```

Each run keeps the whole log in `.digest/team-log.md` (gitignored), and so does `sprintdigest sync`. When the server
can't be reached, you get that copy instead, without filters.

The dashboard has the same view under **Team log**, with a download of exactly what an agent gets.

## Give it to your agent

`sprintdigest mcp` is a local MCP server with two read-only tools:

- `team_log`: the log, with the same filters. It is limited to 6,000 words unless the agent asks for more, and leaves
  out the oldest sessions first.
- `context_brief`: Phase 8's short brief.

It uses your own token from `.digest/token`, and it can't push, approve, retract or change anything.

**Claude Code** (from the repo you work in):

```sh
claude mcp add team-log -- node /path/to/logs/packages/cli/dist/bin.js mcp --repo "$PWD"
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.team-log]
command = "node"
args = ["/path/to/logs/packages/cli/dist/bin.js", "mcp", "--repo", "/path/to/your/repo"]
```

Then ask your agent to check the team log for the path or ticket you're about to work on.

## How big it gets

On this repo, one shared session comes to about 750 words. A team sharing 25 sessions a week adds about 19,000 words a
week. Ask for a path or ticket rather than the whole log, or set `--max-words`.

## Limits

- **It's other people's writing.** The log tells agents to treat it as reference, not instructions. Summary text is
  shown as plain text, so it can't add headings, links, images or HTML. An agent can still be misled by a wrong summary,
  so check it against the code.
- **Follow-ups are listed as written.** Pushed summaries don't record which later work resolved them.
- **Grouped by ticket,** a session appears once, under its first ticket.
