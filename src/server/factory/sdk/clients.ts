// The host owns connection lifetimes and retry policy. Keep SDK-specific construction,
// authentication metadata and session defaults common to embedded and IPC callers.
import { AutonomyLevel, createWebSocketDaemonClient, DroidIdleActivity, DroidInteractionMode, LOCAL_MACHINE_ID, MachineType, type ReasoningEffort, SDK_VERSION } from '@factory/droid-sdk';
import type { CloudStreamClient, CloudStreamComputer } from '../cloud-stream.js';
import type { LocalDaemonAuth, LocalDaemonSdkClient, LocalInitializeSessionOptions, DaemonHttpMcpServer } from '../../local-daemon.js';
type Identity = NonNullable<CloudStreamComputer['computerIdentity']>;
export const backgroundActivity = DroidIdleActivity.AwaitingBackgroundWork;

export function localClient(auth: LocalDaemonAuth, requestTimeout: number, connectTimeout: number): LocalDaemonSdkClient {
  return createWebSocketDaemonClient({
    machineType: MachineType.Local,
    getCredential: async () => (auth.kind === 'api-key' ? { apiKey: auth.apiKey } : { token: auth.token }),
    ...(auth.kind === 'workos' && auth.activeOrganizationId ? { getActiveOrganizationId: async () => auth.activeOrganizationId ?? null } : {}),
    clientSurface: 'sdk',
    requestTimeout: requestTimeout,
    transportConfig: { maxConnectRetries: 0, initialRetryDelayMs: 0, maxRetryDelayMs: 0, connectionTimeoutMs: Math.min(10_000, connectTimeout) },
  });
}
export async function authenticateLocal(client: LocalDaemonSdkClient, auth: LocalDaemonAuth) {
  await client.authenticate({
    ...(auth.kind === 'api-key' ? { apiKey: auth.apiKey } : { token: auth.token, ...(auth.kind === 'workos' && auth.activeOrganizationId ? { activeOrganizationId: auth.activeOrganizationId } : {}) }),
    caller: 'sdk',
    metadata: { sdk: { language: 'typescript', version: SDK_VERSION } },
  });
}
export function initializeLocal(client: LocalDaemonSdkClient, token: string, options: LocalInitializeSessionOptions, mcpServers?: DaemonHttpMcpServer[]) {
  const disabledToolIds = options.denyTask ? ['Task'] : undefined;
  const append = options.workerSystemPrompt?.trim() ? options.workerSystemPrompt : undefined;
  return client.initializeSession({
    machineId: LOCAL_MACHINE_ID,
    cwd: options.cwd,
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
}
export const cloudClient = (c: CloudStreamComputer, key: string, refresh: () => Promise<Identity | null>): CloudStreamClient =>
  createWebSocketDaemonClient({
    machineType: MachineType.Computer,
    computerId: c.id,
    providerType: c.providerType,
    getCredential: async () => ({ apiKey: key }),
    ...(c.computerIdentity ? { trustedIdentity: { pin: c.computerIdentity, refresh } } : {}),
    clientSurface: 'sdk',
    requestTimeout: 25_000,
    transportConfig: { maxConnectRetries: 0, initialRetryDelayMs: 0, maxRetryDelayMs: 0, connectionTimeoutMs: 15_000 },
  });
export async function authenticateCloud(client: CloudStreamClient, key: string) {
  await client.authenticate({ apiKey: key, caller: 'sdk', metadata: { sdk: { language: 'typescript', version: SDK_VERSION } } });
}
