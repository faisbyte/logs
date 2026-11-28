import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import type { LlmClient, PushTarget } from '@digest/core';
import { Command, CommanderError } from 'commander';
import { contextCommand, contextRetireCommand } from './context.js';
import { initCommand } from './init.js';
import { contextProposeCommand } from './propose.js';
import { listCommand } from './list.js';
import { pushCommand } from './push.js';
import { previewCommand, reportCommand } from './report.js';
import { retractCommand } from './retract.js';
import { commitHookCommand, costCommand } from './cost.js';
import { teamLogCommand, type TeamLogFlags } from './team-log.js';
import { mcpCommand } from './mcp.js';
import { deleteMyDataCommand } from './delete-my-data.js';
import { linkCommand, ticketsCommand, ticketTitleCommand } from './tickets.js';
import { redactCommand } from './redact.js';
import { reviewCommand, reviewListCommand, transitionCommand } from './review.js';
import { summarizeCommand } from './summarize.js';
import { syncCommand } from './sync.js';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd?: string;
  env?: Record<string, string | undefined>;
  homeDir?: string;
  /** IANA zone for displayed times; defaults to the system zone. */
  timeZone?: string;
  /** Model client for summarize; defaults to the Anthropic API with ANTHROPIC_API_KEY. */
  llm?: LlmClient;
  /** Asks a yes/no question; absent when there is no terminal to ask in. */
  confirm?: (question: string) => Promise<boolean>;
  /** Asks a question and returns the typed answer; absent when there is no terminal. */
  ask?: (question: string) => Promise<string>;
  /** Opens a file in the developer's editor and resolves when it is closed; absent when there is no terminal. */
  editor?: (file: string) => Promise<void>;
  /** The shared store, behind its auth; absent until one is configured. */
  pushTarget?: PushTarget;
  /** The clock; tests pass a fixed one. */
  now?: () => Date;
  /** Everything on standard input, for hooks. */
  stdin?: () => Promise<string>;
  /** Standard input line by line, for the MCP server. */
  lines?: () => AsyncIterable<string>;
  /** Runs a program (git, gh) without a shell; tests pass a fake gh. */
  run?: (command: string, args: string[], cwd: string) => { status: number | null; stdout: string; stderr: string };
}

type Optional = 'timeZone' | 'llm' | 'confirm' | 'ask' | 'editor' | 'pushTarget';
export type CliContext = Required<Omit<CliIo, Optional>> & Pick<CliIo, Optional>;

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const run: NonNullable<CliIo['run']> = (command, args, cwd) => {
    const r = spawnSync(command, args, { cwd, encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? (r.error ? r.error.message : '') };
  };
  const ctx: CliContext = { cwd: process.cwd(), env: process.env, homeDir: homedir(), now: () => new Date(), run, stdin: async () => '', lines: async function* () {}, ...io };
  let exitCode = 0;
  // Runs a command, turning an expected failure (bad state or config file) into a message and exit code 1.
  const guarded = async (name: string, command: () => number | Promise<number>) => {
    try {
      exitCode = await command();
    } catch (err) {
      io.stderr(`sprintdigest ${name}: ${(err as Error).message}\n`);
      exitCode = 1;
    }
  };

  const program = new Command()
    .name('sprintdigest')
    .description('Turn AI coding sessions into team digests')
    .version(version)
    .exitOverride()
    .configureOutput({ writeOut: io.stdout, writeErr: io.stderr });

  program
    .command('list')
    .description('Show Claude Code and Codex sessions recorded for this repo')
    .option('--repo <path>', 'repo to list sessions for (default: the git repo containing the current directory)')
    .option('--json', 'print sessions as JSON')
    .option('--all', 'include empty sessions (a prompt with no reply or tool call)')
    .action((options: { repo?: string; json?: boolean; all?: boolean }) => guarded('list', () => listCommand(options, ctx)));

  program
    .command('redact')
    .argument('<sessionId>', 'session id or a unique prefix of it (see sprintdigest list)')
    .description('Redact a session and print how many values of each type were replaced (never the values)')
    .option('--repo <path>', 'repo the session belongs to (default: the git repo containing the current directory)')
    .action((sessionId: string, options: { repo?: string }) => guarded('redact', () => redactCommand(sessionId, options, ctx)));

  program
    .command('summarize')
    .argument('[sessionId]', 'session id or a unique prefix of it (see sprintdigest list)')
    .description('Summarise sessions into local drafts; sends redacted, condensed session text to the Anthropic API with your key')
    .option('--all', 'summarise every non-empty session for the repo')
    .option('--estimate', 'print how many sessions would be sent and the estimated cost, then stop')
    .option('--yes', 'skip the confirmation before sending more than one session')
    .option('--by-period', 'write one summary per work period (split at gaps of 6 hours or more) instead of one per session; or name one period, e.g. fe5d7843.p3')
    .option('--discard-edits', 'replace an edited draft with a fresh summary (approved summaries are never replaced)')
    .option('--repo <path>', 'repo the sessions belong to (default: the git repo containing the current directory)')
    .action((sessionId: string | undefined, options: { all?: boolean; estimate?: boolean; yes?: boolean; byPeriod?: boolean; discardEdits?: boolean; repo?: string }) =>
      guarded('summarize', () => summarizeCommand(sessionId, options, ctx)),
    );

  const repoOption = ['--repo <path>', 'repo the summaries belong to (default: the git repo containing the current directory)'] as const;

  program
    .command('review')
    .description('Step through draft summaries: approve, edit in $EDITOR, reject or skip each one')
    .option('--list', 'list every summary with its status instead')
    .option(...repoOption)
    .action((options: { list?: boolean; repo?: string }) =>
      guarded('review', () => (options.list ? reviewListCommand(options, ctx) : reviewCommand(options, ctx))),
    );

  for (const [action, description] of [
    ['approve', 'Approve a draft summary so it can be pushed'],
    ['reject', 'Reject a draft summary: it is never uploaded or re-summarised automatically'],
    ['reopen', 'Put an approved or rejected summary back to draft (only before it is pushed)'],
  ] as const) {
    const command = program
      .command(action)
      .argument('<sessionId>', 'session id or a unique prefix of it (see sprintdigest review --list)')
      .description(description)
      .option(...repoOption);
    if (action === 'approve') command.option('--yes', 'approve without asking, even with no tickets tagged');
    command.action((sessionId: string, options: { repo?: string; yes?: boolean }) => guarded(action, () => transitionCommand(action, sessionId, options, ctx)));
  }

  program
    .command('sync')
    .description('Summarise new sessions (showing the cost first), review the drafts, then push what you approved')
    .option(...repoOption)
    .action((options: { repo?: string }) => guarded('sync', () => syncCommand(options, ctx)));

  program
    .command('init')
    .description('Install an optional pre-push reminder to run sprintdigest sync (it only prints; it never blocks a push)')
    .option(...repoOption)
    .action((options: { repo?: string }) => guarded('init', () => initCommand(options, ctx)));

  program
    .command('push')
    .description('Push approved summaries to the shared store (only the shared fields; drafts and rejected summaries never leave)')
    .option(...repoOption)
    .action((options: { repo?: string }) => guarded('push', () => pushCommand(options, ctx)));

  for (const [action, description] of [
    ['link', 'Link a pushed summary to another ticket (only the developer who pushed it can)'],
    ['unlink', 'Remove a link added with sprintdigest link (ticket keys inside the summary stay)'],
  ] as const) {
    program
      .command(action)
      .argument('<sessionId>', 'session id or a unique prefix of it (see sprintdigest review --list)')
      .argument('<ticket>', 'ticket key, e.g. PROJ-142')
      .description(description)
      .option(...repoOption)
      .action((sessionId: string, ticket: string, options: { repo?: string }) => guarded(action, () => linkCommand(action, sessionId, ticket, options, ctx)));
  }

  program
    .command('ticket')
    .description('Ticket settings on the shared store')
    .command('title')
    .argument('<key>', 'ticket key, e.g. LOGS-1')
    .argument('<title>', 'the title to show in reports and digests when no tracker gives one')
    .description('Set a ticket title, used when no tracker title exists')
    .option(...repoOption)
    .action((key: string, title: string, options: { repo?: string }) => guarded('ticket title', () => ticketTitleCommand(key, title, options, ctx)));

  program
    .command('tickets')
    .description("Show the team's pushed summaries grouped by sprint, then ticket")
    .option('--from <date>', 'start of a date range, e.g. 2026-03-01')
    .option('--to <date>', 'end of the date range (not included)')
    .option('--sprint <name>', 'one sprint by name instead of a date range')
    .option(...repoOption)
    .action((options: { from?: string; to?: string; sprint?: string; repo?: string }) => guarded('tickets', () => ticketsCommand(options, ctx)));

  const context = program
    .command('context')
    .argument('[target]', 'a repo path or a ticket key, e.g. packages/core/src/summarize or PROJ-142 (default: the whole repo)')
    .description("Print a short brief of the team's notes from past AI sessions for a path or ticket (no model call; works offline from the last fetch)")
    .option(...repoOption)
    .action((target: string | undefined, options: { repo?: string }) => guarded('context', () => contextCommand(target, options, ctx)));
  context
    .command('retire')
    .argument('<id>', 'the context item id, e.g. ctx-3f9a1c2b')
    .description('Retire a wrong context item for everyone; it never comes back on its own')
    .option(...repoOption)
    // The parent command takes --repo wherever it appears, so read it from there too.
    .action((id: string, options: { repo?: string }) => guarded('context retire', () => contextRetireCommand(id, { repo: options.repo ?? context.opts<{ repo?: string }>().repo }, ctx)));
  context
    .command('propose')
    .description('Propose the active notes as a marked AGENTS.md section in a pull request (via gh): shows the diff first, never touches text outside the markers or the default branch')
    .option('--yes', 'commit, push the proposal branch and open the pull request without asking (the diff is still shown)')
    .option(...repoOption)
    .action((options: { repo?: string; yes?: boolean }) => guarded('context propose', () => contextProposeCommand({ ...options, repo: options.repo ?? context.opts<{ repo?: string }>().repo }, ctx)));

  program
    .command('retract')
    .argument('<sessionId>', 'session id or a unique prefix of it (see sprintdigest review --list)')
    .description('Withdraw a summary you pushed from the shared store; it becomes a draft again here')
    .option(...repoOption)
    .action((sessionId: string, options: { repo?: string }) => guarded('retract', () => retractCommand(sessionId, options, ctx)));

  program
    .command('delete-my-data')
    .description('Delete every summary you pushed to the shared store, and what was made only from them; asks for --yes first')
    .option('--yes', 'delete without asking again')
    .option(...repoOption)
    .action((options: { repo?: string; yes?: boolean }) => guarded('delete-my-data', () => deleteMyDataCommand(options, ctx)));

  program
    .command('report')
    .description("Write a plain-language report of the team's shared AI work for a sprint or date range, with your own API key (cost estimate first)")
    .option('--from <date>', 'start of a date range, e.g. 2026-03-01')
    .option('--to <date>', 'end of the date range (not included)')
    .option('--sprint <name>', 'one sprint by name instead of a date range')
    .option('--yes', 'skip the confirmation before sending')
    .option('--out <file>', 'write the Markdown to a file in the repo instead of printing it')
    .option(...repoOption)
    .action((options: { from?: string; to?: string; sprint?: string; yes?: boolean; out?: string; repo?: string }) => guarded('report', () => reportCommand(options, ctx)));

  program
    .command('team-log')
    .description("Print every session teammates shared on this repo, in full, for you or your agent (no model call; works offline from the last fetch)")
    .option('--path <path>', 'only sessions that touched this path or files near it')
    .option('--ticket <key>', 'only sessions linked to this ticket')
    .option('--developer <id>', "only this developer's sessions")
    .option('--since <date>', 'only sessions that ended on or after this date')
    .option('--until <date>', 'only sessions that started before this date')
    .option('--order <order>', 'newest (default) or ticket')
    .option('--max-words <n>', 'leave out the oldest sessions to fit')
    .option('--out <file>', 'write it to a file in the repo instead of printing it')
    .option(...repoOption)
    .action((options: TeamLogFlags) => guarded('team-log', () => teamLogCommand(options, ctx)));

  program
    .command('mcp')
    .description("Run a read-only MCP server over stdio, so your agent can read the team log and the brief (see docs/team-log.md)")
    .option(...repoOption)
    .action((options: { repo?: string }) => guarded('mcp', () => mcpCommand(options, ctx, version)));

  const cost = program
    .command('cost')
    .description('Show your own AI cost as managers with cost access see it, any question about it, and what is recorded')
    .option('--from <date>', 'start of a date range, e.g. 2026-03-01 (default: the last 30 days)')
    .option('--to <date>', 'end of the date range (not included)')
    .option('--sprint <name>', 'one sprint by name instead of a date range')
    .option(...repoOption)
    .action((options: { from?: string; to?: string; sprint?: string; repo?: string }) => guarded('cost', () => costCommand(options, ctx)));
  cost
    .command('commit-hook')
    .description('A Claude Code PostToolUse hook: after a commit in a shared repo, report its hash and session id, nothing else')
    .action(() => guarded('cost commit-hook', () => commitHookCommand(ctx)));

  program
    .command('preview')
    .description('Show scheduled digests waiting in developer preview before they are sent')
    .option(...repoOption)
    .action((options: { repo?: string }) => guarded('preview', () => previewCommand(options, ctx)));

  try {
    await program.parseAsync(argv, { from: 'user' });
    return exitCode;
  } catch (err) {
    if (err instanceof CommanderError) return err.exitCode;
    throw err;
  }
}
