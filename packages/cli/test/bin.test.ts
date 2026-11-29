import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const bin = fileURLToPath(new URL('../dist/bin.js', import.meta.url));

describe('built digest binary', () => {
  it('prints its version', () => {
    const out = execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' });
    expect(out).toBe('0.1.0\n');
  });

  it('lists fixture sessions using the built core package', () => {
    const fixtures = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
    const out = execFileSync(process.execPath, [bin, 'list', '--repo', '/work/acme-webapp'], {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_CONFIG_DIR: `${fixtures}claude-code`, CODEX_HOME: `${fixtures}codex` },
    });
    expect(out.trimEnd().split('\n').at(-1)).toBe('6 sessions for /work/acme-webapp (3 Claude Code, 3 Codex); 1 empty session hidden, --all shows it');
  });

  it('starts with a node shebang so package managers can link it', () => {
    expect(readFileSync(bin, 'utf8').split('\n')[0]).toBe('#!/usr/bin/env node');
  });
});

// sprintdigest mcp as an agent runs it (Phase 14.5, D113): a real process, JSON-RPC over its real stdin and stdout, talking
// to a store over HTTP. The in-process tests (mcp.test.ts) can't see the stdio wiring in bin.ts.
describe('built binary: sprintdigest mcp over stdio', () => {
  it('answers each message on its own stdout line, fetches the team log with the token, and exits when stdin closes', async () => {
    const { createServer } = await import('node:http');
    const { mkdtempSync, mkdirSync, realpathSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { spawn } = await import('node:child_process');

    const token = ['dgst', 'test', 'only', 'value'].join('_');
    const seen: { path: string; auth?: string }[] = [];
    const server = createServer((req, res) => {
      seen.push({ path: req.url ?? '', auth: req.headers.authorization });
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', etag: '"abc"' }).end('# Team log: github.com/acme/webapp\n\nLog body.\n');
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const port = (server.address() as { port: number }).port;

    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'digest-bin-mcp-')));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/webapp.git'], { cwd: repo });
    mkdirSync(join(repo, '.digest'));
    writeFileSync(join(repo, '.digest', 'config.json'), JSON.stringify({ share: { url: `http://127.0.0.1:${port}` } }));
    writeFileSync(join(repo, '.digest', 'token'), token);

    const child = spawn(process.execPath, [bin, 'mcp', '--repo', repo], { env: { ...process.env, HOME: mkdtempSync(join(tmpdir(), 'digest-bin-home-')), DIGEST_TOKEN: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const send = (m: object) => child.stdin.write(`${JSON.stringify(m)}\n`);
    const replies = () => stdout.split('\n').filter(Boolean);
    const until = async (n: number) => {
      for (let i = 0; i < 200 && replies().length < n; i++) await new Promise((r) => setTimeout(r, 25));
    };

    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    await until(2);
    // Sent after the first answers arrived, as an agent would, so a reply can't depend on reading ahead.
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'team_log', arguments: { ticket: 'PROJ-2' } } });
    await until(3);
    const exit = new Promise<number | null>((ok) => child.on('exit', ok));
    child.stdin.end();
    const code = await exit;
    server.close();

    const parsed = replies().map((l) => JSON.parse(l) as { id: number; result: any });
    expect(parsed.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(parsed[1]!.result.tools.map((t: { name: string }) => t.name)).toEqual(['team_log', 'context_brief']);
    expect(parsed[2]!.result.content[0].text).toBe('# Team log: github.com/acme/webapp\n\nLog body.\n');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.path).toMatch(/^\/v1\/team-log\?.*ticket=PROJ-2/);
    expect(seen[0]!.path).toContain('maxWords=6000');
    expect(seen[0]!.auth).toBe(`Bearer ${token}`);
    expect(stdout).not.toContain(token);
    expect(stderr).not.toContain(token);
    expect(code).toBe(0);
  }, 20_000);
});
