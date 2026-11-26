import { untracedTransitionFields } from "../../src/environment/model/nativeEnvironmentManager";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import type { NativeBox } from "../../src/scene/world/bspVisibility/core/boxLeaves";
import type { ZoneAmbient } from "../../src/scene/world/lighting/decodeStaticMeshActorAmbients";
import type { TileLightActorRecord } from "../../src/scene/world/lighting/lightmapRebuildActors";
import type { RebuildFieldResult } from "../../src/scene/world/lighting/rebuildFieldReaders";
import type { SkinnedActorLightingWorld } from "../../src/scene/world/lighting/skinnedActorLighting";
import type { SkinnedActorLightingProfile } from "../../src/scene/world/lighting/skinnedActorLightingProfile";
import { createWorldHardwareLightScene } from "../../src/scene/world/lighting/worldHardwareLightScene";
import { worldHardwareLightColour, type WorldHardwareLight } from "../../src/scene/world/lighting/worldHardwareLights";
import { float32FromBytesHex, readStaticMeshHardwareLightingFixtures } from "./staticMeshHardwareLightingFixtures";

export const document = readStaticMeshHardwareLightingFixtures();
const colourEnvironment = { tables: new Map(), blend: { oldType: 0, targetType: 0, weight: 0, transitionFields: untracedTransitionFields }, hour: 12, levelTimeSeconds: 0 } as const;
const indoorZoneVector = Math.fround(0.15730468928813934);
const sunDiffuse = 0.5;
const everyLeafReach = { leafSet: "visibility-walk", frame: null, reached: () => true } as const;

function lightScene(lightActors: readonly TileLightActorRecord[]) {
  const scene = createWorldHardwareLightScene({ leafLights: leaf => Int32Array.from(document.staticLeaves[leaf]!.lights), leafCount: document.staticLeaves.length },
    lightActors, document.model);
  if (scene.status !== "resolved") throw new Error(scene.reason);
  return scene.value;
}

export function worldOf(tileId: string, sunAffect: boolean, lightActors: readonly TileLightActorRecord[] = document.lights): SkinnedActorLightingWorld {
  const zones = new Map<number, RebuildFieldResult<ZoneAmbient>>();
  for (const zone of new Set(document.model.leafZone)) {
    zones.set(zone, { status: "resolved", value: { ambientVector: [indoorZoneVector, indoorZoneVector, indoorZoneVector, 0], sunAffect } });
  }
  return { tileId, lightScene: lightScene(lightActors), nodes: document.model, zoneAmbients: zones, dynamicLeafReach: () => everyLeafReach,
    colourOf: (light: WorldHardwareLight) => worldHardwareLightColour(light, 1, colourEnvironment),
    sunSource: () => ({ status: "resolved", value: { exportIndex: 1, hour: 12, dayPart: 1, rotation: { pitch: 0, yaw: 0, roll: 0 }, direction: [0, 0, -1],
      colour: [sunDiffuse, sunDiffuse, sunDiffuse, 1] } }) };
}

export const wall = document.receivers.find(receiver => receiver.actorExportIndex === 5383)!;
export const wallSphere = float32FromBytesHex(wall.receiverSphereBytesHex) as unknown as NativePlane;
const wallBox = wall.worldBox as NativeBox;

export function profileWith(overrides: Partial<SkinnedActorLightingProfile> = {}): SkinnedActorLightingProfile {
  return { maxLights: 4, ambientGlow: 0, unlit: false, useDynamicLights: true, unlitCheck: false, culledSunlight: false, specialLit: false, useLightingFromBase: false,
    skeletalBounds: () => [{ sphere: wallSphere, box: wallBox }], ...overrides };
}

