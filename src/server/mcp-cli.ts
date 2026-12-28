import { readFileSync } from 'node:fs';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { telemetryDataDir } from './config.js';
import { coordinatorGuide, officeFunction } from './mcp-guide.js';
import { OFFICE_MCP_PATH } from './office-mcp/index.js';
import { REMOTE_MCP_FILE } from './remote-mcp-http.js';
import { REMOTE_WORKERS_FILE } from './remote-workers.js';

const HELP = `Usage: droid-office mcp <command> [options]

Call the running office's MCP tools from this computer, as a bot added in
Settings → Devices & sharing → Phone & web → Tailscale MCP. Works without a
tailnet connection. The bot's key is read from the office's own files and is
never printed.

  guide                    How to coordinate the office, start to finish: read this
                           first. Works while the office is closed
  tools [name]             List the bot's tools, or show one with its input schema
  call <tool> [json | -]   Call a tool. Arguments are one JSON object; - reads it
                           from standard input

Options:
  --bot <name or id>                Which bot to act as (needed with several bots)
  --home <dir> | --project <dir>    Office home or project containing .droid-office
  -h, --help                        Show this help

tools and call print one JSON value on standard output and exit 0. A refused or failed call
prints {"error": …} on standard error and exits 1; wrong usage exits 2.

  droid-office mcp call office_whoami
  droid-office mcp call team_status '{"since":"<cursor from the last call>"}'
`;

type Bot = { id: string; name: string; token: string };
type Rpc = { result?: Record<string, unknown>; error?: { message?: string } | string; hint?: string };
class UsageError extends Error {}

function readState<T>(dataDir: string, file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path.join(dataDir, file), 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`Couldn’t read ${path.join(dataDir, file)}`, { cause: err });
  }
}

function pickBot(bots: Bot[], wanted: string | undefined): Bot {
  if (!bots.length) throw new Error('This office has no bots. Add one in Settings → Devices & sharing → Phone & web → Tailscale MCP.');
  const names = bots.map((b) => `${b.name} (${b.id})`).join(', ');
  const found = wanted === undefined ? bots : bots.filter((b) => b.id === wanted || b.name.toLowerCase() === wanted.toLowerCase());
  if (found.length === 1) return found[0];
  throw new Error(!found.length ? `No bot is called ${wanted}. Bots: ${names}` : `Choose a bot with --bot. Bots: ${names}`);
}

async function rpc(url: string, bot: Bot, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${bot.token}`, 'content-type': 'application/json', accept: 'application/json', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  } catch (err) {
    throw new Error('The office did not answer. Check that Droid Office is running and that --home is its folder.', { cause: err });
  }
  const body = (await res.json().catch(() => undefined)) as Rpc | undefined;
  if (body?.result) return body.result;
  const message = typeof body?.error === 'string' ? body.error : body?.error?.message;
  throw new Error([message ?? `The office answered HTTP ${res.status}`, body?.hint].filter(Boolean).join(' '));
}

function parse(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { bot: { type: 'string' }, home: { type: 'string' }, project: { type: 'string' } } });
  const [command, name, input, ...rest] = positionals;
  if (command !== 'guide' && command !== 'tools' && command !== 'call') throw new UsageError(command ? `unknown command "${command}"` : 'missing command');
  if (command === 'call' && !name) throw new UsageError('call needs a tool name');
  const extra = command === 'guide' ? name : command === 'tools' ? input : rest[0];
  if (extra !== undefined) throw new UsageError(`unexpected argument "${extra}"`);
  if (values.home && values.project) throw new UsageError('choose either --home or --project');
  return { command, name, input, ...values };
}

function toolArguments(raw: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    throw new UsageError(`the arguments are not valid JSON: ${(err as Error).message}`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new UsageError('the arguments must be one JSON object');
  return value as Record<string, unknown>;
}

async function run({ command, name, input, bot: wanted, home, project }: ReturnType<typeof parse>): Promise<{ value: unknown; failed?: boolean }> {
  const params = command === 'call' ? toolArguments(input === '-' ? await text(process.stdin) : (input ?? '{}')) : undefined;
  const dataDir = telemetryDataDir(project, home);
  const listener = readState<{ on?: boolean; localPort?: number }>(dataDir, REMOTE_MCP_FILE);
  if (listener?.on === false) throw new Error('External workers are off in this office. Turn on Tailscale MCP in Settings → Devices & sharing → Phone & web.');
  if (!listener?.localPort) throw new Error(`No running office found in ${dataDir}. Start Droid Office, or pass its folder with --home.`);
  const bot = pickBot(readState<Bot[]>(dataDir, REMOTE_WORKERS_FILE) ?? [], wanted);
  const url = `http://127.0.0.1:${listener.localPort}${OFFICE_MCP_PATH}`;
  if (command === 'tools') {
    const { tools } = (await rpc(url, bot, 'tools/list', {})) as { tools: Array<{ name: string; description?: string }> };
    if (!name) return { value: tools.map((tool) => ({ name: tool.name, description: tool.description })) };
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`No tool is called ${name}. Run droid-office mcp tools to list them.`);
    return { value: tool };
  }
  const result = (await rpc(url, bot, 'tools/call', { name, arguments: params })) as { isError?: boolean; structuredContent?: Record<string, unknown>; content?: Array<{ type: string; text?: string }> };
  const said = (result.content ?? []).flatMap((part) => (part.type === 'text' && part.text ? [part.text] : [])).join('\n');
  if (result.isError) return { value: { error: said, ...result.structuredContent }, failed: true };
  return { value: result.structuredContent ?? { text: said } };
}

const write = (stream: NodeJS.WriteStream, line: string) => new Promise<void>((resolve, reject) => stream.write(line, (err) => (err ? reject(err) : resolve())));

export async function mcpCommand(args: string[]): Promise<number> {
  if (!args.length || args.includes('--help') || args.includes('-h')) return await write(process.stdout, HELP), args.length ? 0 : 2;
  try {
    const asked = parse(args);
    if (asked.command === 'guide') {
      const { bot, home, project } = asked;
      const setup = officeFunction({ bot, home: home && path.resolve(home), project: project && path.resolve(project) }, { exec: process.execPath, script: path.resolve(process.argv[1]), electron: Boolean(process.versions.electron) });
      return await write(process.stdout, coordinatorGuide(setup)), 0;
    }
    const { value, failed } = await run(asked);
    await write(failed ? process.stderr : process.stdout, `${JSON.stringify(value, null, 2)}\n`);
    return failed ? 1 : 0;
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    if (code === 'EPIPE') return 0;
    await write(process.stderr, `${JSON.stringify({ error: message })}\n`);
    return err instanceof UsageError || code?.startsWith('ERR_PARSE_ARGS') ? 2 : 1;
  }
}
