import * as THREE from 'three';
import { breathe, patiently, SLICE } from './turns';

/** The lights of a scene at one moment, and a scene to link a shader by that has them. `key` tells it from any other that takes another shader. */
type Mix = { key: string; lit: THREE.Scene };
type Job = { object: THREE.Object3D; material: THREE.Material; look: Look; version: number; geometry: THREE.BufferGeometry; scene: THREE.Object3D; mix: Mix; camera: THREE.Camera; screen: boolean; shadows: boolean };
/**
 * What is different about a material from one draw to the next. Places share the performers and hang other reflections on
 * them, and all shadows share one material that puts on whatever the object wears.
 */
type Look = Partial<Pick<THREE.MeshDepthMaterial & THREE.MeshStandardMaterial, 'side' | 'envMap' | 'map' | 'alphaMap' | 'alphaTest' | 'displacementMap'>>;
type Seen = WeakMap<THREE.Object3D, Map<THREE.Material, Set<string>>>;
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

const EMPTY = new THREE.Scene();
/** Has three count a scene as one with shadows, and adds nothing to its lights. */
const CASTER = Object.assign(new THREE.AmbientLight(0, 0), { castShadow: true });

const lightsIn = (scene: THREE.Object3D): THREE.Light[] => {
  const lights: THREE.Light[] = [];
  // The same light may cast a shadow later on, or none, before the shader is linked.
  scene.traverseVisible((item) => void ((item as THREE.Light).isLight && lights.push(Object.create(item, { castShadow: { value: item.castShadow } }) as THREE.Light)));
  return lights;
};
const names = (lights: readonly THREE.Light[]) => lights.map((light) => `${light.type}${light.castShadow}${!!(light as THREE.SpotLight).map}`).join();
const lit = (scene: THREE.Scene, lights: readonly THREE.Light[]) =>
  Object.create(scene, { fog: { value: scene.fog }, environment: { value: scene.environment }, traverseVisible: { value: (visit: (item: THREE.Object3D) => void) => lights.forEach(visit) } }) as THREE.Scene;

/**
 * Whatever changes the shader of a material without the material or the object changing. A picture is often painted in a
 * scene that is taken apart again before its shaders have linked, so this keeps the lights as they are now.
 */
function mixOf(scene: THREE.Scene, lights: readonly THREE.Light[], shadows: boolean, screen: boolean): Mix {
  const { fog, environment } = scene;
  return { key: `${shadows}${screen}${fog ? ((fog as THREE.FogExp2).isFogExp2 ? 'thick' : 'fog') : ''}${environment?.uuid ?? ''}${names(lights)}`, lit: lit(scene, lights) };
}
/** The same for its shadows. Three draws those before it has counted the lights of a frame, so by the count of the frame before, and without the fog. */
const shadeOf = (lights: readonly THREE.Light[]): Mix => ({ key: `shade${names(lights)}`, lit: lit(EMPTY, [CASTER, ...lights]) });

/** Metal needs separate pipelines for the same shader in a mirror and on a multisampled plate. */
const setup = (job: Job, target: THREE.WebGLRenderTarget | null) => {
  const { transparent, blending, depthTest, depthWrite, colorWrite } = job.material;
  return [shader(job), job.geometry.id, transparent, blending, depthTest, depthWrite, colorWrite, target?.samples, target?.texture.type, target?.depthBuffer].join();
};
/** Everything that decides which shader a draw takes, for one object in one material. */
const shader = ({ object, mix, version, look: { side, envMap, map, alphaMap, alphaTest, displacementMap } }: Job) =>
  [mix.key, version, !!(object as THREE.InstancedMesh).instanceColor, side, envMap?.mapping, map?.channel, alphaMap?.channel, !!alphaTest, !!displacementMap].join();
const lookOf = (material: THREE.Material, shade: boolean): Look => {
  const { side, envMap, map, alphaMap, alphaTest, displacementMap } = material as THREE.MeshDepthMaterial & THREE.MeshStandardMaterial;
  return shade ? { side, map, alphaMap, alphaTest, displacementMap } : envMap === undefined ? { side } : { side, envMap };
};
/** Three raises the version of anything see-through with two sides every time it draws it, and nothing about it is new. */
const versionOf = ({ version, transparent, forceSinglePass }: THREE.Material) => (transparent && !forceSinglePass ? 0 : version);

function has(list: Seen, { object, material }: Job, what: string) {
  return list.get(object)?.get(material)?.has(what) ?? false;
}
function note(list: Seen, { object, material }: Job, what: string) {
  const worn = list.get(object) ?? new Map<THREE.Material, Set<string>>();
  list.set(object, worn.set(material, (worn.get(material) ?? new Set()).add(what)));
}

/**
 * Has everything in a scene drawn but what is `spared`, without changing its light, and returns what puts it back. The
 * owner can look anywhere, so all of it counts as in view, and if `bare`, what is hidden is shown.
 */
function lay(scene: THREE.Object3D, spared: WeakSet<THREE.Object3D>, bare: boolean): () => void {
  const lights = new Set<THREE.Object3D>();
  if (bare) scene.traverseVisible((item) => void ((item as THREE.Light).isLight && lights.add(item)));
  const turned: THREE.Object3D[] = [];
  const culled: THREE.Object3D[] = [];
  scene.traverse((item) => {
    if (spared.has(item)) return;
    if (item.frustumCulled) culled.push(item);
    item.frustumCulled = false;
    if (!bare || item.visible === ((item as THREE.Light).isLight ? lights.has(item) : true)) return;
    item.visible = !item.visible;
    turned.push(item);
  });
  return () => {
    for (const item of culled) item.frustumCulled = true;
    for (const item of turned) item.visible = !item.visible;
  };
}

/**
 * Draws a show before it opens without holding up the office. The first draw of anything links its shader and uploads
 * what it shows, and the page stops for both. Here nothing is drawn until its shader has linked in the background, no
 * run draws for longer than a slice, and one triangle of each thing is enough.
 */
/** `around` is a scene that is there already, with things in it that no place is going to show. */
export function rehearsal(renderer: THREE.WebGLRenderer, around?: THREE.Scene, signal?: AbortSignal) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const met = new WeakSet<Program>();
  const used = new WeakSet<Program>();
  const linked: Seen = new WeakMap();
  const practised: Seen = new WeakMap();
  /** The lights a scene was last drawn with, by how many scenes deep that was: three keeps a count for each. */
  const before = new WeakMap<THREE.Object3D, THREE.Light[][]>();
  /** Every way each scene has been lit, and everything in it that casts a shadow. */
  const cast = new Map<THREE.Object3D, { shades: Map<string, Mix>; jobs: Map<string, Job> }>();
  /** Thrown away by whoever painted with them, and linked again by `warm`. */
  const held = new Set<THREE.Material>();
  /** What has been shown in each light, even if it was hidden: things wait out of sight for the owner to do something. */
  let shown = new WeakMap<THREE.Object3D, Set<string>>();
  const spared = new WeakSet<THREE.Object3D>();
  /** Pictures three will not send yet: nothing has been painted on them. */
  const empty = new WeakSet<THREE.Texture>();
  const scratch = new THREE.WebGLRenderTarget(1, 1);
  let queue: Job[] = [];
  let behind: Promise<void> = Promise.resolve();

  const known = (scene: THREE.Object3D) => {
    if (!cast.has(scene)) cast.set(scene, { shades: new Map(), jobs: new Map() });
    return cast.get(scene)!;
  };

  // Whatever poses the office first comes after a frame of its own.
  if (around) {
    around.traverse((item) => void spared.add(item));
    const shade = shadeOf(lightsIn(around));
    known(around).shades.set(shade.key, shade);
  }

  /** What is hidden in a scene and has not been drawn in this light yet. */
  function waiting(scene: THREE.Object3D, key: string): THREE.Object3D[] {
    const found: THREE.Object3D[] = [];
    const visit = (item: THREE.Object3D, hidden: boolean) => {
      const away = hidden || !item.visible;
      if (away && 'material' in item && !spared.has(item) && !shown.get(item)?.has(key)) found.push(item);
      for (const child of item.children) visit(child, away);
    };
    visit(scene, false);
    return found;
  }

  /**
   * Runs something that draws, and says how it was lit. `may` decides each draw, and what it turns down is left out of the
   * picture. `sparing` draws a triangle of the rest, and `bared` collects what was hidden and is drawn all the same.
   */
  function hooked(run: () => void, may: (job: Job) => boolean, sparing = false, bared?: Map<THREE.Object3D, Set<string>>, first?: () => void): string {
    const { render, renderBufferDirect } = renderer;
    const nest: { scene: THREE.Object3D; mix: Mix; shade: Mix }[] = [];
    const mixes = new Set<string>();
    renderer.render = (scene, camera) => {
      const lights = lightsIn(scene);
      const mix = mixOf(scene as THREE.Scene, lights, renderer.shadowMap.enabled, renderer.getRenderTarget() === null);
      mixes.add(mix.key);
      const counts = before.get(scene) ?? [];
      const { shades } = known(scene);
      const [shade, next] = [shadeOf(counts[nest.length] ?? []), shadeOf(lights)];
      for (const each of [shade, next]) if (!shades.has(each.key)) shades.set(each.key, each);
      counts[nest.length] = lights;
      before.set(scene, counts);
      // A mirror hides itself before drawing this same scene into its own texture. The outer pass already laid it out.
      const expose = bared && !nest.some((pass) => pass.scene === scene);
      nest.push({ scene, mix, shade });
      const hidden = expose ? waiting(scene, mix.key) : [];
      const back = expose && lay(scene, spared, hidden.length > 0);
      try {
        render.call(renderer, scene, camera);
        for (const item of hidden) bared!.set(item, (bared!.get(item) ?? new Set()).add(mix.key));
      } finally {
        nest.pop();
        if (back) back();
      }
    };
    renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      const inside = nest[nest.length - 1];
      const job = {
        object,
        material,
        look: lookOf(material, !scene),
        version: versionOf(material),
        geometry,
        scene: inside.scene,
        mix: scene ? inside.mix : inside.shade,
        camera,
        screen: renderer.getRenderTarget() === null,
        shadows: renderer.shadowMap.enabled,
      };
      if (!scene) known(inside.scene).jobs.set(`${object.id} ${material.id} ${shader({ ...job, mix: inside.mix })}`, job);
      if (!may(job)) return;
      if (sparing) {
        // Three links an empty batch but skips its draw. Give even the crowd's empty tiers one real triangle.
        const { start, count } = geometry.drawRange;
        const mesh = object instanceof THREE.InstancedMesh && object.instanceMatrix.count ? object : null;
        const batch = geometry instanceof THREE.InstancedBufferGeometry ? geometry : null;
        const copies = mesh?.count;
        const instances = batch?.instanceCount;
        geometry.setDrawRange(group?.start ?? 0, 3);
        if (mesh) mesh.count = 1;
        if (batch) batch.instanceCount = 1;
        try {
          renderBufferDirect.call(renderer, camera, scene, geometry, material, object, group);
        } finally {
          geometry.setDrawRange(start, count);
          if (mesh) mesh.count = copies!;
          if (batch) batch.instanceCount = instances!;
        }
      } else renderBufferDirect.call(renderer, camera, scene, geometry, material, object, group);
      if (first) {
        const { currentProgram } = renderer.properties.get(material) as { currentProgram?: Program };
        if (currentProgram && !used.has(currentProgram)) {
          used.add(currentProgram);
          first();
        }
      }
    };
    try {
      run();
    } finally {
      renderer.render = render;
      renderer.renderBufferDirect = renderBufferDirect;
    }
    return [...mixes].join();
  }

  function ask(job: Job) {
    if (!queue.some((other) => other.object === job.object && other.material === job.material && shader(other) === shader(job))) queue.push(job);
  }

  const isNew = (item: THREE.Texture) => !item.isRenderTargetTexture && item.version > 0 && (renderer.properties.get(item) as { __version?: number }).__version === undefined;
  /** Every picture a material shows that has never been on the card. */
  function pictures({ material, look }: Job): THREE.Texture[] {
    const { uniforms = {} } = renderer.properties.get(material) as { uniforms?: Record<string, THREE.IUniform> };
    // Three shares one shadow material. Both it and its uniforms can still name maps disposed by the previous show.
    const shadow = 'map' in look;
    const extra = shadow
      ? Object.keys(uniforms)
          .filter((key) => !(key in look))
          .map((key) => uniforms[key])
      : Object.values(uniforms);
    const shown = [...Object.values(shadow ? look : material), ...extra.map(({ value }) => value)].flat() as (THREE.Texture | null | undefined)[];
    return shown.filter((item): item is THREE.Texture => !!item?.isTexture && !empty.has(item) && isNew(item));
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
      const { mix, camera, screen, shadows } = jobs[at];
      const target = renderer.getRenderTarget();
      const shadowed = renderer.shadowMap.enabled;
      const until = performance.now() + SLICE;
      const batch = {
        traverseVisible: () => undefined,
        traverse(visit: (object: THREE.Object3D) => void) {
          do {
            const { object, material, look } = jobs[at++];
            // A shadow is drawn with another material than the object wears.
            const now = lookOf(material, mix.key.startsWith('shade'));
            Object.assign(material, look);
            try {
              visit(Object.create(object, { material: { value: material } }) as THREE.Object3D);
            } finally {
              Object.assign(material, now);
            }
          } while (at < jobs.length && jobs[at].mix.lit === mix.lit && jobs[at].screen === screen && jobs[at].shadows === shadows && performance.now() < until);
        },
      };
      renderer.setRenderTarget(screen ? null : scratch);
      renderer.shadowMap.enabled = shadows;
      try {
        renderer.compile(batch as unknown as THREE.Scene, camera, mix.lit);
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
    for (const job of jobs)
      for (const texture of pictures(job)) {
        await upload(texture);
        if (isNew(texture)) empty.add(texture);
      }
    for (const job of jobs) note(linked, job, shader(job));
  }

  async function draw(run: () => void): Promise<{ mix: string; drew: boolean }> {
    let drew = false;
    const bared = new Map<THREE.Object3D, Set<string>>();
    for (let stuck = 0; stuck < STUCK; ) {
      // Some places take a slice only to be posed, so the time for drawing starts with the first draw.
      let until = Infinity;
      let drawn = 0;
      let freshPrograms = 0;
      let missed = false;
      let mix = '';
      await patiently(() => {
        mix = hooked(
          run,
          (job) => {
            const { scene, material } = job;
            const how = setup(job, renderer.getRenderTarget());
            const fresh = pictures(job).length > 0;
            if (!fresh && has(practised, job, how)) return false;
            const linkable = !fresh && has(linked, job, shader(job));
            if (!linkable) {
              ask(job);
              // The next run comes after this one, and its shadows go by the lights of this one.
              if (job.mix.key.startsWith('shade')) ask({ ...job, mix: shadeOf(before.get(scene)![0] ?? []) });
            }
            if (!linkable || freshPrograms >= 2 || performance.now() > until) return !(missed = true);
            if (!drawn++) until = performance.now() + SLICE / 2;
            note(practised, job, how);
            // Whatever a place wears is not the picture's any more, to throw away.
            held.delete(material);
            return true;
          },
          true,
          bared,
          () => freshPrograms++,
        );
      });
      drew ||= drawn > 0;
      if (!missed) {
        for (const [item, keys] of bared) shown.set(item, new Set([...(shown.get(item) ?? []), ...keys]));
        return { mix, drew };
      }
      stuck = drawn ? 0 : stuck + 1;
      // Metal builds its pipeline on the first draw, even after the shader links. A queue of first draws blocks presentation.
      if (freshPrograms) await drained(gl, signal);
      await breathe(signal);
      await link();
      await breathe(signal);
    }
    return { mix: hooked(run, () => true, true), drew: true };
  }

  return {
    /**
     * Draws one pose, in as many runs as it takes, and says how it was lit. It never gets more than a pose ahead of the
     * card: a pile of them would hold up the office's own frames.
     */
    async pose(run: () => void): Promise<string> {
      const { mix, drew } = await draw(run);
      if (!drew) return mix;
      const last = behind;
      behind = drained(gl, signal);
      behind.catch(() => undefined);
      await last;
      return mix;
    },
    /** Has everything that is hidden shown once more. */
    again() {
      shown = new WeakMap();
    },
    /** Links every shadow for whatever the light was the frame before it. The owner can jump into the middle of the song. */
    async shadows() {
      for (const { shades, jobs } of cast.values()) {
        for (const mix of shades.values()) for (const job of jobs.values()) if (!has(linked, job, shader({ ...job, mix }))) queue.push({ ...job, mix });
        jobs.clear();
      }
      await link();
    },
    /** Poses a place once more and paints for real whatever it keeps, which is anything but its own scene. */
    keep: (scene: THREE.Scene, run: () => void) => void hooked(run, (job) => job.scene !== scene),
    /**
     * Links the shaders of a picture that is painted while the show is built, by painting it once with nothing drawn.
     * They stay linked until the rehearsal is over, so the real painting finds them.
     */
    async warm(run: () => void) {
      const brushes = new Set<THREE.Material>();
      const spent = ({ target }: { target: THREE.Material }) => void held.add(target);
      try {
        hooked(run, (job) => {
          if (!brushes.has(job.material)) {
            brushes.add(job.material);
            job.material.addEventListener('dispose', spent);
          }
          ask(job);
          return false;
        });
      } finally {
        for (const material of brushes) material.removeEventListener('dispose', spent);
      }
      await link();
    },
    dispose() {
      for (const material of held) material.dispose();
      scratch.dispose();
    },
  };
}
