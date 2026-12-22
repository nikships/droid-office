export type FactoryComputer = {
  id: string;
  name: string;
  providerType: string;
  status: 'provisioning' | 'active' | 'error' | string;
  remoteUser?: string;
  repos?: string[];
  unlisted?: boolean;
};
export type FactoryComputersState = { items: FactoryComputer[]; instances: FactoryComputer[]; fetchedAt: number; error?: string };
export const emptyComputers = (): FactoryComputersState => ({ items: [], instances: [], fetchedAt: 0 });
export const anyComputer = (s: Pick<FactoryComputersState, 'items' | 'instances'>, id: string | undefined): FactoryComputer | undefined => (id ? (s.items.find((c) => c.id === id) ?? s.instances.find((c) => c.id === id)) : undefined);
export function computerOf(raw: unknown): FactoryComputer | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return undefined;
  const repos = Array.isArray(r.clonedRepoDirectories) ? r.clonedRepoDirectories.filter((d): d is string => typeof d === 'string' && !!d).slice(0, 50) : undefined;
  return {
    id: r.id,
    name: typeof r.name === 'string' ? r.name : r.id,
    providerType: typeof r.providerType === 'string' ? r.providerType : '',
    status: typeof r.status === 'string' ? r.status : 'active',
    ...(typeof r.remoteUser === 'string' && r.remoteUser ? { remoteUser: r.remoteUser } : {}),
    ...(repos?.length ? { repos } : {}),
    ...(r.isListed === false ? { unlisted: true } : {}),
  };
}
