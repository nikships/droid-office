import { FOOT_LOCAL_L, SHIN_LOCAL_L, WORKER_PIVOTS } from '../../character/worker-model';
import type { Ground } from './ground';
import { REGARD_GLSL } from './regard';

const f = (x: number) => x.toFixed(5);
const v = (p: { x: number; y: number; z: number }) => `vec3(${f(p.x)}, ${f(p.y)}, ${f(p.z)})`;
const P = WORKER_PIVOTS;

/** Texels per row of the people and seating textures. */
export const ROW = 128;

// Every droid's dance, worked out again for each vertex from the beat alone.
// A joint only turns the vertices below it, so the chain is walked tip to root.
export const poseGlsl = (ground: Ground) => /* glsl */ `${ground.lawn ? '#define LAWN\n' : ''}${ground.glsl}
uniform sampler2D uPeople, uSeats;
uniform vec4 uCrest;
uniform vec3 uBehold;
uniform float uBeat, uTime, uGroove, uHype, uWave, uLights, uPresent, uFloat, uSway;
uniform vec3 uCenter, uEye;
uniform vec2 uSurge;
uniform vec4 uLane;
uniform float uLaneWide, uLaneLevel, uTube, uHeads, uEscort, uFives;
#ifdef LAWN
uniform float uLie, uBare, uRun, uHeading;
uniform vec2 uStroll;
float gLie, gWalk, gTap;
#endif
attribute float aWho;
#ifndef PI
#define PI 3.14159265
#endif
float gAir, gShow, gHold, gHere, gSize, gYaw;
vec2 gRaise;
vec3 gColor, gFeet;
vec4 gDice;
float noise1(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
mat3 rx(float a) { float s = sin(a), c = cos(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float s = sin(a), c = cos(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rz(float a) { float s = sin(a), c = cos(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void turn(inout vec3 p, inout vec3 n, vec3 pivot, mat3 m) { p = m * (p - pivot) + pivot; n = m * n; }
float angleTo(float a) { return mod(a + PI, 2.0 * PI) - PI; }
${REGARD_GLSL}
vec4 person(int who, int row) { return texelFetch(uPeople, ivec2(who % ${ROW}, (who / ${ROW}) * 2 + row), 0); }
// What the arms are doing for the next sixteen beats: left up, right up, pumping, clapping.
vec4 mood(float dice, float round) {
  float pick = noise1(dice * 13.7 + round * 3.17);
  if (pick < 0.24) return vec4(0.0, 1.0, 1.0, 0.0);
  if (pick < 0.38) return vec4(1.0, 0.0, 1.0, 0.0);
  if (pick < 0.62) return vec4(1.0, 1.0, 0.25, 0.0);
  if (pick < 0.80) return vec4(0.95, 0.95, 0.0, 1.0);
  return vec4(0.12, 0.12, 0.5, 0.0);
}
// Moves everyone outward a little rather than the few in the way a lot, so nobody piles up at its wall.
vec3 giveWay(vec3 p) {
  vec3 line = uLane.xyz - uEye;
  vec3 off = p - uEye;
  // On the ground they step aside. Measured level, or a line that climbs would push them along it and into the hill.
  if (uLaneLevel > 0.5) line.y = off.y = 0.0;
  float reach = max(length(line), 0.001);
  line /= reach;
  float along = dot(off, line);
  off -= line * along;
  float r = mix(uLane.w, uLaneWide, clamp(along / reach, 0.0, 1.0)) * smoothstep(-20.0, 0.0, along) * (1.0 - smoothstep(reach, reach * 1.2, along));
  float d = max(length(off), 0.001);
  return p + off / d * (sqrt(d * d + r * r) - d);
}
vec3 pose(vec3 p, inout vec3 n, float joint, int who) {
  vec4 skin = person(who, 0);
  vec4 dice = person(who, 1);
  vec4 seat = texelFetch(uSeats, ivec2(who % ${ROW}, who / ${ROW}), 0);
  gColor = skin.rgb;
  gDice = dice;
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float away = length(seat.xz);
#ifdef LAWN
  // Some set off before others, all at one pace, along the line from outside to their own place.
  float arrived = clamp(uStroll.x * 1.5 - 0.5 * dice.y, 0.0, 1.0);
  float toGo = (1.0 - arrived) * uStroll.y;
  gWalk = max(smoothstep(0.0, 0.7, toGo), uRun);
  gLie = clamp(uLie * 1.7 - 0.7 * dice.z, 0.0, 1.0) * (1.0 - smoothstep(0.0, 0.2, toGo));
  float sit = smoothstep(0.0, 0.6, gLie), back = smoothstep(0.45, 1.0, gLie);
  float still = (1.0 - sit) * (1.0 - gWalk);
  // How they lie: hands behind the head, arms thrown wide, up on the elbows, sat back on the hands.
  int lounge = dice.w < 0.42 ? 0 : dice.w < 0.74 ? 1 : dice.w < 0.88 ? 2 : 3;
#endif
  // Escorts come in sixes: two hugging, one upside down in a chair, one waving, one tumbling, one star.
  int role = float(who) < uEscort ? who % 6 : -1;
  // A hugging pair drifts and turns as one.
  vec4 kin = role == 1 ? person(who - 1, 1) : dice;
  float standing = 1.0 - uFloat;

  // The beat reaches the back rows later, and nobody has perfect time.
  float b = uBeat + uSurge.y - away * uSurge.x - (dice.x - 0.4) * 0.2;
  vec2 home = seat.xz + uCenter.xz;
#ifdef LAWN
  home += seat.xz / max(away, 0.01) * toGo;
#endif
  // How far off the owner is, in steps of their own.
  vec2 from = home - uMe.xz;
  float span = length(from) / uRound.y;
  float minds = uRound.z * standing;
#ifdef LAWN
  // Nobody stays on their back with somebody about to tread on them.
  gLie *= 1.0 - uRound.z * step(0.001, uMe.w) * (1.0 - smoothstep(1.4, 3.0, span));
  sit = smoothstep(0.0, 0.6, gLie), back = smoothstep(0.45, 1.0, gLie);
  still = (1.0 - sit) * (1.0 - gWalk);
  minds *= 1.0 - back;
#endif
  // An emote is copied a moment later, and later further out, where fewer have seen it.
  float heardOf = length(home - uEmoted.zw) / uRound.y;
  int copying = int(uEmoted.x + 0.5);
  float told = uEmoted.y - 0.3 - heardOf * 0.11 - 0.25 * dice.z;
  float lasts = copying == 4 ? 5.0 : 2.3;
  float copied = copying == 0 ? 0.0 : smoothstep(0.0, 0.22, told) * (1.0 - smoothstep(lasts, lasts + 0.35, told)) * step(dice.x, 1.06 - heardOf * 0.075) * minds;
  // Looked at from close by, they wave.
  float looked = uGaze.z * minds * smoothstep(cos(0.16 + 0.42 / max(span, 0.5)), cos(0.06 + 0.2 / max(span, 0.5)), dot(from / max(length(from), 0.01), uGaze.xy)) * (1.0 - smoothstep(4.5, 7.0, span)) * step(0.3, dice.w);
  float inRing = uRound.x * minds * (1.0 - smoothstep(uMe.w + 1.6 * uRound.y, uMe.w + 3.4 * uRound.y, length(from)));
  if (copied < 0.01 && looked > 0.0) {
    copying = 1;
    copied = looked;
  } else if (copied < 0.01 && inRing > 0.0) {
    copying = 3;
    copied = inRing;
  }
  float energy = clamp(uHype * (0.5 + 0.85 * dice.y), 0.0, 1.15);
  if (copying == 4) energy = max(energy, copied * 0.95);
  // They go up when the owner does and come down when the owner comes down, the nearest first.
  float later = 0.04 + 0.07 * dice.y + 0.055 * span;
  float eager = (1.0 - smoothstep(3.0, 8.5, span)) * (0.5 + 0.55 * dice.w) * minds;
  float withYou = hopped(later) * eager;
  float touching = clamp((hopped(later + 0.12) - hopped(later)) * 3.0, 0.0, 1.0) * eager * (1.0 - smoothstep(0.0, 0.25, withYou));
  float jumping = uGroove * smoothstep(0.42, 0.95, energy) * standing;
#ifdef LAWN
  jumping *= still;
#endif
  float beats = dice.z < 0.68 ? 1.0 : 2.0;
  float p1 = fract((b + (dice.z > 0.84 ? 1.0 : 0.0)) / beats);
  float dwell = beats > 1.5 ? 0.5 : 0.3;
  float u = clamp((p1 - dwell) / (1.0 - dwell), 0.0, 1.0);
  float air = 4.0 * u * (1.0 - u) * jumping;
  float crouch = sin(PI * clamp(p1 / dwell, 0.0, 1.0)) * jumping;
  air = max(air * (1.0 - 0.7 * smoothstep(0.0, 0.3, withYou)), min(1.0, withYou * 1.7));
  crouch = max(crouch * (1.0 - smoothstep(0.0, 0.2, withYou)), touching);
  float pulse = pow(0.5 + 0.5 * cos(2.0 * PI * b), 2.0);
  float bob = pulse * (1.0 - jumping) * (0.25 + energy) * uGroove * standing;
  float crest = pow(max(0.0, cos(atan(seat.x, seat.z) - uBeat * PI / 8.0)), 14.0) * uWave * standing;
  if (uCrest.w > 0.0) crest = max(crest, uCrest.w * exp(-pow((distance(seat.xz, uCrest.xy) - uCrest.z) / 4.5, 2.0)) * standing);
  float height = air * (beats > 1.5 ? 0.42 : 0.2) * (0.6 + 0.9 * dice.w) + crest * 0.22;
  height = max(height, withYou * 0.9);
  vec3 struck = uFloat > 0.0 ? vec3(0.0) : staggered(home, dice.y) * minds;
  height = max(height, struck.z);
  // Whoever flies over them is somebody to reach for.
  float reaching = minds * smoothstep(1.7, 3.2, uMe.y / uRound.y) * (1.0 - smoothstep(4.0, 9.0, span)) * smoothstep(0.15, 0.4, dice.w);
  float dip = crouch * 0.12 + bob * 0.05 + 0.006;
  float swing = sin(PI * b * 0.5 + (seat.x + seat.z) * 0.11 * (1.0 - uGroove)) * (0.35 + 0.65 * dice.y);
  float sway = swing * mix(uSway, 0.45, uGroove) * standing;
#ifdef LAWN
  bob *= still;
  crest *= still;
  sway *= 1.0 - sit;
  float stride = uRun > 0.0 ? PI * (2.0 * uBeat + dice.x * 2.0) : PI * toGo / 0.62 + dice.x * 6.0;
  float bound = uRun * abs(sin(stride + 0.6));
  height += 0.16 * bound;
  dip = mix(dip, ${f(P.thighL.y - 0.17)}, sit) + 0.05 * uRun;
  gTap = (1.0 - smoothstep(0.0, 0.45, fract(b * (dice.z < 0.6 ? 1.0 : 0.5) + 0.02))) * (0.25 + 0.75 * uGroove) * sit;
#endif
  float drift = uTime * (0.35 + 0.3 * kin.x) + kin.y * 40.0;
  gAir = height;

  float round16 = (b + floor(dice.w * 16.0)) / 16.0;
  vec4 arms = mix(mood(dice.x, floor(round16) - 1.0), mood(dice.x, floor(round16)), smoothstep(0.0, 0.09, fract(round16)));
  float drive = smoothstep(0.08, 0.5, energy) * (0.35 + 0.65 * uGroove);
  gHold = step(dice.w, 0.72) * uLights;
  float raise = (side < 0.0 ? arms.x : arms.y) * drive;
  // A light goes up in the right hand whatever the rest of the body is doing.
  if (side > 0.0) raise = max(raise, gHold * 0.94);
  raise = max(raise, max(crest, max(min(1.0, withYou * 1.5), reaching)));
  float pump = arms.z * drive * (1.0 - gHold);
  float beatDown = 0.5 + 0.5 * cos(2.0 * PI * b);
  gRaise = max(vec2(arms.x * drive, max(arms.y * drive, gHold * 0.94)) * (1.0 - 0.3 * pump * beatDown), max(crest, max(min(1.0, withYou * 1.5), reaching)));
  float together = (1.0 - smoothstep(0.05, 0.42, abs(mod(b, 2.0) - 1.0))) * arms.w * drive * (side > 0.0 ? 1.0 - gHold : 1.0);
  float wide = 0.16 + 0.34 * dice.y;
  float shoulder = mix(-0.25 - 0.3 * pulse * uGroove, -2.72 - 0.25 * dice.z + 0.75 * pump * beatDown, raise);
  float spread = side * (mix(0.16 + 0.12 * swing * side, wide, raise) - together * (wide + 0.12)) + (raise * 0.22 + 0.1) * swing;
  float elbow = mix(-0.75 - 0.25 * pulse * uGroove, -0.18 - 1.05 * pump * beatDown, raise);
#ifdef LAWN
  float reachOut = side > 0.0 && dice.x > 0.82 ? 1.0 : 0.0;
  float swung = side * sin(stride);
  shoulder = mix(shoulder, swung * mix(0.55, 1.15, uRun), gWalk);
  spread = mix(spread, side * 0.12, gWalk);
  elbow = mix(elbow, mix(-0.35, -1.5, uRun), gWalk);
  vec3 rest = lounge == 0 ? vec3(0.12, side * 2.25, 2.35) : lounge == 1 ? vec3(0.16, side * (0.7 + 0.75 * dice.y), -0.12) : lounge == 2 ? vec3(0.62, side * 0.25, -1.35) : vec3(0.85, side * 0.3, -0.05);
  if (reachOut > 0.0) rest = vec3(-1.55 + 0.22 * sin(uTime * 0.7 + dice.y * 9.0), 0.22 * sin(uTime * 0.53 + dice.z * 9.0), -0.08);
  shoulder = mix(shoulder, rest.x, back);
  spread = mix(spread, rest.y, back);
  elbow = mix(elbow, rest.z, back);
  raise *= (1.0 - gWalk) * (1.0 - back);
  gRaise = mix(gRaise * (1.0 - gWalk), vec2(lounge == 1 ? 0.35 : 0.5, reachOut > 0.0 ? 0.8 : lounge == 1 ? 0.35 : 0.5), back);
  gHold *= 1.0 - back;
#endif
  // A hand held out at the height of a slap, by whoever is within reach of it.
  float offers = uFives * minds * (1.0 - copied) * step(0.3, dice.x) * smoothstep(0.6, 1.0, span) * (1.0 - smoothstep(2.0, 3.4, span));
  if (side > 0.0) {
    shoulder = mix(shoulder, -1.72 - 0.12 * pulse, offers);
    spread = mix(spread, 0.06, offers);
    elbow = mix(elbow, -0.1, offers);
    raise = mix(raise, 0.6, offers);
  }
  gRaise.y = mix(gRaise.y, 0.6, offers);
  // Something enormous over there: they turn to it, each in their own time, and half of them point.
  float amazed = clamp(uBehold.z * 1.6 - 0.6 * dice.z, 0.0, 1.0) * standing * (1.0 - copied);
#ifdef LAWN
  amazed *= still;
#endif
  float points = amazed * step(0.48, dice.y);
  if (side > 0.0) {
    shoulder = mix(shoulder, -1.95 - 0.1 * pulse, points);
    spread = mix(spread, 0.1 * (dice.x - 0.5), points);
    elbow = mix(elbow, -0.05, points);
    raise = mix(raise, 0.75, points);
  }
  gRaise.y = mix(gRaise.y, 0.75, points);
  if (copied > 0.0) {
    // Shoulder, out to the side, elbow, and whether this arm has anything to do with it.
    vec4 told1 = vec4(0.0);
    if (copying == 1) told1 = vec4(-2.7, side * (0.35 + 0.35 * sin(uTime * (9.0 + 2.0 * dice.x) + dice.y * 6.0)), -0.25, side);
    else if (copying == 2) told1 = vec4(-1.4, side * 0.12, -0.55, side);
    else if (copying == 3) told1 = vec4(-1.5 - 0.5 * dice.w, side * (0.12 - 0.42 * pow(0.5 + 0.5 * cos(2.0 * PI * b), 1.5)), -0.5, 1.0);
    else if (copying == 4) told1 = vec4(-2.6 + 0.6 * beatDown, side * 0.4, -0.3 - 0.8 * beatDown, 1.0);
    else if (copying == 5) told1 = vec4(-1.55, side * 0.08, -0.06, side);
    else told1 = vec4(-1.75, side * -0.18, -1.75, side);
    float by = copied * max(0.0, told1.w) * (1.0 - (side > 0.0 ? 0.0 : gHold));
    shoulder = mix(shoulder, told1.x, by);
    spread = mix(spread, told1.y, by);
    elbow = mix(elbow, told1.z, by);
    raise = mix(raise, copying == 1 || copying == 4 ? 0.95 : 0.0, by);
    float shown = copying == 1 || copying == 4 ? 0.95 : 0.52;
    gRaise = mix(gRaise, vec2(copying == 3 || copying == 4 ? shown : gRaise.x, shown), copied);
  }
  if (uFloat > 0.0) {
    shoulder = mix(shoulder, -0.5 - 0.6 * sin(drift + side) - raise * 1.4, uFloat);
    spread = mix(spread, side * (1.05 + 0.4 * sin(drift * 0.8 + side * 0.9)), uFloat);
    elbow = mix(elbow, -0.45 + 0.3 * sin(drift * 1.1 + side * 2.0), uFloat);
    if (role >= 0) raise = 0.0;
    if (role == 0 || role == 1) {
      shoulder = -1.5 + side * 0.16;
      spread = -side * 0.3;
      elbow = -0.5;
      raise = 0.35;
    } else if (role == 2) {
      shoulder = -2.5 + 0.25 * sin(drift * 3.0 + side);
      spread = side * 0.55;
      elbow = -0.25;
      raise = 0.6;
    } else if (role == 3 && side > 0.0) {
      shoulder = -2.75;
      spread = 0.35 + 0.45 * sin(uTime * 7.0 * uSway + dice.x * 6.0);
      elbow = -0.2;
      raise = 1.0;
    } else if (role == 4) {
      shoulder = -1.0;
      spread = side * 0.1;
      elbow = -1.1;
    } else if (role == 5) {
      shoulder = -2.4 + 0.3 * sin(drift * 2.0 + side);
      spread = side * 0.8;
      elbow = -0.1;
      raise = 0.8;
    }
  }

  // Bodies half turn to friends and the stage; heads find the stage, or whoever stands close.
  float yaw = seat.w;
  vec3 feet = vec3(seat.x, seat.y, seat.z);
  if (uFloat > 0.0) {
    float orbit = role < 0 ? uTime * 0.02 * (0.5 + dice.x) : 0.0;
    float c = cos(orbit), s = sin(orbit);
    feet.xz = vec2(c * feet.x + s * feet.z, -s * feet.x + c * feet.z);
    feet.y += 0.5 * sin(drift * 0.6);
    yaw += orbit;
  }
#ifdef LAWN
  vec2 outward = seat.xz / max(away, 0.01);
  feet.xz += outward * toGo;
  yaw += angleTo(atan(-outward.x, -outward.y) - yaw) * smoothstep(0.0, 1.6, toGo);
  yaw += angleTo(uHeading - yaw) * uRun;
#endif
  feet += uCenter;
  float fresh = 1.0;
  if (uFloat > 0.0 && uTube > 0.0) {
    // Escorts come round three times as often, so there are always some close by.
    float every = role < 0 ? uTube : uTube / 3.0;
    float ahead = mod(feet.z - uEye.z + every * 0.5, every) - every * 0.5;
    feet.z = uEye.z + ahead;
    fresh = 1.0 - smoothstep(0.4, 0.5, abs(ahead) / every);
  }
  if (uLane.w > 0.0) feet = giveWay(feet);
  vec2 tip = vec2(0.0);
  if (uFloat > 0.0) {
    vec3 off = feet + vec3(0.0, 0.8, 0.0) - uMe.xyz - vec3(0.0, 0.8, 0.0) * uRound.y;
    float d = max(length(off), 0.01);
    if (uMe.w > 0.0 && role < 0) feet += off * (cubed(d, 1.5 * uMe.w) / d - 1.0);
  } else {
    feet.xz = stepAside(feet.xz);
    vec2 apart = feet.xz - uMe.xz;
    float d = max(length(apart), 0.01);
    float crowded = uMe.w > 0.0 ? exp(-pow(d / (1.35 * uMe.w), 4.0)) * (1.0 - uRound.x) : 0.0;
    tip = apart / d * crowded * 0.2 * uSway + struck.xy;
  }
  if (role == 3 || role == 5) yaw = atan(uEye.x - feet.x, uEye.z - feet.z);
  if (role == 2) yaw += uTime * 0.7 * uSway;
  yaw += angleTo(atan(-from.x, -from.y) - yaw) * minds * step(0.001, uMe.w) * max(max(inRing, offers), 0.6 * (1.0 - smoothstep(1.4, 4.2, span)));
  if (copying == 5) yaw += angleTo(uGaze.w - yaw) * copied * 0.85;
  vec2 toStage = mix(uCenter.xz, uBehold.xy, step(0.001, amazed)) - feet.xz;
  yaw += angleTo(atan(toStage.x, toStage.y) - yaw) * amazed * (0.75 + 0.25 * dice.x);
  gYaw = yaw;
  float gaze = clamp(angleTo(atan(toStage.x, toStage.y) - yaw), -1.1, 1.1);
  float look = -0.17 + 0.1 * pulse * uGroove * energy;
  float restless = noise1(floor(uTime * 0.31 + dice.x * 9.0) + dice.y * 77.0);
  gaze += (restless > 0.8 ? 0.8 : restless < 0.14 ? -0.7 : 0.0) * (1.0 - energy * 0.5);
  vec3 toEye = uEye - feet;
  float near = length(toEye.xz);
  float notice = (1.0 - smoothstep(2.6, 4.2, near)) * step(abs(toEye.y - 1.4), 1.6) * step(0.55, noise1(floor(uTime * 0.23 + dice.z * 5.0) + dice.w * 31.0));
  if (uRound.z > 0.0) notice = uRound.z * max(max(looked, inRing), (1.0 - smoothstep(4.0, 8.0, span)) * smoothstep(0.12, 0.3, noise1(floor(uTime * 0.17 + dice.z * 5.0) + dice.w * 31.0)));
  if (copying == 5) notice *= 1.0 - copied;
  gaze = mix(gaze, clamp(angleTo(atan(toEye.x, toEye.z) - yaw), -1.25, 1.25), notice);
  look = mix(look, uRound.z > 0.0 ? clamp(-atan(toEye.y - 1.15, max(near, 0.3)), -0.7, 0.45) : -0.25, notice);
  if (copying == 6) look = mix(look, 0.35, copied);
  if (role < 2 && role >= 0) gaze = 0.45;
#ifdef LAWN
  gaze = mix(gaze * (1.0 - 0.8 * gWalk), (restless > 0.8 ? 0.9 : restless < 0.14 ? -0.9 : 0.25 * sin(uTime * 0.2 + dice.y * 30.0)), back);
  look = mix(look, lounge == 2 ? -0.62 : lounge == 3 ? -0.55 : -0.08, back) + 0.14 * gTap * back;
#endif

  int bone = int(joint + 0.5);
  float hips = dip - height;
  if (bone >= 7 && bone <= 12) {
    float left = side < 0.0 ? 1.0 : 0.0;
    float step1 = max(0.0, side * swing) * (1.0 - jumping) * uGroove * energy * 0.07;
    float tuck = air * (0.07 + 0.05 * left * dice.w) + step1 + crest * 0.03;
    float dy = -(${f(P.thighL.y - P.footL.y)} - dip) + tuck;
    float dz = ${f(P.footL.z - P.thighL.z)} - tuck * 0.7 + crouch * 0.02;
    if (uFloat > 0.0) {
      dy = mix(dy, -0.42 + 0.06 * sin(drift + side), uFloat);
      dz = mix(dz, -0.12 + 0.16 * sin(drift * 0.9 + side * 1.4), uFloat);
      if (role == 2) {
        dy = -0.24 + 0.05 * sin(drift * 4.0 + side * 1.6);
        dz = 0.27;
      } else if (role == 4) {
        dy = -0.2;
        dz = 0.16;
      }
    }
#ifdef LAWN
    float swing2 = sin(stride) * -side;
    float lift = max(0.0, cos(stride) * -side);
    dy = mix(dy, -(${f(P.thighL.y - P.footL.y)} - dip) + lift * mix(0.09, 0.26, uRun), gWalk);
    dz = mix(dz, swing2 * mix(0.17, 0.34, uRun) - 0.1 * lift, gWalk);
    // Knees up with a sole on the grass, or legs out with the toes in the air.
    float bent = noise1(dice.x * 31.0 + side) < (lounge == 1 ? 0.25 : 0.62) ? 1.0 : 0.0;
    dz = mix(dz, mix(0.555, 0.3 + 0.1 * dice.y, bent), sit);
    p.x += side * 0.07 * sit * (1.0 - bent) * (1.0 - smoothstep(0.1, 0.55, p.y));
    float flex = sit * (1.0 - bent) * -1.15 + gTap * (dice.y > 0.5 == side > 0.0 ? 1.0 : 0.15) * mix(0.5, -0.5, bent);
#else
    const float flex = 0.0;
#endif
    const float A = ${f(SHIN_LOCAL_L.length())}, B = ${f(FOOT_LOCAL_L.length())};
    const float restA = ${f(Math.atan2(-SHIN_LOCAL_L.z, -SHIN_LOCAL_L.y))}, restB = ${f(Math.atan2(-FOOT_LOCAL_L.z, -FOOT_LOCAL_L.y))};
    float reach = clamp(length(vec2(dy, dz)), abs(A - B) + 0.001, A + B - 0.0005);
    float knee = acos(clamp((reach * reach - A * A - B * B) / (2.0 * A * B), -1.0, 1.0));
    float hip = atan(-dz, -dy) - atan(B * sin(knee), A + B * cos(knee)) - restA;
    float shin = knee + restA - restB;
    vec3 mirror = vec3(side, 1.0, 1.0);
    if (bone >= 11) turn(p, n, ${v(P.footR)} * mirror, rx(-hip - shin + tuck * 5.0 + uFloat * 0.6 + flex));
    if (bone >= 9) turn(p, n, ${v(P.shinR)} * mirror, rx(shin));
    turn(p, n, ${v(P.thighR)} * mirror, rx(hip));
    p.y -= hips;
    p.x += sway * 0.07 * smoothstep(0.1, 0.68, p.y);
  } else if (bone < 14) {
    if (bone == 13) {
      float lid = abs(mod(uTime + dice.y * 17.0, 4.6 + dice.x * 3.0) - 2.0);
      p.y = mix(1.106, p.y, 0.1 + 0.9 * smoothstep(0.0, 0.11, lid));
      bone = 2;
    }
    if (bone == 1) turn(p, n, ${v(P.rotor)}, rz(-uBeat * 0.8 - dice.x * 6.0));
    if (bone == 5 || bone == 6) turn(p, n, vec3(side * ${f(P.forearmR.x)}, ${f(P.forearmR.y)}, ${f(P.forearmR.z)}), rx(elbow));
    // Office arms are short. Reaching ones stretch, or nobody behind would see them.
    if (bone >= 3 && bone <= 6) p.y = ${f(P.armR.y)} + (p.y - ${f(P.armR.y)}) * (1.0 + 0.45 * raise);
    if (bone >= 3 && bone <= 6) turn(p, n, vec3(side * ${f(P.armR.x)}, ${f(P.armR.y)}, ${f(P.armR.z)}), rx(shoulder) * rz(spread));
    float twist = 0.2 * sin(PI * b * 0.5 - 0.5) * energy * uGroove;
    if (bone == 2) turn(p, n, ${v(P.neck)}, ry(gaze - twist) * rx(look) * rz(-sway * 0.12 + 0.1 * (dice.w - 0.5)));
    float lean = 0.04 + crouch * 0.16 + bob * 0.1 - air * 0.1 - (role < 0 || role == 5 ? 0.2 : 0.0) * uFloat;
#ifdef LAWN
    lean = mix(lean, 0.32 * uRun + 0.06, gWalk);
    lean = mix(lean, lounge == 2 ? -0.92 : lounge == 3 ? -0.42 : -1.53, back);
    twist = mix(twist * (1.0 - sit), 0.22 * swung * side, gWalk);
#endif
    turn(p, n, ${v(P.thighL)} * vec3(0.0, 1.0, 1.0), ry(twist) * rz(-sway * 0.16) * rx(lean));
    p.y -= hips;
    p.x += sway * 0.07;
  }

  // Squash on landing and stretch on the way up, about the soles.
  float stretch = 1.0 - 0.1 * crouch + 0.07 * air;
  float base = height + 0.08;
  p.y = base + (p.y - base) * stretch;
  p.xz *= mix(1.0, 1.0 / sqrt(stretch), 0.8);

  // Seats are numbered from the front, so the crowd spreads outward and uPresent is the share of it.
  float order = uTube > 0.0 ? dice.z : mix(float(who) / uHeads, dice.z, 0.16);
  float arrive = clamp((uPresent * 1.08 - order) / 0.08, 0.0, 1.0);
  arrive = uPresent >= 0.999 || role >= 0 ? 1.0 : arrive;
  gShow = step(0.001, arrive);
  float spring = arrive * arrive * (3.0 - 2.0 * arrive);
  gHere = spring * fresh;
  gSize = skin.a * mix(0.5, 1.0, spring) * fresh;
  p *= gSize;
  p.y += (spring - 1.0) * 1.5 * standing + sin(PI * arrive) * 0.7 * (1.0 - arrive);

  mat3 facing = ry(yaw);
  if (role >= 0) {
    if (role < 2) p.z -= 0.2;
    p = facing * p;
    n = facing * n;
    facing = mat3(1.0);
  }
  if (uFloat > 0.0) {
    vec3 axis = normalize(kin.xyz - 0.5 + 0.01);
    vec3 middle = vec3(0.0, 0.8, 0.0);
    float roll = uTime * (0.1 + 0.22 * kin.w) * (kin.z > 0.5 ? 1.0 : -1.0) + kin.y * 6.28;
    if (role == 2) {
      axis = vec3(sin(yaw), 0.0, cos(yaw));
      roll = PI + 0.4 * sin(drift);
    } else if (role == 3 || role == 5) {
      axis = vec3(sin(yaw), 0.0, cos(yaw));
      roll = 0.45 * sin(drift);
    } else if (role == 4) {
      axis = vec3(cos(yaw), 0.0, -sin(yaw));
      roll = uTime * (1.2 + 0.7 * dice.w) * uSway + dice.y * 6.28;
    }
    float s = sin(roll * uFloat), c = cos(roll * uFloat);
    vec3 q = p - middle;
    p = middle + q * c + cross(axis, q) * s + axis * dot(axis, q) * (1.0 - c);
    n = n * c + cross(axis, n) * s + axis * dot(axis, n) * (1.0 - c);
  }
  p = facing * p;
  n = facing * n;
  if (tip != vec2(0.0)) {
    p.xz += tip * max(p.y, 0.0);
    p.y -= 0.5 * dot(tip, tip) * max(p.y, 0.0);
    n = normalize(n - vec3(0.0, dot(tip, n.xz), 0.0));
  }
  // Where nobody has said who the owner is, room is made for the camera.
  float squeeze = (1.0 - uRound.z) * max(0.0, 0.95 - near) * step(abs(toEye.y - 1.2), 1.9);
  feet.xz -= (toEye.xz / max(near, 0.02)) * squeeze;
  gFeet = feet;
#ifdef LAWN
  if (sit > 0.0) {
    vec2 slope = slopeAt(feet.xz) * sit;
    vec3 east = normalize(vec3(1.0, slope.x, 0.0));
    vec3 up = normalize(vec3(-slope.x, 1.0, -slope.y));
    mat3 tilt = mat3(east, up, cross(east, up));
    p = tilt * p;
    n = tilt * n;
  }
#endif
  float lean = leanAt(feet.x);
  if (lean != 0.0) {
    p = rz(lean) * p;
    n = rz(lean) * n;
  }
  return p + onLand(feet);
}
`;
