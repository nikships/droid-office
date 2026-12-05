import * as THREE from 'three';
import { FLOOR, SLAB, STREET_Y, WALL_T } from '../../../shared/layout';
import { AXIS_PROBE_GLSL, axisProbeUniforms } from '../probe-axis';
import { CONTACT_LIGHT, SURFACE_LIGHT, SURFACE_VERTEX, surfaceFinish, surfaceUniforms, WALL_CONTACT } from '../surface';

export const MAX_LAMPS = 24;
export const MAX_INDOOR_LAMPS = 4;
/** The laptop screens that light the room at once: the nearest ones to you. */
export const MAX_SCREENS = 16;
/** How far a laptop screen's light reaches (m), and how strongly it shines in the units of three.js lights. */
export const SCREEN_REACH = 3.4;
export const SCREEN_POWER = 2.6;
/**
 * The furthest off the haze ever is, however high up you are: past that nothing's built (the grass
 * and the road round the office end there, the city round the roof just past it), so it hides that.
 */
export const HAZE_MAX = 300;
/**
 * The haze thins out with height over the street: past HAZE_CLEAR meters up, every HAZE_ABOVE
 * meters more you see as far again as down on the street (from the roof of six floors, 3.4 times).
 */
const HAZE_CLEAR = 6;
const HAZE_ABOVE = 17.5;
/** The building, walls included: the office upstairs and the garage under it. */
export const BUILDING_BOUNDS = { minX: FLOOR.minX - WALL_T, maxX: FLOOR.maxX + WALL_T, minZ: FLOOR.minZ - WALL_T, maxZ: FLOOR.maxZ + WALL_T } as const;

/** Flat uniform arrays avoid copying each light's vectors and colors at every material switch. */
export class Slots {
  readonly data: Float32Array;
  constructor(
    count: number,
    private readonly size: number,
  ) {
    this.data = new Float32Array(count * size);
  }
  set(i: number, x: number, y: number, z: number, w = 0): void {
    const o = i * this.size;
    this.data[o] = x;
    this.data[o + 1] = y;
    this.data[o + 2] = z;
    if (this.size === 4) this.data[o + 3] = w;
  }
  setColor(i: number, c: THREE.Color, scale: number): void {
    this.set(i, c.r * scale, c.g * scale, c.b * scale);
  }
}

export const lampSlots = new Slots(MAX_LAMPS, 4);
export const lampColorSlots = new Slots(MAX_LAMPS, 3);
export const indoorLampSlots = new Slots(MAX_INDOOR_LAMPS, 4);
export const indoorLampColorSlots = new Slots(MAX_INDOOR_LAMPS, 3);
export const screenSlots = new Slots(MAX_SCREENS, 4);
export const screenDirSlots = new Slots(MAX_SCREENS, 3);
export const screenColorSlots = new Slots(MAX_SCREENS, 3);

export const skyUniforms = {
  /** Off while drawing your hands in first person, which live in a scene of their own. */
  skyOn: { value: 1 },
  /** Off up on the roof, where the office and the garage (which are under your feet there) aren't lit. */
  skyInside: { value: 1 },
  /** Lamplight filling the office, and the garage: color × strength, in the units of three.js lights. */
  skyOffice: { value: new THREE.Color(0, 0, 0) },
  skyGarage: { value: new THREE.Color(0, 0, 0) },
  skyLampCount: { value: 0 },
  /** Each lamp's position and reach, and its color × strength. */
  skyLamps: { value: lampSlots.data },
  skyLampColors: { value: lampColorSlots.data },
  /** Around all the lamps' pools, so everywhere else skips them. */
  skyLampMin: { value: new THREE.Vector3() },
  skyLampMax: { value: new THREE.Vector3() },
  /** Indoor pools have their own small box, so the rest of the room skips their loop. */
  skyIndoorLampMin: { value: new THREE.Vector3() },
  skyIndoorLampMax: { value: new THREE.Vector3() },
  skyIndoorLampCount: { value: 0 },
  skyIndoorLamps: { value: indoorLampSlots.data },
  skyIndoorLampColors: { value: indoorLampColorSlots.data },
  /** Each laptop screen's position and reach, which way it faces, and its color × strength. */
  skyScreenCount: { value: 0 },
  skyScreens: { value: screenSlots.data },
  skyScreenDirs: { value: screenDirSlots.data },
  skyScreenColors: { value: screenColorSlots.data },
  /** Around all the screens' pools, so everywhere else skips them. */
  skyScreenMin: { value: new THREE.Vector3() },
  skyScreenMax: { value: new THREE.Vector3() },
  /** How wet the ground is, and how much snow lies on it: 0–1. */
  skyWet: { value: 0 },
  skySnow: { value: 0 },
  /** Whether the weather's haze stays out of the office and the garage: off on the roof, which is all outdoors. */
  skyClearRooms: { value: 1 },
  /** How much further down the garage is than from the bottom floor: a storey for each floor below yours. */
  skyDrop: { value: 0 },
  /** Where the street is, which the haze thins out with height over. */
  skyStreet: { value: STREET_Y },
  // The Remastered renderer's dials (see world/remaster.ts). At these values a material draws as it always has.
  /** Unlit screens, signs and LEDs (MeshBasicMaterial with toneMapped off): past 1 they go brighter than white. */
  rmGlow: { value: 1 },
  /** How much the unlit surfaces count while the GI probes are baked; 1 the rest of the time. */
  rmBakeGlow: { value: 1 },
  /** Lit materials' emissive light: the city's windows, bulbs, trim. */
  rmEmissive: { value: 1 },
  /** The laptop screens' pools of light, the office's neon fill, and the lamps and garage light outside. */
  rmScreens: { value: 1 },
  rmFill: { value: 1 },
  rmLamps: { value: 1 },
  /** The light-probe grid's bounce light: 0 when there is no grid. */
  rmGI: { value: 0 },
  /** Draw lit surfaces with only the probe grid's light, to see what GI adds. */
  rmGIOnly: { value: 0 },
};

/** The uniforms the Remastered renderer turns. */
export const remasterUniforms = {
  glow: skyUniforms.rmGlow,
  bakeGlow: skyUniforms.rmBakeGlow,
  emissive: skyUniforms.rmEmissive,
  screens: skyUniforms.rmScreens,
  fill: skyUniforms.rmFill,
  lamps: skyUniforms.rmLamps,
  gi: skyUniforms.rmGI,
  giOnly: skyUniforms.rmGIOnly,
};

// The probe grid's light (three.js's LightProbeGridWebGL) is scaled by rmGI and fades out within a meter of the box
// through the outermost probes (half a cell inside the grid's bounds), rather than every surface outside it taking the
// light of the probe nearest it or stopping at the bounds. The office has one grid, so it lights every fragment, and
// its light is also kept in rmProbeIrr for the GI-only view.
const PROBE_PICK = 'if ( isInsideLightProbeGrid( probeWorldPos, probeWorldNormal, probesMin[ i ], probesMax[ i ], probesResolution[ i ] ) ) probeGrid = UNROLLED_LOOP_INDEX;';
const PROBE_LINE = 'if ( probeGrid == UNROLLED_LOOP_INDEX ) irradiance += getLightProbeGridIrradiance( probesSH[ i ], probesMin[ i ], probesMax[ i ], probesResolution[ i ], probeWorldPos, probeWorldNormal );';
if (THREE.ShaderChunk.lights_fragment_begin.includes(PROBE_PICK) && THREE.ShaderChunk.lights_fragment_begin.includes(PROBE_LINE)) {
  THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(PROBE_PICK, 'probeGrid = UNROLLED_LOOP_INDEX;').replace(
    PROBE_LINE,
    /* glsl */ `if ( probeGrid == UNROLLED_LOOP_INDEX ) {
				vec3 rmProbeHalf = 0.5 * ( probesMax[ i ] - probesMin[ i ] ) / probesResolution[ i ];
				vec3 rmProbeOut = max( max( probesMin[ i ] + rmProbeHalf - probeWorldPos, probeWorldPos - probesMax[ i ] + rmProbeHalf ), 0.0 );
				float rmProbeWeight = rmGI * ( 1.0 - smoothstep( 0.0, 1.0, length( rmProbeOut ) ) );
				// Outside the fade the contribution is exactly zero: skip all seven 3D atlas samples.
				if ( rmProbeWeight > 0.0 ) rmProbeIrr = rmProbeWeight * getLightProbeGridIrradiance( probesSH[ i ], probesMin[ i ], probesMax[ i ], probesResolution[ i ], probeWorldPos, probeWorldNormal );
				irradiance += rmProbeIrr;
			}`,
  );
} else console.warn('sky: three.js light-probe chunk changed; probe GI is unscaled');

const v3 = (x: number, y: number, z: number) => `vec3(${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)})`;
const B = BUILDING_BOUNDS;

const PARS = /* glsl */ `
varying vec3 vSkyWorld;
uniform float skyOn;
uniform float skyInside;
uniform vec3 skyOffice;
uniform vec3 skyGarage;
uniform int skyLampCount;
uniform vec4 skyLamps[${MAX_LAMPS}];
uniform vec3 skyLampColors[${MAX_LAMPS}];
uniform vec3 skyLampMin;
uniform vec3 skyLampMax;
uniform vec3 skyIndoorLampMin;
uniform vec3 skyIndoorLampMax;
uniform int skyIndoorLampCount;
uniform vec4 skyIndoorLamps[${MAX_INDOOR_LAMPS}];
uniform vec3 skyIndoorLampColors[${MAX_INDOOR_LAMPS}];
uniform int skyScreenCount;
uniform vec4 skyScreens[${MAX_SCREENS}];
uniform vec3 skyScreenDirs[${MAX_SCREENS}];
uniform vec3 skyScreenColors[${MAX_SCREENS}];
uniform vec3 skyScreenMin;
uniform vec3 skyScreenMax;
uniform float skyWet;
uniform float skySnow;
uniform float skyClearRooms, skyDrop, skyStreet;
uniform float rmEmissive, rmScreens, rmFill, rmLamps, rmGI, rmGIOnly;
vec3 rmProbeIrr = vec3( 0.0 );

// Inside the office's walls (and up through its open top).
float skyInOffice( vec3 p ) {
  vec3 d = max( ${v3(FLOOR.minX - 0.02, -0.06, FLOOR.minZ - 0.02)} - p, p - ${v3(FLOOR.maxX + 0.02, 40, FLOOR.maxZ + 0.02)} );
  return 1.0 - smoothstep( 0.0, 0.12, length( max( d, 0.0 ) ) );
}

// Under the bottom floor: walled at the back and on the west side, open to the street on the south and east.
float skyInGarage( vec3 p ) {
  if ( p.x < ${(B.minX + 0.05).toFixed(3)} || p.z < ${(B.minZ + 0.05).toFixed(3)} || p.y + skyDrop < ${(STREET_Y - 0.5).toFixed(3)} || p.y + skyDrop > ${(-SLAB + 0.02).toFixed(3)} ) return 0.0;
  return 1.0 - smoothstep( 0.0, 3.0, length( max( p.xz - vec2( ${B.maxX.toFixed(3)}, ${B.maxZ.toFixed(3)} ), 0.0 ) ) );
}

vec3 skyLampsAt( vec3 p, vec3 n ) {
  vec3 sum = vec3( 0.0 );
  if ( any( lessThan( p, skyLampMin ) ) || any( greaterThan( p, skyLampMax ) ) ) return sum;
  for ( int i = 0; i < ${MAX_LAMPS}; i ++ ) {
    if ( i >= skyLampCount ) break;
    vec3 d = skyLamps[ i ].xyz - p;
    float r = length( d );
    float k = 1.0 - clamp( r / skyLamps[ i ].w, 0.0, 1.0 );
    sum += skyLampColors[ i ] * k * k * ( 0.3 + 0.7 * max( dot( n, d / max( r, 0.001 ) ), 0.0 ) );
  }
  return sum;
}

// A separate short loop avoids a per-light room branch in the street lamps' much longer loop.
vec3 skyIndoorLampsAt( vec3 p, vec3 n ) {
  vec3 sum = vec3( 0.0 );
  if ( any( lessThan( p, skyIndoorLampMin ) ) || any( greaterThan( p, skyIndoorLampMax ) ) ) return sum;
  for ( int i = 0; i < ${MAX_INDOOR_LAMPS}; i ++ ) {
    if ( i >= skyIndoorLampCount ) break;
    vec3 d = skyIndoorLamps[ i ].xyz - p;
    float r = length( d );
    float k = 1.0 - clamp( r / skyIndoorLamps[ i ].w, 0.0, 1.0 );
    sum += skyIndoorLampColors[ i ] * k * k * ( 0.3 + 0.7 * max( dot( n, d / max( r, 0.001 ) ), 0.0 ) );
  }
  return sum;
}

// A laptop screen throws its light forward, and a little all round from the glow off the lid.
vec3 skyScreensAt( vec3 p, vec3 n ) {
  vec3 sum = vec3( 0.0 );
  if ( any( lessThan( p, skyScreenMin ) ) || any( greaterThan( p, skyScreenMax ) ) ) return sum;
  for ( int i = 0; i < ${MAX_SCREENS}; i ++ ) {
    if ( i >= skyScreenCount ) break;
    vec3 d = skyScreens[ i ].xyz - p;
    float r = max( length( d ), 0.001 );
    float k = 1.0 - clamp( r / skyScreens[ i ].w, 0.0, 1.0 );
    float front = 0.12 + 0.88 * smoothstep( -0.1, 0.7, dot( -d / r, skyScreenDirs[ i ] ) );
    sum += skyScreenColors[ i ] * k * k * front * ( 0.35 + 0.65 * max( dot( n, d / r ), 0.0 ) );
  }
  return sum;
}
`;

/** Wet ground is darker; snow covers what faces up. Only outdoors. Runs before the lights. */
const SURFACE = /* glsl */ `
vec3 skyN = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
float skyIndoor = skyOn * skyInside * skyInOffice( vSkyWorld );
float skyGar = skyOn * skyInside * skyInGarage( vSkyWorld );
float skyUp = skyOn * ( 1.0 - max( skyIndoor, skyGar ) ) * smoothstep( 0.45, 0.85, skyN.y );
material.diffuseColor *= 1.0 - 0.38 * skyWet * skyUp;
material.diffuseColor = mix( material.diffuseColor, vec3( 0.93, 0.96, 1.0 ), skySnow * skyUp );
`;

/** The lamps' light, added to what the sun and the sky give. */
const LIGHT = /* glsl */ `
if ( skyOn > 0.0 ) {
  vec3 skyLight = rmFill * skyIndoor * skyOffice * ( 0.65 + 0.35 * skyN.y ) + rmScreens * skyScreensAt( vSkyWorld, skyN );
  // Each side of the walls gets only its own lamps. The tiny indoor box skips the loop elsewhere.
  if ( skyIndoor > 0.0 ) skyLight += rmLamps * skyIndoor * skyIndoorLampsAt( vSkyWorld, skyN );
  if ( skyIndoor < 1.0 ) skyLight += rmLamps * ( 1.0 - skyIndoor ) * ( skyGar * skyGarage + skyLampsAt( vSkyWorld, skyN ) );
  reflectedLight.indirectDiffuse += skyLight * BRDF_Lambert( material.diffuseColor );
  if ( rmGIOnly > 0.5 ) {
    reflectedLight.directDiffuse = vec3( 0.0 );
    reflectedLight.directSpecular = vec3( 0.0 );
    reflectedLight.indirectDiffuse = rmProbeIrr * BRDF_Lambert( material.diffuseColor );
    totalEmissiveRadiance = vec3( 0.0 );
  }
}
`;

/** Lit materials' own glow, turned by the Remastered renderer; your hands (skyOn 0) keep theirs. */
const EMISSIVE = /* glsl */ `
totalEmissiveRadiance *= mix( 1.0, rmEmissive, skyOn );
`;

const WORLD = /* glsl */ `
{
  vec4 skyW = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    skyW = batchingMatrix * skyW;
  #endif
  #ifdef USE_INSTANCING
    skyW = instanceMatrix * skyW;
  #endif
  vSkyWorld = ( modelMatrix * skyW ).xyz;
}
`;

/** Sprites place themselves without <project_vertex>: their world position, with the view matrix undone. */
const WORLD_FROM_VIEW = /* glsl */ `
vSkyWorld = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz + cameraPosition;
`;

/**
 * The haze, over three.js's own fog: it thins out with height over the street (see HAZE_ABOVE), as
 * thin as it is at your eye or at what you're looking at, whichever is higher. So from high up you
 * see further, the street below included, and from down on the street the top of the building is
 * as clear as the view from up there. Past HAZE_MAX there's nothing to see, whatever the height.
 */
const HAZE_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
  varying float vSkyFogY;
#endif
`;

/** How high the vertex is: the view matrix undone (its rotation's transpose), from the camera. */
const HAZE_VERTEX = /* glsl */ `
#ifdef USE_FOG
  vSkyFogY = dot( viewMatrix[ 1 ].xyz, mvPosition.xyz ) + cameraPosition.y;
#endif
`;

const HAZE_PARS = /* glsl */ `
#ifdef USE_FOG
  varying float vSkyFogY;
#endif
`;

/** Rain, snow and haze are weather: none of it fills the office or the garage, seen from in there or through their windows. */
const HAZE = /* glsl */ `
#ifdef USE_FOG
  float skyRoom = skyClearRooms * max( skyInOffice( vSkyWorld ), skyInGarage( vSkyWorld ) );
  float skyFogDepth = vFogDepth * ( 1.0 - skyRoom );
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * skyFogDepth * skyFogDepth );
  #else
    // How many times as far off the haze is as down on the street; and past HAZE_MAX, from 45% of
    // the way there, as the haze on the roof always went.
    float skyReach = 1.0 + max( max( cameraPosition.y, vSkyFogY ) - skyStreet - ${HAZE_CLEAR.toFixed(1)}, 0.0 ) / ${HAZE_ABOVE.toFixed(1)};
    float fogFactor = max( smoothstep( fogNear, fogFar, skyFogDepth / skyReach ), smoothstep( ${(HAZE_MAX * 0.45).toFixed(1)}, ${HAZE_MAX.toFixed(1)}, skyFogDepth ) );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;

// Everything with fog gets the haze above; every lit material also gets the lines before that,
// sharing one set of uniforms. Nothing else in the office uses onBeforeCompile, so this is its
// default; unlit ones (glass, signs, outlines) only get the haze. Both need the world position
// and the room tests in PARS, since the haze clears inside the office and the garage.
THREE.Material.prototype.onBeforeCompile = function (this: THREE.Material, shader) {
  const fogged = shader.fragmentShader.includes('#include <fog_fragment>');
  const lit = shader.fragmentShader.includes('#include <lights_fragment_end>');
  // Unlit surfaces (screens, signs, LEDs, the ceiling tubes) are dimmed by rmBakeGlow while the GI probes are baked:
  // in the office they are decoration more than light. Screens, signs and LEDs (not tone mapped) also have their own
  // dial, rmGlow, which makes them glow past white.
  if (!lit && shader.fragmentShader.includes('#include <opaque_fragment>')) {
    const glow = this.toneMapped === false;
    shader.uniforms.rmBakeGlow = skyUniforms.rmBakeGlow;
    if (glow) shader.uniforms.rmGlow = skyUniforms.rmGlow;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float rmBakeGlow;${glow ? '\nuniform float rmGlow;' : ''}`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\ngl_FragColor.rgb *= rmBakeGlow${glow ? ' * rmGlow' : ''};`);
  }
  if (!fogged && !lit) return;
  Object.assign(shader.uniforms, skyUniforms);
  const world = shader.vertexShader.includes('#include <project_vertex>') ? ['#include <project_vertex>', WORLD] : ['#include <fog_vertex>', WORLD_FROM_VIEW];
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSkyWorld;').replace(world[0], `${world[0]}\n${world[1]}`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${PARS}`);
  if (fogged) {
    shader.vertexShader = shader.vertexShader.replace('#include <fog_pars_vertex>', `#include <fog_pars_vertex>\n${HAZE_PARS_VERTEX}`).replace('#include <fog_vertex>', `#include <fog_vertex>\n${HAZE_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${HAZE_PARS}`).replace('#include <fog_fragment>', HAZE);
  }
  if (lit) {
    Object.assign(shader.uniforms, surfaceUniforms, axisProbeUniforms);
    // A uniform switches the finished atlas on, so baking/restoring never asks for a new shader.
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_pars_begin>', `#include <lights_pars_begin>\n${AXIS_PROBE_GLSL}`);
    const finish = surfaceFinish(this);
    if (finish) {
      shader.uniforms.rmFinish = { value: new THREE.Vector2(...finish) };
      const surfacePars = 'uniform float rmSurface;\nuniform vec2 rmFinish;\nvarying vec3 vRmSurface;';
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${surfacePars}\nuniform vec3 skyOffice;\nuniform float rmFill;`).replace(WORLD, `${WORLD}\n${SURFACE_VERTEX}`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${surfacePars}`);
      if ((this as THREE.MeshToonMaterial).isMeshToonMaterial) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight += reflectedLight.indirectSpecular;\n#include <opaque_fragment>');
    }
    const contact = this.userData.floorContact === true;
    const wall = this.userData.wallContact === true;
    if (contact || wall) shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float rmContact;');
    if (contact) shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D rmContactMap;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_fragment_begin>', `${SURFACE}\n#include <lights_fragment_begin>`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${LIGHT}\n${finish ? SURFACE_LIGHT : ''}\n${contact ? CONTACT_LIGHT : ''}\n${wall ? WALL_CONTACT : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${EMISSIVE}`);
  }
};
// Every material shares the function above, so three.js's default key (its source) can't tell a glowing screen from
// a plain decal of the same kind once both draw into a render target, where neither is tone mapped. A material given
// an onBeforeCompile of its own keeps that source in its key, as three.js's default would.
THREE.Material.prototype.customProgramCacheKey = function (this: THREE.Material) {
  const own = Object.hasOwn(this, 'onBeforeCompile') ? `|${this.onBeforeCompile.toString()}` : '';
  return `${this.toneMapped === false ? 'sky:glow' : 'sky'}|surface:${surfaceFinish(this) ? 'on' : 'off'}|contact:${this.userData.floorContact === true}|wall:${this.userData.wallContact === true}${own}`;
};
