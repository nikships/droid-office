import * as THREE from 'three';
import { breathe, SLICE } from './turns';

type Job = { object: THREE.Object3D; material: THREE.Material; scene: THREE.Object3D; camera: THREE.Camera; screen: boolean; shadows: boolean; key: string };
type Program = { isReady(): boolean; getUniforms(): unknown; getAttributes(): unknown };

/** Runs in a row that get nowhere before a pose is simply drawn. Something in it is made afresh every time. */
const STUCK = 3;

/** Resolves once the card has done everything it was asked to. Drawing only queues work. */
export async function drained(gl: WebGL2RenderingContext, signal?: AbortSignal) {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  try {
    while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      signal?.throwIfAborted();
    }
  } finally {
    gl.deleteSync(fence);
  }
}

const castersIn = (scene: THREE.Object3D) => {
  const lights: THREE.Object3D[] = [];
  scene.traverseVisible((item) => void ((item as THREE.Light).isLight && item.castShadow && lights.push(item)));
  return lights;
};

/** Whatever changes the shader of a material without the material or the object changing. */
function lighting(scene: THREE.Object3D, shadows: boolean, screen: boolean): string {
  let key = `${shadows}${screen}${(scene as THREE.Scene).fog?.name ?? ''}${(scene as THREE.Scene).environment?.uuid ?? ''}`;
  scene.traverseVisible((item) => {
    if ((item as THREE.Light).isLight) key += `${item.type}${item.castShadow}`;
  });
  return key;
}

/**
 * Draws a show before it opens without holding up the office. The first draw of anything links its shader and uploads
 * what it shows, and the page stops for both. Here nothing is drawn until its shader has linked in the background, and
 * no run draws for longer than a slice.
 */
export function rehearsal(renderer: THREE.WebGLRenderer, signal?: AbortSignal) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const met = new WeakSet<Program>();
  const linked = new WeakMap<THREE.Object3D, Map<THREE.Material, string>>();
  const held = new Set<THREE.Material>();
  /** The scenes that had shadows when they were last posed. */
  const shaded = new WeakSet<THREE.Object3D>();
  const scratch = new THREE.WebGLRenderTarget(1, 1);
  let queue: Job[] = [];
  let behind: Promise<void> = Promise.resolve();

  /** Runs something that draws. `may` decides each draw, and what it turns down is left out of the picture. */
  function hooked(run: () => void, may: (job: Omit<Job, 'key'>, key: string) => boolean) {
    const { render, renderBufferDirect } = renderer;
    const nest: { scene: THREE.Object3D; key: string }[] = [];
    let blank = false;
    renderer.render = (scene, camera) => {
      nest.push({ scene, key: lighting(scene, renderer.shadowMap.enabled, renderer.getRenderTarget() === null) });
      const casters = renderer.shadowMap.enabled && !shaded.has(scene) ? castersIn(scene) : [];
      try {
        // Shadows are drawn by the count of shadows in the frame before, so the first of them take a shader that none do after.
        if (casters.length) {
          blank = true;
          for (const light of casters) light.castShadow = false;
          render.call(renderer, scene, camera);
          for (const light of casters) light.castShadow = true;
          blank = false;
        }
        render.call(renderer, scene, camera);
      } finally {
        nest.pop();
      }
    };
    renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      if (blank) return;
      const { scene: around, key } = nest[nest.length - 1];
      const job = { object, material, scene: around, camera, screen: renderer.getRenderTarget() === null, shadows: renderer.shadowMap.enabled };
      if (may(job, key)) renderBufferDirect.call(renderer, camera, scene, geometry, material, object, group);
    };
    try {
      run();
    } finally {
      renderer.render = render;
      renderer.renderBufferDirect = renderBufferDirect;
    }
  }

  const ready = ({ object, material }: Pick<Job, 'object' | 'material'>, key: string) => linked.get(object)?.get(material) === key;
  function ask(job: Omit<Job, 'key'>, key: string) {
    if (!queue.some((other) => other.object === job.object && other.material === job.material)) queue.push({ ...job, key });
  }

  /** Links everything that was asked for, a slice at a time, and waits for the driver to finish. */
  async function link() {
    const jobs = queue;
    queue = [];
    let at = 0;
    while (at < jobs.length) {
      const { scene, camera, screen, shadows } = jobs[at];
      const target = renderer.getRenderTarget();
      const shadowed = renderer.shadowMap.enabled;
      const until = performance.now() + SLICE;
      const batch = {
        traverseVisible: () => undefined,
        traverse(visit: (object: THREE.Object3D) => void) {
          do {
            const { object, material } = jobs[at++];
            // A shadow is drawn with another material than the object wears.
            visit(Object.create(object, { material: { value: material } }) as THREE.Object3D);
          } while (at < jobs.length && jobs[at].scene === scene && jobs[at].screen === screen && jobs[at].shadows === shadows && performance.now() < until);
        },
      };
      renderer.setRenderTarget(screen ? null : scratch);
      renderer.shadowMap.enabled = shadows;
      try {
        renderer.compile(batch as unknown as THREE.Scene, camera, scene as THREE.Scene);
      } finally {
        renderer.shadowMap.enabled = shadowed;
        renderer.setRenderTarget(target);
      }
      await breathe(signal);
    }
    const programs = new Set(jobs.flatMap(({ material }) => [...((renderer.properties.get(material) as { programs?: Map<string, Program> }).programs?.values() ?? [])]).filter((program) => !met.has(program)));
    for (const program of programs)
      while (!program.isReady()) {
        await new Promise((resolve) => setTimeout(resolve, 4));
        signal?.throwIfAborted();
      }
    // Asking a program what it needs waits for everything queued before the question, so ask while nothing is.
    if (programs.size) await drained(gl, signal);
    for (const program of programs) {
      program.getUniforms();
      program.getAttributes();
      met.add(program);
      await breathe(signal);
    }
    for (const { object, material, key } of jobs) {
      if (!linked.has(object)) linked.set(object, new Map());
      linked.get(object)!.set(material, key);
    }
  }

  async function draw(run: () => void) {
    const drawn = new Map<THREE.Object3D, Set<THREE.Material>>();
    const scenes = new Set<THREE.Object3D>();
    for (let stuck = 0; stuck < STUCK; ) {
      const until = performance.now() + SLICE;
      const fresh: Job[] = [];
      let missed = false;
      hooked(run, (job, key) => {
        if (drawn.get(job.object)?.has(job.material)) return false;
        scenes.add(job.scene);
        const linkable = ready(job, key);
        if (!linkable) ask(job, key);
        if (!linkable || (fresh.length && performance.now() > until)) return !(missed = true);
        fresh.push({ ...job, key });
        held.delete(job.material);
        return true;
      });
      if (!missed) {
        for (const scene of scenes) shaded[castersIn(scene).length ? 'add' : 'delete'](scene);
        return;
      }
      for (const { object, material } of fresh) {
        if (!drawn.has(object)) drawn.set(object, new Set());
        drawn.get(object)!.add(material);
      }
      stuck = fresh.length ? 0 : stuck + 1;
      await link();
      await breathe(signal);
    }
    run();
  }

  return {
    /** Draws one pose, in as many runs as it takes, and never gets more than a pose ahead of the card: a pile of them would hold up the office's own frames. */
    async pose(run: () => void) {
      await draw(run);
      const last = behind;
      behind = drained(gl, signal);
      behind.catch(() => undefined);
      await last;
    },
    /**
     * Links the shaders of pictures that are painted while the show is built, by painting them once with nothing drawn.
     * They stay linked until the rehearsal is over, so the real painting finds them, and after it if a pose has worn them too.
     */
    async paints(run: () => void) {
      hooked(run, (job, key) => {
        held.add(job.material);
        ask(job, key);
        return false;
      });
      await link();
    },
    dispose() {
      for (const material of held) material.dispose();
      scratch.dispose();
    },
  };
}
