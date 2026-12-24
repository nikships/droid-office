import * as THREE from 'three';
import { breathe, patiently, SLICE } from './turns';

type Job = { object: THREE.Object3D; material: THREE.Material; geometry: THREE.BufferGeometry; scene: THREE.Object3D; lit: THREE.Scene; camera: THREE.Camera; screen: boolean; shadows: boolean; key: string };
type Program = { isReady(): boolean; getUniforms(): unknown; getAttributes(): unknown };

/** Runs in a row that get nowhere before a pose is simply drawn. Something in it is made afresh every time. */
const STUCK = 3;
/** The most of a picture that is sent to the card in one go, in texels. */
const BAND = 1 << 19;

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

/**
 * Whatever changes the shader of a material without the material or the object changing, and the scene as it is now to
 * link that shader by. A picture is often painted in a scene that is taken apart again before its shaders have linked.
 */
function lighting(scene: THREE.Scene, shadows: boolean, screen: boolean): { key: string; lit: THREE.Scene } {
  const { fog, environment } = scene;
  const lights: THREE.Object3D[] = [];
  scene.traverseVisible((item) => {
    if ((item as THREE.Light).isLight) lights.push(item);
  });
  return {
    key: `${shadows}${screen}${fog?.name ?? ''}${environment?.uuid ?? ''}${lights.map(({ type, castShadow }) => `${type}${castShadow}`).join('')}`,
    lit: Object.create(scene, {
      fog: { value: fog },
      environment: { value: environment },
      traverseVisible: { value: (visit: (item: THREE.Object3D) => void) => lights.forEach(visit) },
    }) as THREE.Scene,
  };
}

/** Whatever changes how the card is set up for a draw, once its shader is there. */
const setup = ({ geometry, material: { version, side, transparent, blending, depthTest, depthWrite, colorWrite } }: Omit<Job, 'key'>, key: string) =>
  [key, geometry.id, version, side, transparent, blending, depthTest, depthWrite, colorWrite].join();

/**
 * Draws a show before it opens without holding up the office. The first draw of anything links its shader and uploads
 * what it shows, and the page stops for both. Here nothing is drawn until its shader has linked in the background, no
 * run draws for longer than a slice, and one triangle of each thing is enough.
 */
export function rehearsal(renderer: THREE.WebGLRenderer, signal?: AbortSignal) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const met = new WeakSet<Program>();
  const linked = new WeakMap<THREE.Object3D, Map<THREE.Material, string>>();
  const practised = new WeakMap<THREE.Object3D, Map<THREE.Material, string>>();
  /** Thrown away by whoever painted with them, and linked again by `warm`. */
  const held = new Set<THREE.Material>();
  const scratch = new THREE.WebGLRenderTarget(1, 1);
  let queue: Job[] = [];
  let behind: Promise<void> = Promise.resolve();

  /** Runs something that draws. `may` decides each draw, and what it turns down is left out of the picture. `sparing` draws a triangle of the rest. */
  function hooked(run: () => void, may: (job: Omit<Job, 'key'>, key: string) => boolean, sparing = false) {
    const { render, renderBufferDirect } = renderer;
    const { drawElements, drawArrays, drawElementsInstanced, drawArraysInstanced } = gl;
    if (sparing)
      Object.assign(gl, {
        drawElements: (mode, count, type, offset) => drawElements.call(gl, mode, Math.min(3, count), type, offset),
        drawArrays: (mode, first, count) => drawArrays.call(gl, mode, first, Math.min(3, count)),
        drawElementsInstanced: (mode, count, type, offset, many) => drawElementsInstanced.call(gl, mode, Math.min(3, count), type, offset, Math.min(1, many)),
        drawArraysInstanced: (mode, first, count, many) => drawArraysInstanced.call(gl, mode, first, Math.min(3, count), Math.min(1, many)),
      } satisfies Partial<WebGL2RenderingContext>);
    const nest: { scene: THREE.Object3D; lit: THREE.Scene; key: string }[] = [];
    renderer.render = (scene, camera) => {
      nest.push({ scene, ...lighting(scene as THREE.Scene, renderer.shadowMap.enabled, renderer.getRenderTarget() === null) });
      try {
        render.call(renderer, scene, camera);
      } finally {
        nest.pop();
      }
    };
    renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      const { scene: around, lit, key } = nest[nest.length - 1];
      const job = { object, material, geometry, scene: around, lit, camera, screen: renderer.getRenderTarget() === null, shadows: renderer.shadowMap.enabled };
      if (may(job, key)) renderBufferDirect.call(renderer, camera, scene, geometry, material, object, group);
    };
    try {
      run();
    } finally {
      renderer.render = render;
      renderer.renderBufferDirect = renderBufferDirect;
      if (sparing) Object.assign(gl, { drawElements, drawArrays, drawElementsInstanced, drawArraysInstanced });
    }
  }

  function note(list: typeof linked, { object, material }: Omit<Job, 'key'>, key: string) {
    if (!list.has(object)) list.set(object, new Map());
    list.get(object)!.set(material, key);
  }
  function ask(job: Omit<Job, 'key'>, key: string) {
    if (!queue.some((other) => other.object === job.object && other.material === job.material)) queue.push({ ...job, key });
  }

  /** Every picture a material shows that has never been on the card. */
  function pictures(material: THREE.Material): THREE.Texture[] {
    const { uniforms = {} } = renderer.properties.get(material) as { uniforms?: Record<string, THREE.IUniform> };
    const shown = [...Object.values(material), ...Object.values(uniforms).map(({ value }) => value)].flat() as (THREE.Texture | null | undefined)[];
    return shown.filter((item): item is THREE.Texture => !!item?.isTexture && !item.isRenderTargetTexture && item.version > 0 && (renderer.properties.get(item) as { __version?: number }).__version === undefined);
  }
  /** Sends a picture to the card. A big one goes in bands, with the office's frames in between. */
  async function upload(texture: THREE.Texture) {
    const { image, generateMipmaps, source } = texture;
    const { width, height, depth, data } = image as { width: number; height: number; depth: number; data?: Uint8Array<ArrayBuffer> };
    const layered = texture instanceof THREE.DataArrayTexture && !!data;
    const large = typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap && width * height > BAND && Math.max(width, height) <= renderer.capabilities.maxTextureSize;
    if (!layered && !large) {
      renderer.initTexture(texture);
      return breathe(signal);
    }
    const whole = layered ? new THREE.Data3DTexture(data, width, height, depth) : new THREE.Texture(image as ImageBitmap);
    const end = layered ? depth : height;
    const step = Math.max(1, Math.floor(BAND / (layered ? width * height : width)));
    source.dataReady = false;
    renderer.initTexture(texture);
    source.dataReady = true;
    let from = 0;
    try {
      while (from < end) {
        const until = Math.min(end, from + step);
        // Three gives a texture another place on the card when this changes, but only looks when the version does.
        texture.generateMipmaps = generateMipmaps && until === end;
        const start = layered ? new THREE.Vector3(0, 0, from) : new THREE.Vector3(0, from, 0);
        renderer.copyTextureToTexture(whole, texture, new THREE.Box3(start, layered ? new THREE.Vector3(width, height, until) : new THREE.Vector3(width, until, 1)), start);
        from = until;
        await breathe(signal);
      }
    } finally {
      texture.generateMipmaps = generateMipmaps;
      if (from < end) texture.needsUpdate = true;
    }
  }

  /** Links everything that was asked for, a slice at a time, and waits for the driver to finish. */
  async function link() {
    const jobs = queue;
    queue = [];
    let at = 0;
    while (at < jobs.length) {
      const { scene, lit, camera, screen, shadows, key } = jobs[at];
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
          } while (at < jobs.length && jobs[at].scene === scene && jobs[at].key === key && performance.now() < until);
        },
      };
      renderer.setRenderTarget(screen ? null : scratch);
      renderer.shadowMap.enabled = shadows;
      try {
        renderer.compile(batch as unknown as THREE.Scene, camera, lit);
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
    for (const { material } of jobs) for (const texture of pictures(material)) await upload(texture);
    for (const job of jobs) note(linked, job, job.key);
  }

  async function draw(run: () => void) {
    for (let stuck = 0; stuck < STUCK; ) {
      const until = performance.now() + SLICE;
      let drawn = 0;
      let missed = false;
      await patiently(() =>
        hooked(
          run,
          (job, key) => {
            const { object, material } = job;
            const how = setup(job, key);
            const fresh = pictures(material).length > 0;
            if (!fresh && practised.get(object)?.get(material) === how) return false;
            const linkable = !fresh && linked.get(object)?.get(material) === key;
            if (!linkable) ask(job, key);
            if (!linkable || (drawn && performance.now() > until)) return !(missed = true);
            drawn++;
            note(practised, job, how);
            return true;
          },
          true,
        ),
      );
      if (!missed) return;
      stuck = drawn ? 0 : stuck + 1;
      await link();
      await breathe(signal);
    }
    hooked(run, () => true, true);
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
    /** Poses a place once more and paints for real whatever it keeps, which is anything but its own scene. */
    keep: (scene: THREE.Scene, run: () => void) => hooked(run, (job) => job.scene !== scene),
    /**
     * Links the shaders of a picture that is painted while the show is built, by painting it once with nothing drawn.
     * They stay linked until the rehearsal is over, so the real painting finds them.
     */
    async warm(run: () => void) {
      const brushes = new Set<THREE.Material>();
      const spent = ({ target }: { target: THREE.Material }) => void held.add(target);
      hooked(run, (job, key) => {
        if (!brushes.has(job.material)) {
          brushes.add(job.material);
          job.material.addEventListener('dispose', spent);
        }
        ask(job, key);
        return false;
      });
      for (const material of brushes) material.removeEventListener('dispose', spent);
      await link();
    },
    dispose() {
      for (const material of held) material.dispose();
      scratch.dispose();
    },
  };
}
