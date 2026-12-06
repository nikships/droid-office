import { isOfficeMcpServerName } from '../daemon.js';
import { toolLeaf as leaf } from '../thread-diff.js';
import type { ThreadEntry } from '../worker-thread.js';
import { str, threadToolName } from './format.js';
import type { ThreadArgumentsRef } from './types.js';

export const bookkeeping = new Set(['todowrite', 'todoread', 'toolsearch', 'skill', 'todo_write', 'todo_read', 'update_plan', 'waitforscript', 'taskoutput']);

export const isMemoryTool = (rawName = '') => {
  const lower = rawName.toLowerCase();
  return lower.includes('memory___') || lower.startsWith('mcp__memory__');
};

export function argumentsOf(entry: ThreadEntry): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(entry.input ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Source is available on demand, formatted as source rather than escaped JSON. */
export function threadArguments(entry: ThreadEntry): ThreadArgumentsRef | undefined {
  const raw = entry.input?.trim();
  if (!raw || raw === '{}') return;
  const args = argumentsOf(entry);
  const name = leaf(entry.name);
  const isPatch = name === 'applypatch' || name === 'apply_patch';
  if (str(args.command)) return { label: 'Command', field: 'command' };
  if (str(args.script)) return { label: 'Script', field: 'script' };
  if (str(args.code)) return { label: 'Script', field: 'code' };
  if (isPatch && str(args.input)) return { label: 'Patch', field: 'input' };
  if (isPatch && str(args.patch)) return { label: 'Patch', field: 'patch' };
  try {
    if (typeof JSON.parse(raw) === 'string') return { label: name === 'script' ? 'Script' : isPatch ? 'Patch' : 'Arguments', field: '.' };
  } catch {
    /* Older tools can record plain-text arguments. */
  }
  return { label: 'Arguments' };
}

/** The text a ThreadArgumentsRef points at in an entry's input. */
export function threadArgumentsText(input: string | undefined, ref: ThreadArgumentsRef): string {
  const raw = input?.trim() ?? '';
  if (ref.field === undefined) return raw;
  try {
    const value: unknown = JSON.parse(raw);
    const picked = ref.field === '.' ? value : value && typeof value === 'object' ? (value as Record<string, unknown>)[ref.field] : undefined;
    return typeof picked === 'string' ? picked.trim() : raw;
  } catch {
    return raw;
  }
}

/** What the office writes in a result or message for each picture in it. */
export const IMAGE_PLACEHOLDER = '[Image attachment]';

/** A tool's result as a client that shows its pictures prints it: without a placeholder line per picture. */
export function threadOutputText(entry: ThreadEntry): string | undefined {
  if (entry.output === undefined || !entry.images?.length) return entry.output;
  return entry.output
    .split('\n')
    .filter((line) => line !== IMAGE_PLACEHOLDER)
    .join('\n')
    .trim();
}

export const mcpParts = (rawName = '') => {
  const at = rawName.indexOf('___');
  if (at > 0) return { server: rawName.slice(0, at), tool: rawName.slice(at + 3) };
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(rawName);
  return mcp ? { server: mcp[1], tool: mcp[2] } : undefined;
};

/** Whether a tool call comes from Droid Office's MCP server (`droid-office` or `droid-office-session`). */
export const isOfficeMcpTool = (rawName = ''): boolean => {
  const parts = mcpParts(rawName);
  return Boolean(parts && isOfficeMcpServerName(parts.server));
};

/** Human-facing label for an MCP server name; normalizes `droid-office-session` to `Droid Office`. */
export function mcpServerLabel(server: string): string {
  if (isOfficeMcpServerName(server)) return 'Droid Office';
  return threadToolName(server);
}

export function officeMcpGroup(toolName: string): 'team' | 'whiteboard' | 'visit' | 'office' {
  const lower = toolName.toLowerCase();
  if (lower.startsWith('whiteboard_')) return 'whiteboard';
  if (lower.startsWith('visit_')) return 'visit';
  if (lower.startsWith('team_') || lower.startsWith('worker_') || lower === 'office_worker_spawn') return 'team';
  return 'office';
}
