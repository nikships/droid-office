// Pure helpers for native `droid daemon` workers and Thread View formatting.
// Free of window/document globals at import time so Node unit tests import it directly.

import { isOfficeMcpServerName, type DaemonContextBreakdown, type DaemonContextUsage, type DaemonMcpServerInfo, type DaemonMcpSummary, type WorkerRuntime } from '../shared/daemon';
import type { WorkerInfo } from '../shared/protocol';

/** True when a worker is currently executing on the native local `droid daemon` runtime. */
export function isDaemonRuntime(worker: Pick<WorkerInfo, 'runtime'> | undefined): boolean {
  return worker?.runtime === 'daemon';
}

/** True while a worker is mid-handoff between daemon and PTY runtimes. */
export function isHandingOff(worker: Pick<WorkerInfo, 'runtime'> | undefined): boolean {
  return worker?.runtime === 'handing_off_to_pty' || worker?.runtime === 'handing_off_to_daemon';
}

/** True for a local agent worker eligible for daemon/PTY bidirectional handoff (never shell, cloud, ssh, or remote). */
export function isLocalAgentWorker(worker: Pick<WorkerInfo, 'kind' | 'cloud' | 'ssh' | 'remote'> | undefined): boolean {
  return !!worker && worker.kind === 'agent' && !worker.cloud && !worker.ssh && !worker.remote;
}

/** Human-readable transition message for transient handoff lock states. */
export function handoffLabel(runtime: WorkerRuntime | undefined): string {
  if (runtime === 'handing_off_to_pty') return 'Handing off to Raw TTY…';
  if (runtime === 'handing_off_to_daemon') return 'Returning to Native Thread…';
  return '';
}

/** Compact token formatting: 850 -> "850", 42_100 -> "42k", 1_250_000 -> "1.3M". */
export function formatTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens < 1_000) return String(Math.round(tokens));
  if (tokens < 10_000) return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  if (tokens < 1_000_000) return `${Math.round(tokens / 1_000)}k`;
  return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/** Clamped integer context utilization percentage (0..100). */
export function contextUsagePercent(usedTokens: number, contextBudget: number): number {
  if (!Number.isFinite(usedTokens) || !Number.isFinite(contextBudget) || contextBudget <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((usedTokens / contextBudget) * 100)));
}

export type ContextUsageTone = 'healthy' | 'warn' | 'critical';

/** Color tone for context usage pill and meter: healthy <=70%, amber >70%, luminous rose >85%. */
export function contextUsageTone(percent: number): ContextUsageTone {
  if (percent > 85) return 'critical';
  if (percent > 70) return 'warn';
  return 'healthy';
}

/** Compact label for the header context pill: e.g. "42k / 200k · 21%". */
export function formatContextPillLabel(usage: DaemonContextUsage): string {
  const pct = contextUsagePercent(usage.usedTokens, usage.contextBudget);
  return `${formatTokenCount(usage.usedTokens)} / ${formatTokenCount(usage.contextBudget)} · ${pct}%`;
}

/** Human-readable byte size for rewind file snapshots: 512 -> "512 B", 4_096 -> "4.0 KB". */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Compact elapsed duration for running background processes or live MCP tool calls. */
export function formatElapsedCompact(startedAt: number, now = Date.now()): string {
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return remSec > 0 ? `${min}m ${remSec}s` : `${min}m`;
  const hrs = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

/**
 * Filters and sorts MCP servers for the Native Thread MCP Manager:
 * - Hides the colliding user-level `droid-office` entry whenever the per-session built-in server is present.
 * - Normalizes the built-in Droid Office server display label and pins it at the top.
 */
export function filterDaemonMcpServers(servers: readonly DaemonMcpServerInfo[]): DaemonMcpServerInfo[] {
  const hasBuiltIn = servers.some((s) => s.builtIn || s.name.trim().toLowerCase() === 'droid-office-session');
  const filtered = servers.filter((s) => {
    const lower = s.name.trim().toLowerCase();
    if (hasBuiltIn && !s.builtIn && (lower === 'droid-office' || lower === 'droid_office')) return false;
    return true;
  });
  return filtered
    .map((s) => {
      const isBuiltIn = Boolean(s.builtIn || s.name.trim().toLowerCase() === 'droid-office-session' || isOfficeMcpServerName(s.name));
      return isBuiltIn ? { ...s, builtIn: true, displayName: s.displayName || 'Droid Office' } : s;
    })
    .sort((a, b) => {
      if (a.builtIn && !b.builtIn) return -1;
      if (!a.builtIn && b.builtIn) return 1;
      return (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name);
    });
}

/** Computes a compact MCP health status tone for the header pill. */
export function mcpSummaryTone(summary: DaemonMcpSummary | undefined): 'ok' | 'warn' | 'bad' {
  if (!summary) return 'ok';
  if (summary.failing > 0) return 'bad';
  if (summary.needsAuth > 0) return 'warn';
  return 'ok';
}

/** Pretty-prints valid JSON strings for MCP arguments/outputs while leaving plain text untouched. */
export function formatPrettyJson(raw: string | undefined): { formatted: string; isJson: boolean } {
  if (!raw) return { formatted: '', isJson: false };
  const trimmed = raw.trim();
  if (!trimmed) return { formatted: '', isJson: false };
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return { formatted: JSON.stringify(parsed, null, 2), isJson: true };
    } catch {
      return { formatted: raw, isJson: false };
    }
  }
  return { formatted: raw, isJson: false };
}

/** Derives a safe default fork title for structured daemon rewind from the rewound message text. */
export function defaultRewindForkTitle(messageText: string | undefined): string {
  const firstLine = (messageText ?? '').trim().split(/\r?\n/, 1)[0]?.trim() ?? '';
  if (!firstLine) return 'Rewind fork';
  const clipped = firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine;
  return `Rewind: ${clipped}`;
}

/** Safe http/https URL sanitizer for clickable PR links and MCP OAuth URLs. */
export function safeExternalUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

/** Normalizes category percentages for the Context Breakdown stacked bar chart. */
export function contextBreakdownSegments(breakdown: DaemonContextBreakdown): { name: string; tokens: number; percent: number; colorKey: string }[] {
  const budget = Math.max(1, breakdown.contextBudget || breakdown.usedTokens + breakdown.freeTokens);
  return breakdown.categories
    .filter((cat) => cat.tokens > 0)
    .map((cat, idx) => ({
      name: cat.name,
      tokens: cat.tokens,
      percent: Math.max(0.5, (cat.tokens / budget) * 100),
      colorKey: cat.colorKey || `cat-${idx % 6}`,
    }));
}
