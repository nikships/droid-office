export type DeskDef = { id: string; x: number; z: number; label: string; beanbag?: boolean };
const DESK_WIDTH = 2.2;
function buildDesks(): DeskDef[] {
  const desks: DeskDef[] = [];
  const clusterX = [-10.5, -1.5];
  const pods = [
    { back: -4.55, front: -3.45 },
    { back: 3.45, front: 4.55 },
  ];
  let n = 1;
  for (const pod of pods)
    for (const cx of clusterX)
      for (const z of [pod.back, pod.front])
        for (const dx of [-DESK_WIDTH / 2, DESK_WIDTH / 2]) {
          void (desks.push({ id: `desk-${n}`, x: cx + dx, z, label: `Desk ${n}` }), n++);
        }
  return desks;
}
export const DESKS: DeskDef[] = buildDesks();
export const SEATS: DeskDef[] = [
  ...DESKS,
  ...(
    [
      [15, -9.8],
      [5.4, -9.8],
      [-16.1, -9],
      [-16.1, -3],
      [-8.8, 10.2],
      [0.8, 10.2],
      [12.2, -5.6],
      [12.2, 5.6],
      [-16.1, 3],
      [-13.2, -9.8],
      [-12.6, 9.2],
      [-5.4, -9.8],
    ] as const
  ).map(([x, z], i) => ({ id: `beanbag-${i + 1}`, x, z, label: `Bean bag ${i + 1}`, beanbag: true })),
];
export const DESK_BY_ID = new Map(SEATS.map((d) => [d.id, d]));
export const nextFreeSeat = (taken: (id: string) => boolean): DeskDef | undefined => SEATS.find((d) => !taken(d.id));
export function nearestFreeSeat(x: number, z: number, taken: (id: string) => boolean): DeskDef | undefined {
  let best: DeskDef | undefined;
  let bestD = Infinity;
  for (const d of DESKS) {
    if (taken(d.id)) continue;
    const dist = Math.hypot(d.x - x, d.z - z);
    if (dist < bestD) void ((bestD = dist), (best = d));
  }
  return best ?? nextFreeSeat(taken);
}
