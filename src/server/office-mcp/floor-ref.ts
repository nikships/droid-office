import path from 'node:path';
type FloorRef = { id: string; dir?: string } & ({ name: string } | { def: { name: string } });
const nameOf = (f: FloorRef) => ('def' in f ? f.def.name : f.name);
export function floorNamed<F extends FloorRef>(floors: readonly F[], ref: string): F | string {
  const want = ref.trim();
  const lower = want.toLowerCase();
  const exact = floors.find((f) => f.id.toLowerCase() === lower) ?? (path.isAbsolute(want) ? floors.find((f) => f.dir && path.resolve(f.dir) === path.resolve(want)) : undefined);
  if (exact) return exact;
  const listed = (some: readonly F[]) => some.map((f) => `${floors.indexOf(f) + 1} ${nameOf(f)} (${f.id})`).join(', ');
  const numbered = /^\d+$/.test(want) ? floors[Number(want) - 1] : undefined;
  const named = floors.filter((f) => nameOf(f).toLowerCase() === lower);
  if (numbered) return named.some((f) => f !== numbered) ? `${want} is both an elevator number and a different floor's name. Use the floor id.` : numbered;
  if (named.length > 1) return `Several floors are called ${want}. Use a floor id or elevator number: ${listed(named)}.`;
  return named[0] ?? `No open floor ${want}. Floors: ${listed(floors) || 'none open'}.`;
}
