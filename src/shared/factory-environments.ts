export type FactoryEnvironment = {
  id: string;
  name: string;
  isDefault: boolean;
  status: 'building' | 'ready' | 'failed' | string;
  repositories: { url: string }[];
  source?: { unavailable?: boolean };
  latestBuild?: { status: 'queued' | 'building' | 'validating' | 'succeeded' | 'failed' | 'superseded' | string };
  lastSuccessfulBuildAt?: number;
};
export type FactoryEnvironmentsState = { items: FactoryEnvironment[]; fetchedAt: number; error?: string };
export const emptyEnvironments = (): FactoryEnvironmentsState => ({ items: [], fetchedAt: 0 });
const ENV_NAME_MAX = 63;
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined);
const withId = (v: unknown) => {
  const r = obj(v);
  return r && typeof r.id === 'string' && r.id ? r : undefined;
};
export function environmentOf(raw: unknown): FactoryEnvironment | undefined {
  const r = withId(raw);
  if (!r) return undefined;
  const source = withId(r.source);
  const build = withId(r.latestBuild);
  return {
    id: String(r.id),
    name: typeof r.name === 'string' ? r.name : String(r.id),
    isDefault: r.isDefault === true,
    status: typeof r.status === 'string' ? r.status : 'building',
    repositories: (Array.isArray(r.repositories) ? r.repositories : []).flatMap((x) => {
      const url = obj(x)?.url;
      return typeof url === 'string' && url ? [{ url }] : [];
    }),
    ...(source ? { source: source.unavailable === true ? { unavailable: true } : {} } : {}),
    ...(build ? { latestBuild: { status: typeof build.status === 'string' ? build.status : 'queued' } } : {}),
    ...(typeof r.lastSuccessfulBuildAt === 'number' && Number.isFinite(r.lastSuccessfulBuildAt) ? { lastSuccessfulBuildAt: r.lastSuccessfulBuildAt } : {}),
  };
}
type EnvironmentPhase = 'queued' | 'building' | 'ready' | 'updating' | 'update-failed' | 'failed' | 'unavailable';
export const ENV_PHASE_WORD: Record<EnvironmentPhase, string> = { queued: 'Queued', building: 'Building', ready: 'Ready', updating: 'Updating', 'update-failed': 'Update failed', failed: 'Failed', unavailable: 'Unavailable' };
const IN_FLIGHT = new Set(['queued', 'building', 'validating']);
export const buildRunning = (b: FactoryEnvironment['latestBuild']) => !!b && IN_FLIGHT.has(b.status);
export function environmentPhase(e: Pick<FactoryEnvironment, 'status' | 'source' | 'latestBuild' | 'lastSuccessfulBuildAt'>): EnvironmentPhase {
  if (e.source?.unavailable) return 'unavailable';
  const b = e.latestBuild;
  const built = e.lastSuccessfulBuildAt !== undefined;
  if (buildRunning(b)) return built ? 'updating' : b?.status === 'queued' ? 'queued' : 'building';
  return !built ? (e.status === 'building' ? 'building' : 'failed') : b?.status === 'failed' ? 'update-failed' : e.status === 'failed' ? 'failed' : 'ready';
}
export const canStartFrom = (e: Pick<FactoryEnvironment, 'status' | 'source' | 'latestBuild' | 'lastSuccessfulBuildAt'>) => {
  const p = environmentPhase(e);
  return p === 'ready' || p === 'updating' || p === 'update-failed';
};
export function instanceName(envName: string, hex: string): string {
  const base = envName.slice(0, ENV_NAME_MAX - 9).replace(/-+$/, '') || 'env';
  return `${base}-${hex.slice(0, 8)}`;
}
export const repoName = (repo: string | undefined): string | undefined =>
  repo
    ?.replace(/\.git\/*$|\/+$/, '')
    .split('/')
    .filter(Boolean)
    .pop()
    ?.toLowerCase();
export function repoFolder(dirs: readonly string[] | undefined, repo: string | undefined): string | undefined {
  if (!dirs?.length) return undefined;
  const name = repoName(repo);
  const hit = name ? dirs.find((d) => repoName(d) === name) : undefined;
  return hit ?? (dirs.length === 1 ? dirs[0] : undefined);
}
