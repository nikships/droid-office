import { shade } from '../../concert/lobby';
import { look, type MakeAct, release, unculled } from '../act';
import { HOME, openHome } from '../pill/home';
import { NAME } from '../pill/keepsake';
import { SHUTS, WALLS } from '../pill/nesting';

/** Their own office, by its own light. Nothing is different in it but the pill on the jukebox, and that stays. */
export const home: MakeAct = async (kit) => {
  const { host } = kit;
  const { set, jukebox, pill, stand, ways } = await openHome(kit);
  const seen = unculled(host, pill);
  const grade = look({ film: 0, bloom: 0, bloomThreshold: 0.55, saturation: 1, vignette: 0, grain: 0 });
  return {
    ...ways.through(HOME, host, () => set.venue),
    id: 'home',
    scene: set.scene,
    look: grade,
    focus: (_, out) => out.copy(stand.pill),
    press: () => true,
    prompt: () => null,
    update({ bar }, { eye }) {
      set.begin();
      set.guard(() => {
        seen();
        // They may have one from the last time.
        const kept = jukebox.getObjectByName(NAME);
        const shut = bar > WALLS[HOME - 1] + SHUTS;
        if (kept && !shut) set.lease.hide(kept);
        if (!kept && shut) {
          set.lease.add(jukebox, pill);
          pill.updateMatrixWorld(true);
        }
        if (host.office) grade.hands.setScalar(shade(host.office.sky.lightAt(eye)));
      });
    },
    drawn: () => set.end(),
    dispose() {
      set.dispose();
      release(pill);
    },
  };
};
