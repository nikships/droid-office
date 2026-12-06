// Shared types for native local `droid daemon` workers and Thread View controls.
// Pure ES2022: imported by server, web client, and mirrored in Android `core/Protocol.kt` & `ThreadLive.kt`.

/** Execution runtime for a local agent worker (`kind === 'agent' && !cloud && !remote && !ssh`). */
export type WorkerRuntime = 'daemon' | 'pty' | 'handing_off_to_pty' | 'handing_off_to_daemon';

/** Per-session HTTP MCP server name injected into `LocalDaemon` to avoid colliding with `~/.factory/mcp.json`. */
export const OFFICE_MCP_SESSION_NAME = 'droid-office-session';
/** User-level HTTP MCP server name in `~/.factory/mcp.json` used by PTY-hosted Droid CLI sessions. */
export const OFFICE_MCP_USER_NAME = 'droid-office';

/** Recognizes Droid Office's MCP server name across PTY, daemon-session, and Script catalog spellings. */
export function isOfficeMcpServerName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return normalized === OFFICE_MCP_USER_NAME || normalized === OFFICE_MCP_SESSION_NAME || normalized === 'droid_office' || normalized === 'droid_office_session';
}

export interface DaemonContextUsage {
  modelId: string;
  usedTokens: number;
  contextBudget: number;
  freeTokens: number;
}

export interface DaemonContextCategory {
  name: string;
  tokens: number;
  colorKey?: string;
}

export interface DaemonContextBreakdown extends DaemonContextUsage {
  modelDisplayName?: string;
  categories: DaemonContextCategory[];
  mcpServers?: { name: string; toolCount: number; tokens: number }[];
  skills?: { name: string; location: string; tokens: number }[];
  droids?: { name: string; location: string; tokens: number }[];
}

export interface DaemonQueuedItem {
  requestId: string;
  text: string;
  createdAt?: number;
}

export interface DaemonQueueState {
  steering: DaemonQueuedItem[];
  queued: DaemonQueuedItem[];
}

export interface AskUserPromptQuestion {
  index: number;
  topic?: string;
  question: string;
  options: string[];
  optionDescriptions?: string[];
  multiSelect?: boolean;
}

export interface PickOptionsPromptRow {
  id: string;
  label: string;
  detail?: string;
}

export type ThreadInteractivePrompt =
  | {
      kind: 'ask_user';
      requestId: string;
      toolCallId?: string;
      context?: string;
      blocking?: boolean;
      questions: AskUserPromptQuestion[];
    }
  | {
      kind: 'exit_spec_mode';
      requestId: string;
      toolCallId?: string;
      title?: string;
      plan: string;
      planPath?: string;
    }
  | {
      kind: 'pick_options';
      requestId: string;
      toolCallId?: string;
      title: string;
      hint?: string;
      emptyText?: string;
      rows: PickOptionsPromptRow[];
      multi: boolean;
      preselectedIds: string[];
      initialSearch?: string;
    }
  | {
      kind: 'tool_permission';
      requestId: string;
      toolCallId?: string;
      toolName: string;
      confirmationType?: string;
      summary?: string;
      command?: string;
      filePath?: string;
      options?: string[];
    };

export type DaemonPermissionOutcome = 'proceed_once' | 'proceed_always' | 'proceed_auto_run' | 'proceed_auto_run_low' | 'proceed_auto_run_medium' | 'proceed_auto_run_high' | 'proceed_edit' | 'cancel';

export type DaemonPromptReplyPayload =
  | {
      kind: 'ask_user';
      answers?: { index: number; question: string; answer: string }[];
      cancelled?: boolean;
    }
  | {
      kind: 'permission';
      selectedOption: DaemonPermissionOutcome;
      comment?: string;
      editedSpecContent?: string;
    }
  | {
      kind: 'pick_options';
      selectedIds?: string[];
      cancelled?: boolean;
      refresh?: boolean;
    };

export interface DaemonRewindFileSnapshot {
  filePath: string;
  contentHash: string;
  size: number;
}

export interface DaemonRewindCreatedFile {
  filePath: string;
}

export interface DaemonRewindEvictedFile {
  filePath: string;
  reason: string;
}

export interface DaemonRewindInfo {
  availableFiles: DaemonRewindFileSnapshot[];
  createdFiles: DaemonRewindCreatedFile[];
  evictedFiles: DaemonRewindEvictedFile[];
}

export type DaemonMcpServerStatus = 'connecting' | 'connected' | 'disconnected' | 'failed' | 'disabled' | 'needs_auth';
export type DaemonMcpServerType = 'stdio' | 'http' | 'sse';

export interface DaemonMcpServerInfo {
  name: string;
  displayName?: string;
  status: DaemonMcpServerStatus;
  source?: string;
  serverType: DaemonMcpServerType;
  isManaged?: boolean;
  /** True for the per-worker built-in Droid Office MCP connection (`droid-office-session`). */
  builtIn?: boolean;
  error?: string;
  toolCount?: number;
  hasAuthTokens?: boolean;
  requiresAuth?: boolean;
  pendingAuthUrl?: string;
  pendingAuthMessage?: string;
  pendingAuthState?: string;
}

export interface DaemonMcpSummary {
  total: number;
  connected: number;
  connecting?: number;
  failing: number;
  needsAuth: number;
  disabled?: number;
}

export interface DaemonMcpToolInfo {
  name: string;
  serverName: string;
  isEnabled: boolean;
  description?: string;
  isReadOnly?: boolean;
}

export interface DaemonMcpServerAddConfig {
  type: DaemonMcpServerType;
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface DaemonSkillInfo {
  name: string;
  description?: string;
  location: string;
  filePath?: string;
  enabled: boolean;
  userInvocable?: boolean;
}

export interface DaemonSlashCommandInfo {
  name: string;
  description: string;
  argumentHint?: string;
  isExecutable?: boolean;
}

export interface DaemonBackgroundProcess {
  id: string;
  command: string;
  startedAt: number;
  pid?: number;
}

export interface DaemonSetupState {
  running: boolean;
  lines: string[];
  error?: string;
}
