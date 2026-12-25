import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
// Loading a running order loads every act, and with it every word their cues are timed to.
const { billing } = await import('../src/client/world/concert/director.js');
const { release } = await import('../src/client/world/concert/act.js');
const shows = {
  WHITEPILL: { ...(await import('../src/client/world/whitepill/show.js')), ...(await import('../src/client/world/whitepill/score.js')) },
  BLISS: { ...(await import('../src/client/world/bliss/show.js')), ...(await import('../src/client/world/bliss/score.js')) },
};

for (const [name, { RUNNING_ORDER, cueAt, DURATION, timeOfBar }] of Object.entries(shows)) {
  test(`${name}: one place, or two and the seam between them, is billed at every moment of the song`, () => {
    let on = 0;
    let seam = -1;
    const billed = new Set<number>();
    for (let time = 0; time <= DURATION; time += 1 / 60) {
      const now = billing(RUNNING_ORDER, cueAt(time));
      assert.ok(RUNNING_ORDER[now.on], `nothing on at ${time}`);
      assert.ok(now.on >= on, `the running order goes back at ${time}`);
      if (now.next !== null) {
        assert.equal(now.next, now.on + 1);
        assert.ok(now.progress >= 0 && now.progress <= 1, `progress ${now.progress} at ${time}`);
        if (seam === now.next) assert.ok(now.progress >= billing(RUNNING_ORDER, cueAt(time - 1 / 60)).progress);
      }
      seam = now.next ?? -1;
      on = now.on;
      billed.add(on);
    }
    assert.equal(billed.size, RUNNING_ORDER.length);
  });

  test(`${name}: the running order is in time order and has one of each act`, () => {
    assert.equal(new Set(RUNNING_ORDER.map((slot) => slot.id)).size, RUNNING_ORDER.length);
    RUNNING_ORDER.forEach((slot, i) => {
      if (i) assert.ok(slot.from > RUNNING_ORDER[i - 1].from);
      assert.ok(timeOfBar(slot.from) < DURATION);
    });
    // Whatever has no title is part of the place before it, so the first has to have one.
    assert.ok(RUNNING_ORDER[0].title);
    const titles = RUNNING_ORDER.map(({ title }) => title).filter(Boolean);
    assert.equal(new Set(titles).size, titles.length);
  });
}

test('a broken WHITEPILL prop download can be retried and the next places share the result', async (t) => {
  const { loadProps } = await import('../src/client/world/whitepill/office/wardrobe.js');
  const props = readFileSync(new URL('../src/client/world/whitepill/office/props.glb', import.meta.url));
  let requests = 0;
  t.mock.method(THREE.DefaultLoadingManager, 'resolveURL', () => `data:application/octet-stream;base64,${++requests === 1 ? 'AA==' : props.toString('base64')}`);
  await assert.rejects(loadProps());
  const [wake, clock] = await Promise.all([loadProps(), loadProps()]);
  assert.ok(wake.Sock.getAttribute('position').count > 0);
  assert.equal(clock, wake);
  assert.equal(await loadProps(), wake);
  assert.equal(requests, 2);
});

test('an act that is let go frees the shadow maps of its lamps', () => {
  const lamp = new THREE.SpotLight();
  lamp.castShadow = true;
  lamp.shadow.map = new THREE.WebGLRenderTarget(4, 4);
  let freed = 0;
  lamp.shadow.map.addEventListener('dispose', () => freed++);
  release(new THREE.Scene().add(new THREE.Group().add(lamp)));
  assert.equal(freed, 1);
});
