import type * as THREE from 'three';
import type { CarriedIssue } from '../../shared/protocol';
import { EYE_HEIGHT, STEP, type PlayerController } from '../player';

export type CloakroomHost = {
  store: { readonly floor: string | null };
  player: PlayerController;
  sidearm: { readonly gunOut: boolean; holsterGun(quiet: boolean): void; toggleGun(): void };
  world: { readonly carrying: CarriedIssue | null; setCarrying(card: CarriedIssue | null): void; standUp(): void };
  /** Their own droid, which sits when they do. */
  me: { sit(hips: number | null): void };
  stopWalking(): void;
};
export type Checked = {
  /** Where they stand now that they are up. */
  at: THREE.Vector3;
  yaw: number;
  /**
   * Hands everything back. They stay at `stands` if that is somewhere they walked to by themselves; otherwise they are
   * exactly where they were, in the same chair. Which way they look is theirs either way.
   */
  back(stands: THREE.Vector3, yaw: number, pitch: number): void;
};

/** Nearer than this, somebody has not gone anywhere. */
export const SAME_SPOT = 0.35;

/** Takes what the owner has in their hands and gets them out of their chair, to be given back after a show. */
export function checkIn({ store, player, sidearm, world, me, stopWalking }: CloakroomHost): Checked {
  const { floor } = store;
  const { seat, eyeHeight } = player;
  const { gunOut } = sidearm;
  const { carrying } = world;
  stopWalking();
  sidearm.holsterGun(true);
  world.setCarrying(null);
  if (seat) world.standUp();
  const at = player.pos.clone();
  return {
    at,
    yaw: player.camYaw,
    back(stands, yaw, pitch) {
      // A worker link or a removed floor can move the owner while the show has their issue card.
      if (store.floor !== floor) return;
      const stayed = stands.distanceTo(at) < SAME_SPOT;
      player.pos.copy(stayed ? at : stands);
      player.vy = 0;
      if (stayed && seat) {
        player.sit(seat);
        me.sit(seat.hips);
      }
      player.camYaw = yaw;
      player.lookPitch = pitch;
      player.setHeight(eyeHeight / EYE_HEIGHT);
      if (carrying) world.setCarrying(carrying);
      else if (gunOut && !sidearm.gunOut) sidearm.toggleGun();
    },
  };
}

/** Whether somebody could have walked to a spot in the office: solid ground under it or stairs, and room for them. */
export function canStand(player: Pick<PlayerController, 'groundBelow' | 'blockedAt'>, { x, y, z }: THREE.Vector3): boolean {
  let ground = player.groundBelow(x, z, y + STEP);
  if (ground < y - 0.05) return false;
  // On a flight of stairs the next one or two are against their shins, and no wall.
  for (let next = ground; (next = player.groundBelow(x, z, ground + STEP)) > ground && next < y + 2 * STEP; ) ground = next;
  return !player.blockedAt(x, z, ground);
}
