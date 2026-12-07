import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createDecipheriv, createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  AutonomyLevel,
  createWebSocketDaemonClient,
  type DaemonClient,
  DaemonDroidEvent,
  DroidInteractionMode,
  LOCAL_MACHINE_ID,
  MachineType,
  type ReasoningEffort,
  SDK_VERSION,
  SettingsLevel,
  ToolConfirmationOutcome,
} from '@factory/droid-sdk';
import {
  OFFICE_MCP_SESSION_NAME,
  type DaemonContextBreakdown,
  type DaemonMcpServerAddConfig,
  type DaemonMcpServerInfo,
  type DaemonMcpServerStatus,
  type DaemonMcpServerType,
  type DaemonMcpSummary,
  type DaemonMcpToolInfo,
  type DaemonPermissionOutcome,
  type DaemonRewindFileSnapshot,
  type DaemonRewindInfo,
  type DaemonSkillInfo,
  type DaemonSlashCommandInfo,
} from '../shared/daemon.js';
import type { AgentEffort } from '../shared/protocol.js';
import { childEnv, resolveAgent } from './worker-runtime/process.js';

/** Ports reserved by Factory.app (`DEFAULT_PROD_PORT` / `DEFAULT_DEV_PORT`); Droid Office never picks them. */
const RESERVED_DAEMON_PORTS = new Set([37643, 41723]);

const DEFAULT_CONNECT_TIMEOUT_MS = 20_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const KEYCHAIN_SERVICE = 'Factory CLI';
const KEYCHAIN_ACCOUNT = 'auth-encryption-key-security-cli';
const AES_KEY_BYTES = 32;
const AES_IV_BYTES = 16;
const AES_TAG_BYTES = 16;
const JWT_EXPIRY_SKEW_MS = 60_000;
const RECONNECT_INITIAL_MS = 300;
const RECONNECT_MAX_MS = 5_000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export interface PersistedDaemonInfo {
  pid: number;
  port: number;
  droidPath: string;
  authFingerprint: string;
  startedAt?: number;
}

export type LocalDaemonAuth = { kind: 'api-key'; apiKey: string; token: string; fingerprint: string; source: 'env' | 'office' } | { kind: 'workos'; token: string; activeOrganizationId?: string; fingerprint: string };

export interface FactoryWorkOsCredentials {
  access_token: string;
  refresh_token?: string;
  active_organization_id?: string | null;
}

export interface OfficeMcpConnectionConfig {
  hookUrl: string;
  workerHookToken: string;
  workerId: string;
  /** Defaults to true; pass false (e.g. `SubagentSettings.officeMcp === false`) to omit the MCP server. */
  enabled?: boolean;
}

export type DaemonHttpMcpServer = {
  type: 'http';
  name: string;
  url: string;
  headers: { name: string; value: string }[];
};

export interface LocalInitializeSessionOptions {
  cwd: string;
  modelId?: string;
  reasoningEffort?: AgentEffort | ReasoningEffort;
  title?: string;
  workerSystemPrompt?: string;
  mcp?: OfficeMcpConnectionConfig;
  denyTask?: boolean;
}

export interface LocalLoadSessionOptions {
  sessionId: string;
  cwd: string;
  mcp?: OfficeMcpConnectionConfig;
  denyTask?: boolean;
  messageLimit?: number;
}

export interface ProvisionedSession {
  sessionId: string;
  settings: Record<string, unknown>;
  session: Record<string, unknown>;
  messages?: unknown[];
  workingState?: string;
  pendingPermissions?: unknown[];
  pendingAskUserRequests?: unknown[];
  pendingPickOptionsRequests?: unknown[];
  queuedMessagesSnapshot?: unknown[];
  backgroundProcesses?: { capturedAtMs?: number; processes?: unknown[] };
  /** Extra environment variables for the resumed TUI when provisioning fell back to Office's saved API key. */
  env?: Record<string, string>;
}

export interface OpenedDaemonSession {
  sessionId: string;
  updatedAt: number;
  workingState?: string;
  cwd?: string;
}

export interface DaemonSessionListener {
  onNotification?(notification: Record<string, unknown>): void;
  onAskUser?(requestId: string, params: Record<string, unknown>): void;
  onRequestPermission?(requestId: string, params: Record<string, unknown>): void;
  onPickOptions?(requestId: string, params: Record<string, unknown>): void;
  onSessionClosed?(reason: string): void;
  onDisconnect?(): void;
  onReconnected?(): void;
}

/** Narrow interface injected into `WorkerManager` so unit tests can stub 0-turn daemon provisioning cleanly. */
export interface SessionProvisioner {
  provisionSession(options: LocalInitializeSessionOptions): Promise<ProvisionedSession>;
}

/**
 * Transport-facing subset of `DaemonClient`. Core connection/provisioning methods are required;
 * multiplexed session RPC methods are optional so unit-test doubles only need to stub what they exercise.
 */
export type LocalDaemonSdkClient = Pick<
  DaemonClient,
  'connect' | 'disconnect' | 'destroy' | 'isConnected' | 'authenticate' | 'initializeSession' | 'closeSession' | 'checkFolderTrust' | 'trustFolder' | 'onConnectionClose' | 'onConnectionError'
> &
  Partial<
    Pick<
      DaemonClient,
      | 'onTransportMessage'
      | 'loadSession'
      | 'forkSession'
      | 'listOpenedSessions'
      | 'addUserMessage'
      | 'resolveQueuedUserMessage'
      | 'interruptSession'
      | 'updateSessionSettings'
      | 'getContextBreakdown'
      | 'compactSession'
      | 'getRewindInfo'
      | 'executeRewind'
      | 'listMcpServers'
      | 'toggleMcpServer'
      | 'listMcpTools'
      | 'toggleMcpTool'
      | 'authenticateMcpServer'
      | 'submitMcpAuthCode'
      | 'cancelMcpAuth'
      | 'clearMcpAuth'
      | 'addMcpServer'
      | 'removeMcpServer'
      | 'listSkills'
      | 'setSkillDisabled'
      | 'listCommands'
      | 'renameSession'
      | 'killBackgroundProcess'
      | 'sendAskUserResponse'
      | 'sendPermissionResponse'
      | 'sendPickOptionsResponse'
    >
  >;

export interface SpawnedDaemonProcess {
  pid?: number;
  unref(): void;
  once(event: 'exit' | 'error', listener: (...args: unknown[]) => void): unknown;
}

export interface LocalDaemonOptions {
  /** Office-wide `.droid-office` directory where `droid-daemon.json` and `droid-daemon.log` live. */
  dataDir: string;
  /** Agent command or resolved binary path (default `'droid'`). */
  agentCmd?: string | (() => string);
  /** Returns Office's configured `fk-*` Factory API key when connected (`FactoryOffice.key()`). */
  apiKey?: () => string | undefined;
  /** Home directory containing `.factory/auth.v2.*`; defaults to `os.homedir()`. */
  home?: string;
  platform?: NodeJS.Platform;
  /** Clean child environment builder; defaults to `childEnv`. */
  env?: () => Record<string, string>;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  resolveDroidPath?: (cmd: string) => string | null;
  pickPort?: () => Promise<number>;
  isPidAlive?: (pid: number) => boolean;
  verifyDaemonPid?: (info: Pick<PersistedDaemonInfo, 'pid' | 'port' | 'droidPath'>) => boolean;
  killPid?: (pid: number, signal?: NodeJS.Signals) => void;
  spawnDaemon?: (droidPath: string, args: string[], env: Record<string, string>, logFile: string) => SpawnedDaemonProcess;
  createClient?: (auth: LocalDaemonAuth) => LocalDaemonSdkClient;
  readKeychainKey?: () => Promise<string | null>;
  refreshWorkOsAuth?: (droidPath: string, env: Record<string, string>) => Promise<void>;
}

/** Decrypts Droid's `auth.v2.file` / `auth.v2.loginkeychain` (`<iv_b64>:<tag_b64>:<ciphertext_b64>`, AES-256-GCM, 16-byte IV & tag). */
export function decryptFactoryAuthV2(ciphertext: string, key: Buffer): FactoryWorkOsCredentials {
  if (key.length !== AES_KEY_BYTES) throw new Error(`Invalid Factory auth key length: expected ${AES_KEY_BYTES}, got ${key.length}`);
  const parts = ciphertext.trim().split(':');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) throw new Error('Invalid encrypted Factory auth format');
  const iv = Buffer.from(parts[0], 'base64');
  const tag = Buffer.from(parts[1], 'base64');
  const encrypted = Buffer.from(parts[2], 'base64');
  if (iv.length !== AES_IV_BYTES || tag.length !== AES_TAG_BYTES) throw new Error('Invalid Factory auth IV or auth tag length');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const json = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  const parsed = record(JSON.parse(json));
  if (typeof parsed.access_token !== 'string' || !parsed.access_token.trim()) {
    throw new Error('Decrypted Factory credentials contain no access_token');
  }
  return {
    access_token: parsed.access_token.trim(),
    ...(typeof parsed.refresh_token === 'string' && parsed.refresh_token.trim() ? { refresh_token: parsed.refresh_token.trim() } : {}),
    ...(typeof parsed.active_organization_id === 'string' || parsed.active_organization_id === null ? { active_organization_id: parsed.active_organization_id } : {}),
  };
}

/** True when a JWT `access_token` has a parseable `exp` claim at or within `skewMs` of `now`. */
export function isJwtExpired(token: string, now = Date.now(), skewMs = JWT_EXPIRY_SKEW_MS): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return false;
    const payload = record(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')));
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return false;
    return now >= payload.exp * 1000 - skewMs;
  } catch {
    return false;
  }
}

function readMacKeychainAuthKey(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'], { encoding: 'utf8', timeout: 5_000 }, (err, stdout) => {
      if (err) {
        resolve(null);
        return;
      }
      const trimmed = stdout.replace(/\r?\n$/, '').trim();
      resolve(trimmed || null);
    });
  });
}

function defaultRefreshWorkOsAuth(droidPath: string, env: Record<string, string>): Promise<void> {
  return new Promise((resolve) => {
    execFile(droidPath, ['doctor', '--json', '--checks', 'auth'], { encoding: 'utf8', timeout: 30_000, env }, () => resolve());
  });
}

function decodeBase64Key(raw: string | null | undefined): Buffer | null {
  if (!raw?.trim()) return null;
  const buf = Buffer.from(raw.trim(), 'base64');
  return buf.length === AES_KEY_BYTES ? buf : null;
}

function tryReadText(filePath: string): string | null {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

interface WorkOsAuthDetail {
  kind: 'keychain' | 'keyfile';
  filePath: string;
  cipher: string;
  keyText?: string;
  creds: FactoryWorkOsCredentials;
}

async function readFactoryWorkOsAuthDetail(opts: { home: string; platform: NodeJS.Platform; disableKeyring?: boolean; readKeychainKey?: () => Promise<string | null> }): Promise<WorkOsAuthDetail | null> {
  const factoryDir = path.join(opts.home, '.factory');
  if (!opts.disableKeyring && opts.platform === 'darwin') {
    const keychainFile = path.join(factoryDir, 'auth.v2.loginkeychain');
    const cipher = tryReadText(keychainFile);
    if (cipher !== null) {
      try {
        const keyB64 = await (opts.readKeychainKey ?? readMacKeychainAuthKey)();
        const key = decodeBase64Key(keyB64);
        if (key) {
          return { kind: 'keychain', filePath: keychainFile, cipher, creds: decryptFactoryAuthV2(cipher, key) };
        }
      } catch {
        // fall back to keyfile-v2
      }
    }
  }
  const authFile = path.join(factoryDir, 'auth.v2.file');
  const keyFile = path.join(factoryDir, 'auth.v2.key');
  const cipher = tryReadText(authFile);
  const keyText = tryReadText(keyFile);
  if (cipher === null || keyText === null) return null;
  try {
    const key = decodeBase64Key(keyText);
    if (!key) return null;
    return { kind: 'keyfile', filePath: authFile, cipher, keyText, creds: decryptFactoryAuthV2(cipher, key) };
  } catch {
    return null;
  }
}

/**
 * Reads Droid's local WorkOS credentials in Droid's exact resolution order:
 * 1. macOS Keychain (`~/.factory/auth.v2.loginkeychain` + `security` key) unless `FACTORY_DISABLE_KEYRING` is set,
 * 2. Keyfile (`~/.factory/auth.v2.file` + `~/.factory/auth.v2.key`).
 */
export async function readFactoryWorkOsAuth(opts: { home: string; platform: NodeJS.Platform; disableKeyring?: boolean; readKeychainKey?: () => Promise<string | null> }): Promise<FactoryWorkOsCredentials | null> {
  return (await readFactoryWorkOsAuthDetail(opts))?.creds ?? null;
}

/**
 * Builds the per-session HTTP MCP entry (`droid-office-session`) for `initializeSession` / `loadSession`.
 * Uses `OFFICE_MCP_SESSION_NAME` so it never collides with user-level `~/.factory/mcp.json` (`droid-office`),
 * and omits the `oauth` property completely so `@factory/droid-sdk` never throws `requireMcpOAuthOptOutSupport()`.
 */
export function buildOfficeMcpServers(mcp?: OfficeMcpConnectionConfig): DaemonHttpMcpServer[] | undefined {
  if (!mcp || mcp.enabled === false) return undefined;
  const baseUrl = mcp.hookUrl.replace(/\/+$/, '');
  if (!baseUrl || !mcp.workerHookToken || !mcp.workerId) return undefined;
  return [
    {
      type: 'http',
      name: OFFICE_MCP_SESSION_NAME,
      url: `${baseUrl}/office/mcp`,
      headers: [
        { name: 'Authorization', value: `Bearer ${mcp.workerHookToken}` },
        { name: 'x-droid-office-worker-id', value: mcp.workerId },
        { name: 'x-droid-office-url', value: baseUrl },
      ],
    },
  ];
}

/** Summarizes MCP server statuses for the Thread header pill. */
export function summarizeMcpServers(servers: readonly DaemonMcpServerInfo[]): DaemonMcpSummary {
  let connected = 0;
  let connecting = 0;
  let failing = 0;
  let needsAuth = 0;
  let disabled = 0;
  for (const server of servers) {
    switch (server.status) {
      case 'connected':
        connected++;
        break;
      case 'connecting':
        connecting++;
        break;
      case 'failed':
        failing++;
        break;
      case 'needs_auth':
        needsAuth++;
        break;
      case 'disabled':
        disabled++;
        break;
      default:
        break;
    }
  }
  return {
    total: servers.length,
    connected,
    ...(connecting > 0 ? { connecting } : {}),
    failing,
    needsAuth,
    ...(disabled > 0 ? { disabled } : {}),
  };
}

function normalizeMcpStatus(raw: unknown): DaemonMcpServerStatus {
  const s = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (s === 'connected' || s === 'connecting' || s === 'disconnected' || s === 'failed' || s === 'disabled' || s === 'needs_auth') {
    return s;
  }
  if (s === 'error') return 'failed';
  if (s === 'needsauth' || s === 'auth_required' || s === 'unauthorized') return 'needs_auth';
  return 'disconnected';
}

function normalizeMcpType(raw: unknown): DaemonMcpServerType {
  if (raw === 'stdio' || raw === 'http' || raw === 'sse') return raw;
  return 'http';
}

export function normalizeMcpServerInfo(raw: unknown): DaemonMcpServerInfo | undefined {
  const obj = record(raw);
  const name = str(obj.name);
  if (!name) return undefined;
  const builtIn = name === OFFICE_MCP_SESSION_NAME;
  const status = normalizeMcpStatus(obj.status);
  const serverType = normalizeMcpType(obj.serverType ?? obj.type);
  const displayName = str(obj.displayName) ?? (builtIn ? 'Droid Office' : undefined);
  const source = str(obj.source);
  const error = str(obj.error);
  const toolCount = num(obj.toolCount);
  const pendingAuth = record(obj.pendingAuth);
  const pendingAuthUrl = str(obj.pendingAuthUrl) ?? str(pendingAuth.authUrl) ?? str(pendingAuth.url);
  const pendingAuthMessage = str(obj.pendingAuthMessage) ?? str(pendingAuth.message);
  const pendingAuthState = str(obj.pendingAuthState) ?? str(pendingAuth.state);
  return {
    name,
    ...(displayName ? { displayName } : {}),
    status,
    ...(source ? { source } : {}),
    serverType,
    ...(typeof obj.isManaged === 'boolean' ? { isManaged: obj.isManaged } : {}),
    ...(builtIn ? { builtIn: true } : {}),
    ...(error ? { error } : {}),
    ...(toolCount !== undefined ? { toolCount } : {}),
    ...(typeof obj.hasAuthTokens === 'boolean' ? { hasAuthTokens: obj.hasAuthTokens } : {}),
    ...(typeof obj.requiresAuth === 'boolean' ? { requiresAuth: obj.requiresAuth } : {}),
    ...(pendingAuthUrl ? { pendingAuthUrl } : {}),
    ...(pendingAuthMessage ? { pendingAuthMessage } : {}),
    ...(pendingAuthState ? { pendingAuthState } : {}),
  };
}

function toSdkOutcome(outcome: DaemonPermissionOutcome): ToolConfirmationOutcome {
  switch (outcome) {
    case 'proceed_once':
      return ToolConfirmationOutcome.ProceedOnce;
    case 'proceed_always':
      return ToolConfirmationOutcome.ProceedAlways;
    case 'proceed_auto_run':
      return ToolConfirmationOutcome.ProceedAutoRun;
    case 'proceed_auto_run_low':
      return ToolConfirmationOutcome.ProceedAutoRunLow;
    case 'proceed_auto_run_medium':
      return ToolConfirmationOutcome.ProceedAutoRunMedium;
    case 'proceed_auto_run_high':
      return ToolConfirmationOutcome.ProceedAutoRunHigh;
    case 'proceed_edit':
      return ToolConfirmationOutcome.ProceedEdit;
    case 'cancel':
      return ToolConfirmationOutcome.Cancel;
  }
}

/** Binds an ephemeral loopback TCP port on `127.0.0.1`, avoiding Factory.app's reserved daemon ports. */
export async function pickFreeLoopbackPort(): Promise<number> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.unref();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const picked = typeof addr === 'object' && addr ? addr.port : 0;
        server.close((err) => (err ? reject(err) : resolve(picked)));
      });
    });
    if (port > 0 && !RESERVED_DAEMON_PORTS.has(port)) return port;
  }
  throw new Error('Could not allocate a free loopback port for droid daemon');
}

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/** Returns true only when `commandLine` starts with `droidPath`, runs `daemon`, and targets `--port <port>`. */
export function matchesDaemonCommand(commandLine: string, droidPath: string, port: number): boolean {
  const trimmed = commandLine.trim();
  if (!trimmed || !droidPath || !Number.isInteger(port) || port <= 0) return false;
  if (trimmed !== droidPath && !trimmed.startsWith(`${droidPath} `) && !trimmed.startsWith(`${droidPath}\t`)) {
    return false;
  }
  const rest = trimmed.slice(droidPath.length).trim();
  if (!rest) return false;
  const tokens = rest.split(/\s+/);
  if (tokens[0] !== 'daemon') return false;
  const portStr = String(port);
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i] === '--port' && tokens[i + 1] === portStr) return true;
    if (tokens[i] === `--port=${portStr}`) return true;
  }
  return false;
}

function defaultVerifyDaemonPid(info: Pick<PersistedDaemonInfo, 'pid' | 'port' | 'droidPath'>): boolean {
  if (!Number.isInteger(info.pid) || info.pid <= 0 || process.platform === 'win32') return false;
  try {
    const cmd = execFileSync('ps', ['-p', String(info.pid), '-o', 'command='], { encoding: 'utf8', timeout: 2_000 }).trim();
    return matchesDaemonCommand(cmd, info.droidPath, info.port);
  } catch {
    return false;
  }
}

function defaultKillPid(pid: number, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    process.kill(pid, signal);
  } catch {
    // already exited
  }
}

function defaultSpawnDaemon(droidPath: string, args: string[], env: Record<string, string>, logFile: string): ChildProcess {
  mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
  let fd: number | undefined;
  try {
    fd = openSync(logFile, 'a', 0o600);
  } catch {
    fd = undefined;
  }
  try {
    const child = spawn(droidPath, args, {
      // The daemon loads AGENTS.md and skills from its own folder into every session, so it must not inherit the office's cwd.
      cwd: path.parse(os.homedir()).root,
      detached: true,
      stdio: fd !== undefined ? ['ignore', fd, fd] : 'ignore',
      env,
    });
    child.unref();
    return child;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

function writePrivateJson(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

function readPersistedDaemonInfo(file: string): PersistedDaemonInfo | null {
  if (!existsSync(file)) return null;
  try {
    const raw = record(JSON.parse(readFileSync(file, 'utf8')));
    if (
      typeof raw.pid !== 'number' ||
      !Number.isInteger(raw.pid) ||
      raw.pid <= 0 ||
      typeof raw.port !== 'number' ||
      !Number.isInteger(raw.port) ||
      raw.port <= 0 ||
      typeof raw.droidPath !== 'string' ||
      !raw.droidPath ||
      typeof raw.authFingerprint !== 'string'
    ) {
      return null;
    }
    return {
      pid: raw.pid,
      port: raw.port,
      droidPath: raw.droidPath,
      authFingerprint: raw.authFingerprint,
      ...(typeof raw.startedAt === 'number' ? { startedAt: raw.startedAt } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Manages the office's single local `droid daemon` process, multiplexing all daemon-hosted workers
 * over one WebSocket connection and providing both live native sessions and 0-turn PTY provisioning.
 */
export class LocalDaemon implements SessionProvisioner {
  readonly stateFile: string;
  readonly logFile: string;

  private client?: LocalDaemonSdkClient;
  private activeDaemon?: PersistedDaemonInfo;
  private activeAuth?: LocalDaemonAuth;
  private cachedWorkOs?: { kind: 'keychain' | 'keyfile'; filePath: string; cipher: string; keyText?: string; disableKeyring: boolean; creds: FactoryWorkOsCredentials };
  private starting?: Promise<void>;
  private reconnectTimer?: NodeJS.Timeout;
  private reconnectDelayMs = RECONNECT_INITIAL_MS;
  private stopped = false;

  private readonly trustedFolders = new Set<string>();
  /** Live child PIDs spawned by this instance (cleared on child exit), safe to signal without re-probing ps. */
  private readonly verifiedPids = new Set<number>();
  /** Registered session listeners keyed by Droid `sessionId`. */
  private readonly sessionListeners = new Map<string, DaemonSessionListener>();

  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly env: () => Record<string, string>;
  private readonly home: string;
  private readonly platform: NodeJS.Platform;
  private readonly isPidAlive: (pid: number) => boolean;
  private readonly verifyDaemonPid: (info: Pick<PersistedDaemonInfo, 'pid' | 'port' | 'droidPath'>) => boolean;
  private readonly killPid: (pid: number, signal?: NodeJS.Signals) => void;
  private readonly spawnDaemon: (droidPath: string, args: string[], env: Record<string, string>, logFile: string) => SpawnedDaemonProcess;
  private readonly pickPort: () => Promise<number>;
  private readonly resolveDroid: (cmd: string) => string | null;

  constructor(private readonly opts: LocalDaemonOptions) {
    this.stateFile = path.join(opts.dataDir, 'droid-daemon.json');
    this.logFile = path.join(opts.dataDir, 'droid-daemon.log');
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.env = opts.env ?? childEnv;
    this.home = opts.home ?? os.homedir();
    this.platform = opts.platform ?? process.platform;
    this.isPidAlive = opts.isPidAlive ?? defaultIsPidAlive;
    this.verifyDaemonPid = opts.verifyDaemonPid ?? defaultVerifyDaemonPid;
    this.killPid = opts.killPid ?? defaultKillPid;
    this.spawnDaemon = opts.spawnDaemon ?? defaultSpawnDaemon;
    this.pickPort = opts.pickPort ?? pickFreeLoopbackPort;
    this.resolveDroid = opts.resolveDroidPath ?? resolveAgent;
  }

  /** Current persisted/connected daemon metadata, if running. */
  info(): PersistedDaemonInfo | null {
    return this.activeDaemon ? { ...this.activeDaemon } : readPersistedDaemonInfo(this.stateFile);
  }

  isConnected(): boolean {
    return Boolean(this.client?.isConnected());
  }

  /** Registers a per-session listener for multiplexed notifications and interactive RPC prompts. */
  registerSession(sessionId: string, listener: DaemonSessionListener): void {
    this.sessionListeners.set(sessionId, listener);
  }

  /** Unregisters a session listener (optionally only if it still matches `listener`). */
  unregisterSession(sessionId: string, listener?: DaemonSessionListener): void {
    if (!listener || this.sessionListeners.get(sessionId) === listener) {
      this.sessionListeners.delete(sessionId);
    }
  }

  /**
   * Normal Office restart (`keep = true`): closes the WebSocket client while leaving the detached
   * `droid daemon` process and `.droid-office/droid-daemon.json` intact so the next office reuses it.
   */
  disconnect(): void {
    this.clearReconnectTimer();
    this.cachedWorkOs = undefined;
    this.sessionListeners.clear();
    this.closeClient();
  }

  /**
   * Full shutdown (`keep = false`): closes the WebSocket client, terminates the detached
   * `droid daemon` PID, and removes `.droid-office/droid-daemon.json`.
   */
  stop(): void {
    this.stopped = true;
    this.clearReconnectTimer();
    this.cachedWorkOs = undefined;
    this.trustedFolders.clear();
    this.sessionListeners.clear();
    const connectedPid = this.client?.isConnected() ? this.activeDaemon?.pid : undefined;
    this.closeClient();
    const persisted = this.activeDaemon ?? readPersistedDaemonInfo(this.stateFile);
    this.activeDaemon = undefined;
    if (persisted && (persisted.pid === connectedPid || this.canSignalPid(persisted))) {
      this.killPid(persisted.pid, 'SIGTERM');
      this.verifiedPids.delete(persisted.pid);
    }
    this.removeStateFile();
  }

  private matchCachedWorkOs(disableKeyring: boolean): FactoryWorkOsCredentials | null {
    const cached = this.cachedWorkOs;
    if (!cached || cached.disableKeyring !== disableKeyring) return null;
    if (isJwtExpired(cached.creds.access_token, this.now())) {
      this.cachedWorkOs = undefined;
      return null;
    }
    const cipher = tryReadText(cached.filePath);
    if (cipher === null || cipher !== cached.cipher) {
      this.cachedWorkOs = undefined;
      return null;
    }
    if (cached.kind === 'keyfile') {
      const keyText = tryReadText(path.join(this.home, '.factory', 'auth.v2.key'));
      if (keyText === null || keyText !== cached.keyText) {
        this.cachedWorkOs = undefined;
        return null;
      }
    }
    return cached.creds;
  }

  private async readWorkOsCached(disableKeyring: boolean): Promise<FactoryWorkOsCredentials | null> {
    const hit = this.matchCachedWorkOs(disableKeyring);
    if (hit) return hit;
    const detail = await readFactoryWorkOsAuthDetail({
      home: this.home,
      platform: this.platform,
      disableKeyring,
      readKeychainKey: this.opts.readKeychainKey,
    });
    if (!detail) return null;
    if (!isJwtExpired(detail.creds.access_token, this.now())) {
      this.cachedWorkOs = { ...detail, disableKeyring };
    }
    return detail.creds;
  }

  /**
   * Resolves authentication credentials using the same precedence as the local Droid CLI so both
   * daemon sessions and handed-off PTYs use one effective credential:
   * 1. Inherited `FACTORY_API_KEY` from env
   * 2. Local WorkOS CLI credentials (`~/.factory/auth.v2.*`)
   * 3. Saved Office API key fallback (`opts.apiKey`), propagated to a handed-off PTY via `ProvisionedSession.env`
   */
  async resolveAuth(droidPath?: string): Promise<LocalDaemonAuth> {
    const baseEnv = this.env();
    const envKey = baseEnv.FACTORY_API_KEY?.trim();
    if (envKey) {
      const hash = createHash('sha256').update(envKey).digest('hex').slice(0, 16);
      return { kind: 'api-key', apiKey: envKey, token: envKey, fingerprint: `api-key:${hash}`, source: 'env' };
    }
    const disableKeyring = baseEnv.FACTORY_DISABLE_KEYRING === '1' || baseEnv.FACTORY_DISABLE_KEYRING === 'true';
    let creds = await this.readWorkOsCached(disableKeyring);
    if (creds && isJwtExpired(creds.access_token, this.now())) {
      this.cachedWorkOs = undefined;
      const resolvedDroid = droidPath ?? this.resolveDroidBinary();
      if (resolvedDroid) {
        await (this.opts.refreshWorkOsAuth ?? defaultRefreshWorkOsAuth)(resolvedDroid, baseEnv);
        const refreshed = await this.readWorkOsCached(disableKeyring);
        if (refreshed) creds = refreshed;
      }
    }
    if (creds && !isJwtExpired(creds.access_token, this.now())) {
      return {
        kind: 'workos',
        token: creds.access_token,
        ...(creds.active_organization_id ? { activeOrganizationId: creds.active_organization_id } : {}),
        fingerprint: 'workos',
      };
    }
    const officeKey = this.opts.apiKey?.()?.trim();
    if (officeKey) {
      const hash = createHash('sha256').update(officeKey).digest('hex').slice(0, 16);
      return { kind: 'api-key', apiKey: officeKey, token: officeKey, fingerprint: `api-key:${hash}`, source: 'office' };
    }
    if (creds) {
      return {
        kind: 'workos',
        token: creds.access_token,
        ...(creds.active_organization_id ? { activeOrganizationId: creds.active_organization_id } : {}),
        fingerprint: 'workos',
      };
    }
    throw new Error('Droid is not signed in and no Factory API key is configured.');
  }

  /** Extra env needed if a session falls back to Office's saved API key (for PTY handoff). */
  handoffEnv(): Record<string, string> | undefined {
    return this.activeAuth?.kind === 'api-key' && this.activeAuth.source === 'office' ? { FACTORY_API_KEY: this.activeAuth.apiKey } : undefined;
  }

  /** Pre-warms `droid daemon`, auth, and optional folder trust asynchronously (e.g. at server boot). */
  async prewarm(folderPath?: string): Promise<void> {
    if (this.stopped) return;
    await this.ensureStarted();
    if (folderPath && !this.stopped) {
      await this.ensureFolderTrusted(folderPath);
    }
  }

  /** Ensures a matching `droid daemon` is running and authenticated over WebSocket. */
  async ensureStarted(): Promise<void> {
    if (this.stopped) throw new Error('LocalDaemon has been stopped');
    const droidPath = this.resolveDroidBinary();
    if (!droidPath) throw new Error('Droid CLI executable could not be found');

    if (this.starting) {
      await this.starting;
      if (this.stopped) throw new Error('LocalDaemon has been stopped');
    }

    const auth = await this.resolveAuth(droidPath);
    if (this.stopped) throw new Error('LocalDaemon has been stopped');

    if (this.client?.isConnected() && this.activeDaemon && this.activeDaemon.droidPath === droidPath && this.activeDaemon.authFingerprint === auth.fingerprint && this.sameToken(this.activeAuth, auth)) {
      return;
    }

    const run = this.startOrAttach(droidPath, auth).finally(() => {
      if (this.starting === run) this.starting = undefined;
    });
    this.starting = run;
    await run;
  }

  private hasTrustedAncestor(resolved: string): boolean {
    let cur = resolved;
    for (;;) {
      if (this.trustedFolders.has(cur)) return true;
      const parent = path.dirname(cur);
      if (parent === cur) return false;
      cur = parent;
    }
  }

  private async ensureFolderTrustedWithClient(client: LocalDaemonSdkClient, resolved: string): Promise<void> {
    if (this.hasTrustedAncestor(resolved)) return;
    const status = await client.checkFolderTrust({ path: resolved });
    if (!status.isTrusted) {
      const trusted = await client.trustFolder({ path: resolved });
      if (trusted.trustRootPath) this.trustedFolders.add(trusted.trustRootPath);
    } else if (status.trustRootPath) {
      this.trustedFolders.add(status.trustRootPath);
    }
    this.trustedFolders.add(resolved);
  }

  /** Ensures `folderPath` is trusted by `droid daemon` so session init/load succeeds on new worktrees/checkouts. */
  async ensureFolderTrusted(folderPath: string): Promise<void> {
    const resolved = path.resolve(folderPath);
    if (this.hasTrustedAncestor(resolved)) return;
    const client = await this.readyClient();
    await this.ensureFolderTrustedWithClient(client, resolved);
  }

  private async initializeSessionWithClient(client: LocalDaemonSdkClient, options: LocalInitializeSessionOptions, includeMcp: boolean): Promise<ProvisionedSession> {
    const cwd = path.resolve(options.cwd);
    const token = this.requireToken();
    const mcpServers = includeMcp ? buildOfficeMcpServers(options.mcp) : undefined;
    const disabledToolIds = options.denyTask ? ['Task'] : undefined;
    const append = options.workerSystemPrompt?.trim() ? options.workerSystemPrompt : undefined;

    const result = await client.initializeSession({
      machineId: LOCAL_MACHINE_ID,
      cwd,
      token,
      skipPermissionsUnsafe: true,
      interactionMode: DroidInteractionMode.Auto,
      autonomyLevel: AutonomyLevel.High,
      disableInactivityTimeout: true,
      ...(options.modelId ? { modelId: options.modelId } : {}),
      ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort as ReasoningEffort } : {}),
      ...(options.title ? { title: options.title } : {}),
      ...(mcpServers ? { mcpServers } : {}),
      ...(disabledToolIds ? { disabledToolIds } : {}),
      ...(append ? { systemPrompt: { type: 'preset', preset: 'droid', append } } : {}),
    });
    const env = this.handoffEnv();
    return {
      sessionId: result.sessionId,
      settings: record(result.settings),
      session: record(result.session),
      ...(env ? { env } : {}),
    };
  }

  /** Creates a new local Droid session on the daemon with full office session settings and Office MCP injection. */
  async initializeSession(options: LocalInitializeSessionOptions): Promise<ProvisionedSession> {
    const client = await this.readyClient();
    const cwd = path.resolve(options.cwd);
    await this.ensureFolderTrustedWithClient(client, cwd);
    return this.initializeSessionWithClient(client, options, true);
  }

  /**
   * Loads (or reattaches to) an existing session on the daemon with `skipPermissionsUnsafe: true`,
   * `disableInactivityTimeout: true`, and per-worker Office MCP injection.
   */
  async loadSession(options: LocalLoadSessionOptions): Promise<ProvisionedSession> {
    const client = await this.readyClient();
    if (!client.loadSession) throw new Error('LocalDaemon client does not support loadSession');
    const cwd = path.resolve(options.cwd);
    await this.ensureFolderTrustedWithClient(client, cwd);
    const token = this.requireToken();
    const mcpServers = buildOfficeMcpServers(options.mcp);
    const disabledToolIds = options.denyTask ? ['Task'] : undefined;

    const params = {
      sessionId: options.sessionId,
      machineId: LOCAL_MACHINE_ID,
      cwd,
      token,
      skipPermissionsUnsafe: true,
      disableInactivityTimeout: true,
      ...(mcpServers ? { mcpServers } : {}),
      ...(disabledToolIds ? { disabledToolIds } : {}),
      ...(options.messageLimit !== undefined ? { messageLimit: options.messageLimit } : {}),
    } as Parameters<NonNullable<LocalDaemonSdkClient['loadSession']>>[0];

    const result = await client.loadSession(params);
    const env = this.handoffEnv();
    const raw = record(result);
    const sess = record(result.session);
    const loadedMessages = Array.isArray(sess.messages) ? sess.messages : Array.isArray(raw.messages) ? raw.messages : undefined;
    const workingState = str(raw.workingState) ?? str(sess.workingState);
    const pendingPermissions = Array.isArray(raw.pendingPermissions) ? raw.pendingPermissions : Array.isArray(raw.pendingPermissionRequests) ? raw.pendingPermissionRequests : undefined;
    const pendingAskUserRequests = Array.isArray(raw.pendingAskUserRequests) ? raw.pendingAskUserRequests : undefined;
    const pendingPickOptionsRequests = Array.isArray(raw.pendingPickOptionsRequests) ? raw.pendingPickOptionsRequests : undefined;
    const queuedMessagesSnapshot = Array.isArray(raw.queuedMessagesSnapshot) ? raw.queuedMessagesSnapshot : Array.isArray(raw.queuedMessages) ? raw.queuedMessages : undefined;
    const rawBg = record(raw.backgroundProcesses);
    const backgroundProcesses = Array.isArray(rawBg.processes)
      ? {
          ...(num(rawBg.capturedAtMs) !== undefined ? { capturedAtMs: num(rawBg.capturedAtMs) } : {}),
          processes: rawBg.processes,
        }
      : undefined;
    return {
      sessionId: options.sessionId,
      settings: record(result.settings),
      session: sess,
      ...(loadedMessages ? { messages: loadedMessages } : {}),
      ...(workingState ? { workingState } : {}),
      ...(pendingPermissions ? { pendingPermissions } : {}),
      ...(pendingAskUserRequests ? { pendingAskUserRequests } : {}),
      ...(pendingPickOptionsRequests ? { pendingPickOptionsRequests } : {}),
      ...(queuedMessagesSnapshot ? { queuedMessagesSnapshot } : {}),
      ...(backgroundProcesses ? { backgroundProcesses } : {}),
      ...(env ? { env } : {}),
    };
  }

  /** Forks an existing daemon session into a new session ID. */
  async forkSession(options: { sessionId: string; title?: string; tags?: { name: string; metadata?: Record<string, string> }[] }): Promise<{ newSessionId: string }> {
    const client = await this.readyClient();
    if (!client.forkSession) throw new Error('LocalDaemon client does not support forkSession');
    const res = await client.forkSession({
      sessionId: options.sessionId,
      ...(options.title ? { title: options.title } : {}),
      ...(options.tags ? { tags: options.tags } : {}),
    });
    return { newSessionId: res.newSessionId };
  }

  /** Lists sessions currently open in the running `droid daemon` process (used on Office restart). */
  async listOpenedSessions(): Promise<OpenedDaemonSession[]> {
    const client = await this.readyClient();
    if (!client.listOpenedSessions) return [];
    const res = await client.listOpenedSessions();
    const list = Array.isArray(res?.sessions) ? res.sessions : [];
    return list
      .map((item) => {
        const obj = record(item);
        const sessionId = str(obj.sessionId);
        if (!sessionId) return undefined;
        return {
          sessionId,
          updatedAt: num(obj.updatedAt) ?? 0,
          ...(str(obj.workingState) ? { workingState: str(obj.workingState) } : {}),
          ...(str(obj.cwd) ? { cwd: str(obj.cwd) } : {}),
        };
      })
      .filter((x): x is OpenedDaemonSession => Boolean(x));
  }

  /** Closes `sessionId` on the daemon, preserving an empty 0-turn draft on disk when requested. */
  async closeSession(sessionId: string, opts?: { preserveEmptyDraft?: boolean }): Promise<void> {
    const client = await this.readyClient();
    await client.closeSession({
      sessionId,
      ...(opts?.preserveEmptyDraft !== undefined ? { preserveEmptyDraft: opts.preserveEmptyDraft } : {}),
    });
  }

  /**
   * 0-turn session provisioning for interactive TUI handoff:
   * initializes the session on the daemon (without throwaway MCP connections that `closeSession`
   * immediately discards), then closes it with `preserveEmptyDraft: true` so `droid resume`
   * inherits all persisted state and connects Office MCP directly from `~/.factory/mcp.json`.
   */
  async provisionSession(options: LocalInitializeSessionOptions): Promise<ProvisionedSession> {
    const client = await this.readyClient();
    const cwd = path.resolve(options.cwd);
    await this.ensureFolderTrustedWithClient(client, cwd);
    const provisioned = await this.initializeSessionWithClient(client, options, false);
    const closeClient = client.isConnected() ? client : await this.readyClient();
    await closeClient.closeSession({
      sessionId: provisioned.sessionId,
      preserveEmptyDraft: true,
    });
    return provisioned;
  }

  /** Sends a user message (normal, mid-turn steering `end_of_turn`, or queued `end_of_loop`). */
  async addUserMessage(
    sessionId: string,
    opts: {
      text: string;
      content?: Parameters<NonNullable<LocalDaemonSdkClient['addUserMessage']>>[0]['content'];
      queuePlacement?: 'end_of_turn' | 'end_of_loop';
      requestId?: string;
    },
  ): Promise<void> {
    const client = await this.readyClient();
    if (!client.addUserMessage) throw new Error('LocalDaemon client does not support addUserMessage');
    const queuePlacement = opts.queuePlacement === 'end_of_loop' ? 'end_of_loop' : opts.queuePlacement === 'end_of_turn' ? 'end_of_turn' : undefined;
    await client.addUserMessage(
      {
        sessionId,
        text: opts.text,
        ...(opts.content ? { content: opts.content } : {}),
        ...(queuePlacement ? { queuePlacement } : {}),
      } as Parameters<NonNullable<LocalDaemonSdkClient['addUserMessage']>>[0],
      opts.requestId,
    );
  }

  /** Promotes, demotes, or deletes a queued user message on a daemon session. */
  async resolveQueuedUserMessage(sessionId: string, queueRequestId: string, action: 'steer' | 'queue' | 'delete'): Promise<void> {
    const client = await this.readyClient();
    if (!client.resolveQueuedUserMessage) throw new Error('LocalDaemon client does not support resolveQueuedUserMessage');
    if (action === 'delete') {
      await client.resolveQueuedUserMessage({
        sessionId,
        requestId: queueRequestId,
        action: 'delete',
      } as Parameters<NonNullable<LocalDaemonSdkClient['resolveQueuedUserMessage']>>[0]);
      return;
    }
    await client.resolveQueuedUserMessage({
      sessionId,
      requestId: queueRequestId,
      action: 'update_queue',
      queuePlacement: action === 'steer' ? 'end_of_turn' : 'end_of_loop',
    } as Parameters<NonNullable<LocalDaemonSdkClient['resolveQueuedUserMessage']>>[0]);
  }

  /** Interrupts the active turn on a daemon session. */
  async interruptSession(sessionId: string): Promise<void> {
    const client = await this.readyClient();
    if (!client.interruptSession) throw new Error('LocalDaemon client does not support interruptSession');
    await client.interruptSession({ sessionId });
  }

  /** Updates model, reasoning effort, and/or Auto/Spec interaction mode instantaneously on a daemon session. */
  async updateSessionSettings(sessionId: string, settings: { modelId?: string; reasoningEffort?: AgentEffort | ReasoningEffort; interactionMode?: 'auto' | 'spec' }): Promise<void> {
    const client = await this.readyClient();
    if (!client.updateSessionSettings) throw new Error('LocalDaemon client does not support updateSessionSettings');
    const interactionMode = settings.interactionMode === 'spec' ? DroidInteractionMode.Spec : settings.interactionMode === 'auto' ? DroidInteractionMode.Auto : undefined;
    await client.updateSessionSettings({
      sessionId,
      ...(settings.modelId !== undefined ? { modelId: settings.modelId } : {}),
      ...(settings.reasoningEffort !== undefined ? { reasoningEffort: settings.reasoningEffort as ReasoningEffort } : {}),
      ...(interactionMode !== undefined ? { interactionMode } : {}),
    });
  }

  /** Fetches full context token breakdown by category, MCP servers, skills, and droids. */
  async getContextBreakdown(sessionId: string): Promise<DaemonContextBreakdown> {
    const client = await this.readyClient();
    if (!client.getContextBreakdown) throw new Error('LocalDaemon client does not support getContextBreakdown');
    const raw = record(await client.getContextBreakdown({ sessionId }));
    const rawCategories = Array.isArray(raw.categories) ? raw.categories : [];
    const categories = rawCategories
      .map((c) => {
        const obj = record(c);
        const name = str(obj.name);
        const tokens = num(obj.tokens);
        if (!name || tokens === undefined) return undefined;
        return { name, tokens, ...(str(obj.colorKey) ? { colorKey: str(obj.colorKey) } : {}) };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const mcpServers = Array.isArray(raw.mcpServers)
      ? raw.mcpServers
          .map((m) => {
            const obj = record(m);
            const name = str(obj.name);
            if (!name) return undefined;
            return { name, toolCount: num(obj.toolCount) ?? 0, tokens: num(obj.tokens) ?? 0 };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : undefined;
    const skills = Array.isArray(raw.skills)
      ? raw.skills
          .map((s) => {
            const obj = record(s);
            const name = str(obj.name);
            if (!name) return undefined;
            return { name, location: str(obj.location) ?? '', tokens: num(obj.tokens) ?? 0 };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : undefined;
    const droids = Array.isArray(raw.droids)
      ? raw.droids
          .map((d) => {
            const obj = record(d);
            const name = str(obj.name);
            if (!name) return undefined;
            return { name, location: str(obj.location) ?? '', tokens: num(obj.tokens) ?? 0 };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : undefined;
    const usedTokens = num(raw.usedTokens) ?? num(raw.totalTokens) ?? 0;
    const contextBudget = num(raw.contextBudget) ?? num(raw.contextWindow) ?? 0;
    const freeTokens = num(raw.freeTokens) ?? Math.max(0, contextBudget - usedTokens);
    return {
      modelId: str(raw.modelId) ?? '',
      ...(str(raw.modelDisplayName) ? { modelDisplayName: str(raw.modelDisplayName) } : {}),
      usedTokens,
      contextBudget,
      freeTokens,
      categories,
      ...(mcpServers ? { mcpServers } : {}),
      ...(skills ? { skills } : {}),
      ...(droids ? { droids } : {}),
    };
  }

  /** Compacts the daemon session, optionally with custom summary instructions. */
  async compactSession(sessionId: string, customInstructions?: string): Promise<{ newSessionId?: string; removedCount?: number }> {
    const client = await this.readyClient();
    if (!client.compactSession) throw new Error('LocalDaemon client does not support compactSession');
    const raw = record(
      await client.compactSession({
        sessionId,
        ...(customInstructions?.trim() ? { customInstructions: customInstructions.trim() } : {}),
      }),
    );
    return {
      ...(str(raw.newSessionId) ? { newSessionId: str(raw.newSessionId) } : {}),
      ...(num(raw.removedCount) !== undefined ? { removedCount: num(raw.removedCount) } : {}),
    };
  }

  /** Fetches restorable, created, and evicted files for a structured daemon rewind. */
  async getRewindInfo(sessionId: string, messageId: string): Promise<DaemonRewindInfo> {
    const client = await this.readyClient();
    if (!client.getRewindInfo) throw new Error('LocalDaemon client does not support getRewindInfo');
    const raw = record(await client.getRewindInfo({ sessionId, messageId }));
    const availableFiles = Array.isArray(raw.availableFiles)
      ? raw.availableFiles
          .map((f) => {
            const obj = record(f);
            const filePath = str(obj.filePath);
            const contentHash = str(obj.contentHash);
            if (!filePath || !contentHash) return undefined;
            return { filePath, contentHash, size: num(obj.size) ?? 0 };
          })
          .filter((x): x is DaemonRewindFileSnapshot => Boolean(x))
      : [];
    const createdFiles = Array.isArray(raw.createdFiles)
      ? raw.createdFiles
          .map((f) => {
            const filePath = str(record(f).filePath);
            return filePath ? { filePath } : undefined;
          })
          .filter((x): x is { filePath: string } => Boolean(x))
      : [];
    const evictedFiles = Array.isArray(raw.evictedFiles)
      ? raw.evictedFiles
          .map((f) => {
            const obj = record(f);
            const filePath = str(obj.filePath);
            if (!filePath) return undefined;
            return { filePath, reason: str(obj.reason) ?? '' };
          })
          .filter((x): x is { filePath: string; reason: string } => Boolean(x))
      : [];
    return { availableFiles, createdFiles, evictedFiles };
  }

  /** Executes a structured daemon rewind with chosen file restores/deletions and fork title. */
  async executeRewind(
    sessionId: string,
    opts: { messageId: string; filesToRestore: DaemonRewindFileSnapshot[]; filesToDelete: { filePath: string }[]; forkTitle: string },
  ): Promise<{ newSessionId?: string; restoredCount?: number; deletedCount?: number; failedRestoreCount?: number; failedDeleteCount?: number }> {
    const client = await this.readyClient();
    if (!client.executeRewind) throw new Error('LocalDaemon client does not support executeRewind');
    const raw = record(
      await client.executeRewind({
        sessionId,
        messageId: opts.messageId,
        filesToRestore: opts.filesToRestore,
        filesToDelete: opts.filesToDelete,
        forkTitle: opts.forkTitle,
      }),
    );
    return {
      ...(str(raw.newSessionId) ? { newSessionId: str(raw.newSessionId) } : {}),
      ...(num(raw.restoredCount) !== undefined ? { restoredCount: num(raw.restoredCount) } : {}),
      ...(num(raw.deletedCount) !== undefined ? { deletedCount: num(raw.deletedCount) } : {}),
      ...(num(raw.failedRestoreCount) !== undefined ? { failedRestoreCount: num(raw.failedRestoreCount) } : {}),
      ...(num(raw.failedDeleteCount) !== undefined ? { failedDeleteCount: num(raw.failedDeleteCount) } : {}),
    };
  }

  /** Lists MCP servers attached to this daemon session and computes compact health counts. */
  async listMcpServers(sessionId: string): Promise<{ servers: DaemonMcpServerInfo[]; summary: DaemonMcpSummary }> {
    const client = await this.readyClient();
    if (!client.listMcpServers) throw new Error('LocalDaemon client does not support listMcpServers');
    const raw = record(await client.listMcpServers({ sessionId }));
    const list = Array.isArray(raw.servers) ? raw.servers : [];
    const servers = list.map((item) => normalizeMcpServerInfo(item)).filter((x): x is DaemonMcpServerInfo => Boolean(x));
    return { servers, summary: summarizeMcpServers(servers) };
  }

  /** Enables or disables a user-level MCP server on this daemon session. */
  async toggleMcpServer(sessionId: string, serverName: string, enabled: boolean): Promise<void> {
    const client = await this.readyClient();
    if (!client.toggleMcpServer) throw new Error('LocalDaemon client does not support toggleMcpServer');
    await client.toggleMcpServer({
      sessionId,
      serverName,
      enabled,
      settingsLevel: SettingsLevel.User,
    });
  }

  /** Lists tools exposed by MCP server(s) on this daemon session. */
  async listMcpTools(sessionId: string, serverName?: string): Promise<DaemonMcpToolInfo[]> {
    const client = await this.readyClient();
    if (!client.listMcpTools) throw new Error('LocalDaemon client does not support listMcpTools');
    const raw = record(await client.listMcpTools({ sessionId }));
    const list = Array.isArray(raw.tools) ? raw.tools : [];
    return list
      .map((item) => {
        const obj = record(item);
        const name = str(obj.name);
        const srv = str(obj.serverName);
        if (!name || !srv) return undefined;
        return {
          name,
          serverName: srv,
          isEnabled: obj.isEnabled !== false,
          ...(str(obj.description) ? { description: str(obj.description) } : {}),
          ...(typeof obj.isReadOnly === 'boolean' ? { isReadOnly: obj.isReadOnly } : {}),
        };
      })
      .filter((x): x is DaemonMcpToolInfo => Boolean(x && (!serverName || x.serverName === serverName)));
  }

  /** Enables or disables a single MCP tool on this daemon session. */
  async toggleMcpTool(sessionId: string, serverName: string, toolName: string, enabled: boolean): Promise<void> {
    const client = await this.readyClient();
    if (!client.toggleMcpTool) throw new Error('LocalDaemon client does not support toggleMcpTool');
    await client.toggleMcpTool({ sessionId, serverName, toolName, enabled });
  }

  /** Initiates OAuth authentication for an MCP server. */
  async authenticateMcpServer(sessionId: string, serverName: string): Promise<{ authUrl?: string; message?: string; state?: string; outcome?: 'started' | 'success' | 'cancelled' | 'failed'; error?: string }> {
    const client = await this.readyClient();
    if (!client.authenticateMcpServer) throw new Error('LocalDaemon client does not support authenticateMcpServer');
    const raw = record(await client.authenticateMcpServer({ sessionId, serverName }));
    const authUrl = str(raw.authUrl) ?? str(raw.url);
    const message = str(raw.message);
    const state = str(raw.state);
    const error = str(raw.error);
    const outcome = error ? 'failed' : raw.authenticated === true || raw.success === true ? 'success' : 'started';
    return {
      ...(authUrl ? { authUrl } : {}),
      ...(message ? { message } : {}),
      ...(state ? { state } : {}),
      outcome,
      ...(error ? { error } : {}),
    };
  }

  /** Submits an OAuth authorization code + state for an MCP server. */
  async submitMcpAuthCode(sessionId: string, serverName: string, code: string, state: string): Promise<void> {
    const client = await this.readyClient();
    if (!client.submitMcpAuthCode) throw new Error('LocalDaemon client does not support submitMcpAuthCode');
    await client.submitMcpAuthCode({ sessionId, serverName, code, state });
  }

  /** Cancels an in-progress MCP OAuth flow. */
  async cancelMcpAuth(sessionId: string, serverName: string): Promise<void> {
    const client = await this.readyClient();
    if (!client.cancelMcpAuth) throw new Error('LocalDaemon client does not support cancelMcpAuth');
    await client.cancelMcpAuth({ sessionId, serverName });
  }

  /** Clears stored OAuth credentials for an MCP server. */
  async clearMcpAuth(sessionId: string, serverName: string): Promise<void> {
    const client = await this.readyClient();
    if (!client.clearMcpAuth) throw new Error('LocalDaemon client does not support clearMcpAuth');
    await client.clearMcpAuth({ sessionId, serverName });
  }

  /** Adds a new MCP server configuration to this daemon session. */
  async addMcpServer(sessionId: string, serverName: string, config: DaemonMcpServerAddConfig): Promise<void> {
    const client = await this.readyClient();
    if (!client.addMcpServer) throw new Error('LocalDaemon client does not support addMcpServer');
    await client.addMcpServer({
      sessionId,
      name: serverName,
      type: config.type,
      ...(config.url ? { url: config.url } : {}),
      ...(config.headers ? { headers: config.headers } : {}),
      ...(config.command ? { command: config.command } : {}),
      ...(config.args ? { args: config.args } : {}),
      ...(config.env ? { env: config.env } : {}),
    });
  }

  /** Removes a user-level MCP server from this daemon session. */
  async removeMcpServer(sessionId: string, serverName: string): Promise<void> {
    const client = await this.readyClient();
    if (!client.removeMcpServer) throw new Error('LocalDaemon client does not support removeMcpServer');
    await client.removeMcpServer({
      sessionId,
      serverName,
      settingsLevel: SettingsLevel.User,
    });
  }

  /** Lists skills visible to this daemon session. */
  async listSkills(sessionId: string): Promise<{ skills: DaemonSkillInfo[]; projectAvailable?: boolean }> {
    const client = await this.readyClient();
    if (!client.listSkills) throw new Error('LocalDaemon client does not support listSkills');
    const raw = record(await client.listSkills({ sessionId }));
    const list = Array.isArray(raw.skills) ? raw.skills : [];
    const skills = list
      .map((item) => {
        const obj = record(item);
        const name = str(obj.name);
        if (!name) return undefined;
        const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : typeof obj.disabled === 'boolean' ? !obj.disabled : true;
        return {
          name,
          ...(str(obj.description) ? { description: str(obj.description) } : {}),
          location: str(obj.location) ?? 'user',
          ...(str(obj.filePath) ? { filePath: str(obj.filePath) } : {}),
          enabled,
          ...(typeof obj.userInvocable === 'boolean' ? { userInvocable: obj.userInvocable } : {}),
        };
      })
      .filter((x): x is DaemonSkillInfo => Boolean(x));
    return {
      skills,
      ...(typeof raw.projectAvailable === 'boolean' ? { projectAvailable: raw.projectAvailable } : {}),
    };
  }

  /** Enables or disables a skill for this daemon session. */
  async setSkillDisabled(sessionId: string, skillName: string, disabled: boolean, settingsLevel?: 'user' | 'project'): Promise<void> {
    const client = await this.readyClient();
    if (!client.setSkillDisabled) throw new Error('LocalDaemon client does not support setSkillDisabled');
    await client.setSkillDisabled({
      sessionId,
      skillName,
      disabled,
      ...(settingsLevel ? { settingsLevel: settingsLevel === 'project' ? SettingsLevel.Project : SettingsLevel.User } : {}),
    });
  }

  /** Lists executable slash commands available on this daemon session. */
  async listCommands(sessionId: string): Promise<DaemonSlashCommandInfo[]> {
    const client = await this.readyClient();
    if (!client.listCommands) throw new Error('LocalDaemon client does not support listCommands');
    const raw = record(await client.listCommands({ sessionId }));
    const list = Array.isArray(raw.commands) ? raw.commands : [];
    return list
      .map((item) => {
        const obj = record(item);
        const name = str(obj.name);
        if (!name) return undefined;
        return {
          name,
          description: str(obj.description) ?? '',
          ...(str(obj.argumentHint) ? { argumentHint: str(obj.argumentHint) } : {}),
          ...(typeof obj.isExecutable === 'boolean' ? { isExecutable: obj.isExecutable } : {}),
        };
      })
      .filter((x): x is DaemonSlashCommandInfo => Boolean(x));
  }

  /** Renames a daemon session. */
  async renameSession(sessionId: string, title: string): Promise<void> {
    const client = await this.readyClient();
    if (!client.renameSession) throw new Error('LocalDaemon client does not support renameSession');
    await client.renameSession({ sessionId, title });
  }

  /** Terminates a background shell process tracked by this daemon session. */
  async killBackgroundProcess(sessionId: string, processId: string): Promise<void> {
    const client = await this.readyClient();
    if (!client.killBackgroundProcess) throw new Error('LocalDaemon client does not support killBackgroundProcess');
    await client.killBackgroundProcess({ sessionId, processId });
  }

  /** Sends a structured reply to a `daemon.ask_user` RPC prompt. */
  async sendAskUserResponse(requestId: string, sessionId: string, payload: { answers?: { index: number; question: string; answer: string }[]; cancelled?: boolean }): Promise<void> {
    const client = await this.readyClient();
    if (!client.sendAskUserResponse) throw new Error('LocalDaemon client does not support sendAskUserResponse');
    client.sendAskUserResponse(requestId, {
      sessionId,
      answers: payload.answers ?? [],
      ...(payload.cancelled ? { cancelled: true } : {}),
    });
  }

  /** Sends a structured reply to a `daemon.request_permission` (including `ExitSpecMode`) RPC prompt. */
  async sendPermissionResponse(requestId: string, sessionId: string, payload: { selectedOption: DaemonPermissionOutcome; comment?: string; editedSpecContent?: string }): Promise<void> {
    const client = await this.readyClient();
    if (!client.sendPermissionResponse) throw new Error('LocalDaemon client does not support sendPermissionResponse');
    client.sendPermissionResponse(requestId, {
      sessionId,
      selectedOption: toSdkOutcome(payload.selectedOption),
      ...(payload.comment !== undefined ? { comment: payload.comment } : {}),
      ...(payload.editedSpecContent !== undefined ? { editedSpecContent: payload.editedSpecContent } : {}),
    });
  }

  /** Sends a structured reply to a `daemon.pick_options` RPC prompt. */
  async sendPickOptionsResponse(requestId: string, sessionId: string, payload: { selectedIds?: string[]; cancelled?: boolean; refresh?: boolean }): Promise<void> {
    const client = await this.readyClient();
    if (!client.sendPickOptionsResponse) throw new Error('LocalDaemon client does not support sendPickOptionsResponse');
    client.sendPickOptionsResponse(requestId, {
      sessionId,
      selectedIds: payload.selectedIds ?? [],
      ...(payload.cancelled ? { cancelled: true } : {}),
      ...(payload.refresh ? { refresh: true } : {}),
    });
  }

  private resolveDroidBinary(): string | null {
    const cmd = typeof this.opts.agentCmd === 'function' ? this.opts.agentCmd() : (this.opts.agentCmd ?? 'droid');
    return this.resolveDroid(cmd);
  }

  private sameToken(a: LocalDaemonAuth | undefined, b: LocalDaemonAuth): boolean {
    return Boolean(a && a.kind === b.kind && a.token === b.token && a.fingerprint === b.fingerprint && (a.kind !== 'api-key' || (b.kind === 'api-key' && a.source === b.source)));
  }

  private requireToken(): string {
    if (!this.activeAuth?.token) throw new Error('LocalDaemon is not authenticated');
    return this.activeAuth.token;
  }

  private async readyClient(): Promise<LocalDaemonSdkClient> {
    await this.ensureStarted();
    if (!this.client?.isConnected()) {
      throw new Error('LocalDaemon WebSocket client is not connected');
    }
    return this.client;
  }

  private makeClient(auth: LocalDaemonAuth): LocalDaemonSdkClient {
    if (this.opts.createClient) return this.opts.createClient(auth);
    return createWebSocketDaemonClient({
      machineType: MachineType.Local,
      getCredential: async () => (auth.kind === 'api-key' ? { apiKey: auth.apiKey } : { token: auth.token }),
      ...(auth.kind === 'workos' && auth.activeOrganizationId ? { getActiveOrganizationId: async () => auth.activeOrganizationId ?? null } : {}),
      clientSurface: 'sdk',
      requestTimeout: this.opts.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      transportConfig: {
        maxConnectRetries: 0,
        initialRetryDelayMs: 0,
        maxRetryDelayMs: 0,
        connectionTimeoutMs: Math.min(10_000, this.opts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS),
      },
    });
  }

  private async startOrAttach(droidPath: string, auth: LocalDaemonAuth): Promise<void> {
    this.closeClient();

    const persisted = readPersistedDaemonInfo(this.stateFile);
    if (persisted) {
      const alive = this.isPidAlive(persisted.pid);
      const compatible = alive && persisted.droidPath === droidPath && persisted.authFingerprint === auth.fingerprint;
      if (compatible) {
        const attached = await this.tryConnectOnce(persisted, auth);
        if (attached) return;
      }
      if (alive && this.canSignalPid(persisted)) {
        this.killPid(persisted.pid, 'SIGTERM');
        this.verifiedPids.delete(persisted.pid);
      }
      this.removeStateFile();
    }

    const port = await this.pickPort();
    if (this.stopped) throw new Error('LocalDaemon has been stopped');
    const baseEnv = this.env();
    const daemonEnv: Record<string, string> = {
      ...baseEnv,
      TERM: 'xterm-256color',
      FACTORY_MACHINE_TYPE: 'local',
      FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false',
      DISABLE_AUTO_UPDATE: 'true',
    };
    delete daemonEnv.FACTORY_AIRGAP_ENABLED;
    if (auth.kind === 'api-key') daemonEnv.FACTORY_API_KEY = auth.apiKey;
    else delete daemonEnv.FACTORY_API_KEY;

    const args = ['daemon', '--port', String(port), '--host', '127.0.0.1'];
    const child = this.spawnDaemon(droidPath, args, daemonEnv, this.logFile);
    const spawnedPid = child.pid;
    let earlyExitError: Error | undefined;
    child.once('error', (err) => {
      if (spawnedPid) this.verifiedPids.delete(spawnedPid);
      earlyExitError = err instanceof Error ? err : new Error(String(err));
    });
    child.once('exit', (code, signal) => {
      if (spawnedPid) this.verifiedPids.delete(spawnedPid);
      earlyExitError = new Error(`droid daemon exited early (code=${String(code)}, signal=${String(signal)})`);
    });
    child.unref();
    if (!spawnedPid) throw new Error('Failed to spawn detached droid daemon (missing PID)');
    this.verifiedPids.add(spawnedPid);

    const recordInfo: PersistedDaemonInfo = {
      pid: spawnedPid,
      port,
      droidPath,
      authFingerprint: auth.fingerprint,
      startedAt: this.now(),
    };
    writePrivateJson(this.stateFile, recordInfo);

    const timeoutMs = this.opts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    const deadline = this.now() + timeoutMs;
    let delayMs = this.opts.pollIntervalMs ?? 60;
    let lastError: unknown;

    while (!this.stopped && this.now() <= deadline) {
      if (earlyExitError) {
        this.removeStateFile();
        throw earlyExitError;
      }
      try {
        await this.connectAndAuthenticate(recordInfo, auth);
        if (this.stopped) {
          this.closeClient();
          break;
        }
        return;
      } catch (err) {
        lastError = err;
        if (earlyExitError) {
          this.removeStateFile();
          throw earlyExitError;
        }
        if (this.now() + delayMs > deadline) break;
        await this.sleep(delayMs);
        delayMs = Math.min(250, Math.round(delayMs * 1.5));
      }
    }

    if (this.verifiedPids.delete(spawnedPid)) this.killPid(spawnedPid, 'SIGTERM');
    this.removeStateFile();
    throw new Error(`Timed out connecting to droid daemon on 127.0.0.1:${port}${lastError instanceof Error ? `: ${lastError.message}` : ''}`);
  }

  private async tryConnectOnce(daemon: PersistedDaemonInfo, auth: LocalDaemonAuth): Promise<boolean> {
    try {
      await this.connectAndAuthenticate(daemon, auth);
      return true;
    } catch {
      return false;
    }
  }

  private async connectAndAuthenticate(daemon: PersistedDaemonInfo, auth: LocalDaemonAuth): Promise<void> {
    const client = this.makeClient(auth);
    this.wireClientHandlers(client);
    try {
      await client.connect(`ws://127.0.0.1:${daemon.port}`);
      await client.authenticate({
        ...(auth.kind === 'api-key'
          ? { apiKey: auth.apiKey }
          : {
              token: auth.token,
              ...(auth.kind === 'workos' && auth.activeOrganizationId ? { activeOrganizationId: auth.activeOrganizationId } : {}),
            }),
        caller: 'sdk',
        metadata: { sdk: { language: 'typescript', version: SDK_VERSION } },
      });
      this.client = client;
      this.activeDaemon = daemon;
      this.activeAuth = auth;
      this.reconnectDelayMs = RECONNECT_INITIAL_MS;
    } catch (err) {
      try {
        client.disconnect();
        client.destroy();
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  }

  private wireClientHandlers(client: LocalDaemonSdkClient): void {
    client.onTransportMessage?.((message) => {
      if (this.client !== client) return;
      this.dispatchTransportMessage(message);
    });
    const onDisconnect = () => {
      if (this.client !== client) return;
      this.client = undefined;
      this.trustedFolders.clear();
      for (const listener of [...this.sessionListeners.values()]) {
        try {
          listener.onDisconnect?.();
        } catch {
          // isolate per-session handler errors
        }
      }
      if (!this.stopped && this.sessionListeners.size > 0) {
        this.scheduleReconnect();
      }
    };
    client.onConnectionClose(onDisconnect);
    client.onConnectionError(() => {
      if (this.client === client && !client.isConnected()) onDisconnect();
    });
  }

  private dispatchTransportMessage(raw: unknown): void {
    const msg = record(raw);
    const method = str(msg.method);
    if (!method) return;
    const params = record(msg.params);
    const sessionId = str(params.sessionId);
    if (!sessionId) return;
    const listener = this.sessionListeners.get(sessionId);
    if (!listener) return;

    if (method === DaemonDroidEvent.SESSION_NOTIFICATION) {
      const notification = record(params.notification);
      const nType = str(notification.type);
      if (nType === 'session_process_exited' || nType === 'session_closed' || nType === 'session_unsubscribed') {
        listener.onSessionClosed?.(nType);
        return;
      }
      if (nType) listener.onNotification?.(notification);
      return;
    }
    if (method === DaemonDroidEvent.ASK_USER) {
      const requestId = msg.id !== undefined && msg.id !== null ? String(msg.id) : undefined;
      if (requestId) listener.onAskUser?.(requestId, params);
      return;
    }
    if (method === DaemonDroidEvent.REQUEST_PERMISSION) {
      const requestId = msg.id !== undefined && msg.id !== null ? String(msg.id) : undefined;
      if (requestId) listener.onRequestPermission?.(requestId, params);
      return;
    }
    if (method === DaemonDroidEvent.PICK_OPTIONS) {
      const requestId = msg.id !== undefined && msg.id !== null ? String(msg.id) : undefined;
      if (requestId) listener.onPickOptions?.(requestId, params);
      return;
    }
    if (method === 'session_process_exited' || method === 'session_closed' || method === 'session_unsubscribed' || method === 'daemon.session_closed') {
      listener.onSessionClosed?.(method);
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer || this.sessionListeners.size === 0) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(RECONNECT_MAX_MS, Math.round(this.reconnectDelayMs * 1.8));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.stopped || this.sessionListeners.size === 0) return;
      void this.ensureStarted().then(
        () => {
          if (this.stopped) return;
          for (const listener of [...this.sessionListeners.values()]) {
            try {
              listener.onReconnected?.();
            } catch {
              // isolate per-session handler errors
            }
          }
        },
        () => {
          if (!this.stopped && this.sessionListeners.size > 0) this.scheduleReconnect();
        },
      );
    }, delay);
    this.reconnectTimer.unref();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  private closeClient(): void {
    const client = this.client;
    this.client = undefined;
    this.trustedFolders.clear();
    if (!client) return;
    try {
      client.disconnect();
      client.destroy();
    } catch {
      // ignore disconnect errors
    }
  }

  private canSignalPid(info: PersistedDaemonInfo): boolean {
    return this.verifiedPids.has(info.pid) || this.verifyDaemonPid(info);
  }

  private removeStateFile(): void {
    try {
      rmSync(this.stateFile, { force: true });
    } catch {
      // already gone
    }
  }
}
