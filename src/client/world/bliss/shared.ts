import type { Kit } from './act';

/** Something neighbouring places both use: built for whichever opens it first, and let go by whichever closes it last. */
export function shared<T extends { dispose(): void }>(build: (kit: Kit) => Promise<T>): (kit: Kit) => Promise<T> {
  const open = new WeakMap<Kit, { building: Promise<T>; users: number }>();
  return async (kit) => {
    let entry = open.get(kit);
    if (!entry) open.set(kit, (entry = { building: build(kit), users: 0 }));
    const { building } = entry;
    entry.users++;
    const thing = await building;
    return {
      ...thing,
      dispose() {
        if (--entry.users === 0) thing.dispose();
      },
    };
  };
}
