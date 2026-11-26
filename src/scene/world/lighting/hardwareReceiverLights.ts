import { hardwareLightImportance, sunLightEffect } from "../../../environment/model/hardwareLightImportance";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../../environment/model/hardwareLightingEngineConstants";
import { gatherHardwareReceiverLights, type HardwareGatherReceiver } from "../../../environment/model/hardwareReceiverLightGather";
import { stationaryReceiverCacheTarget, type StationarySunGateReceiver } from "../../../environment/model/hardwareSunGate";
import type { NativePlane } from "../../../environment/model/nativePlane";
import type { DynamicLightLeafSet } from "./hardwareDynamicLightLeaves";
import { isMovableSunLight } from "./movableSunState";
import type { WorldHardwareLightScene } from "./worldHardwareLightScene";
import type { ScoredWorldHardwareLight, WorldHardwareLight } from "./worldHardwareLights";

export const hardwareReceiverLightGaps = {
  dynamicLeavesCullingOff: "static-mesh-hardware-dynamic-leaves-culling-off",
  dynamicLeavesOutdoorView: "static-mesh-hardware-dynamic-leaves-outdoor-view",
  dynamicSeedCapOrder: "static-mesh-hardware-dynamic-seed-cap-order-unresolved",
  dynamicSeedUnresolvedPrefix: "static-mesh-hardware-dynamic-seed-unresolved:",
} as const;

export interface HardwareReceiverLightLists {
  readonly staticLights: ReadonlyMap<number, readonly WorldHardwareLight[]>;
  dynamicLeafReached(leaf: number): boolean;
}

const { dynamicSeedLimit } = HARDWARE_LIGHTING_ENGINE_CONSTANTS;

export function hardwareLightSceneSeedGaps(scene: WorldHardwareLightScene): readonly string[] {
  return [...(scene.seededCount > dynamicSeedLimit.value ? [hardwareReceiverLightGaps.dynamicSeedCapOrder] : []),
    ...scene.unresolvedSeedExports.map(exportIndex => `${hardwareReceiverLightGaps.dynamicSeedUnresolvedPrefix}${exportIndex}`)];
}

export function dynamicLeafSetGaps(leafSet: DynamicLightLeafSet): readonly string[] {
  if (leafSet === "visibility-walk") return [];
  return [leafSet === "every-leaf-outdoor-view" ? hardwareReceiverLightGaps.dynamicLeavesOutdoorView : hardwareReceiverLightGaps.dynamicLeavesCullingOff];
}

export function scoreHardwareReceiverLight(light: WorldHardwareLight, sphere: NativePlane, sunGate: StationarySunGateReceiver): ScoredWorldHardwareLight {
  return { ...light, score: hardwareLightImportance(light, sphere, false), cacheTarget: stationaryReceiverCacheTarget(light.effect, sunGate) };
}

export function scoredHardwareReceiverLights(scene: WorldHardwareLightScene, receiver: HardwareGatherReceiver, sunGate: StationarySunGateReceiver,
  lists: HardwareReceiverLightLists): ScoredWorldHardwareLight[] {
  return gatherHardwareReceiverLights(receiver, {
    staticLights: leaf => lists.staticLights.get(leaf)!,
    dynamicLights: leaf => lists.dynamicLeafReached(leaf) ? scene.dynamicByLeaf[leaf]! : null,
  }).map(light => scoreHardwareReceiverLight(light, receiver.sphere, sunGate));
}

export function isUnmovableSunLight(light: WorldHardwareLight): boolean {
  return light.effect === sunLightEffect && !isMovableSunLight(light.actor);
}
