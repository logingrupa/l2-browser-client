import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "./nativePlane";
import { sunLightEffect } from "./hardwareLightImportance";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "./hardwareLightingEngineConstants";

export interface GatheredHardwareLight {
  readonly exportIndex: number;
  readonly effect: number;
  readonly position: NativeVector3;
  readonly radius: number;
  readonly specialLit: boolean;
}

export interface HardwareGatherReceiver {
  readonly sphere: NativePlane;
  readonly leaves: readonly number[];
  readonly specialLit: boolean;
  readonly useDynamicLights: boolean;
  readonly staticPassSkipped: boolean;
  readonly sunLightAdmitted: boolean;
}

export interface HardwareLeafLightLists<Light extends GatheredHardwareLight> {
  staticLights(leaf: number): readonly Light[];
  dynamicLights(leaf: number): readonly Light[] | null;
}

const f32 = Math.fround;
const { gatherCandidateLimit } = HARDWARE_LIGHTING_ENGINE_CONSTANTS;

function reachesReceiver(light: GatheredHardwareLight, sphere: NativePlane): boolean {
  if (light.effect === sunLightEffect) return true;
  const x = f32(light.position[0] - sphere[0]), y = f32(light.position[1] - sphere[1]), z = f32(light.position[2] - sphere[2]);
  const reach = f32(light.radius + sphere[3]);
  return !(f32(reach * reach) < f32(x * x + y * y + z * z));
}

export function gatherHardwareReceiverLights<Light extends GatheredHardwareLight>(receiver: HardwareGatherReceiver, lists: HardwareLeafLightLists<Light>): Light[] {
  const gathered: Light[] = [], seen = new Set<number>();
  const passes = (leaf: number) => [...(receiver.staticPassSkipped ? [] : [lists.staticLights(leaf)]),
    ...(receiver.useDynamicLights ? [lists.dynamicLights(leaf) ?? []] : [])];
  for (const leaf of receiver.leaves) {
    for (const lights of passes(leaf)) {
      for (const light of lights) {
        if (gathered.length >= gatherCandidateLimit.value) return gathered;
        if (light.specialLit !== receiver.specialLit || !reachesReceiver(light, receiver.sphere) || seen.has(light.exportIndex)) continue;
        if (light.effect === sunLightEffect && !receiver.sunLightAdmitted) continue;
        seen.add(light.exportIndex);
        gathered.push(light);
      }
    }
  }
  return gathered;
}
