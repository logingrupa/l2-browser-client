import { fillDirect3dLightRecord, halfColourType, type Direct3dLightRecord } from "../../../environment/model/direct3dLightRecordFill";
import { fixedFunctionPositionalDiffuseSum, inverseTransposeNormal, rowVectorTransform, type LinearRows } from "../../../environment/model/fixedFunctionVertexLighting";
import { selectHardwareLightsFromFreshCache } from "../../../environment/model/hardwareLightCache";
import { hardwareLightImportance, isSpotLightEffect, sunLightEffect } from "../../../environment/model/hardwareLightImportance";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../../environment/model/hardwareLightingEngineConstants";
import { gatherHardwareReceiverLights } from "../../../environment/model/hardwareReceiverLightGather";
import { stationaryReceiverCacheTarget } from "../../../environment/model/hardwareSunGate";
import { resolvedResult, type NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../../environment/model/nativePlane";
import type { StaticMeshHardwareReceiver, StaticMeshHardwareReceivers } from "./decodeStaticMeshHardwareReceivers";
import type { HardwarePartitionNodes } from "./hardwareDynamicLightLeaves";
import type { TileLightActorRecord } from "./lightmapRebuildActors";
import { isMovableSunLight } from "./movableSunState";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { DynamicLightCacheFlags } from "./staticMeshLightCacheGate";
import type { StagedLightingInput } from "./stagedLightingInput";
import { createWorldHardwareLightScene, permeatingLightsByLeaf, type WorldHardwareLightScene } from "./worldHardwareLightScene";
import type { ScoredWorldHardwareLight, WorldHardwareLight } from "./worldHardwareLights";

export const staticMeshHardwareGaps = {
  attenuationCache: "static-mesh-hardware-light-attenuation-cache",
  dynamicLeavesCullingOff: "static-mesh-hardware-dynamic-leaves-culling-off",
  dynamicLeavesOutdoorView: "static-mesh-hardware-dynamic-leaves-outdoor-view",
  dynamicSeedCapOrder: "static-mesh-hardware-dynamic-seed-cap-order-unresolved",
  dynamicSeedUnresolvedPrefix: "static-mesh-hardware-dynamic-seed-unresolved:",
  sunUnresolvedPrefix: "static-mesh-hardware-sun-unresolved:",
} as const;

export const staticMeshHardwareReasons = {
  receiverAbsent: "static-mesh-hardware-receiver-absent",
  receiverUnresolved: "static-mesh-hardware-receiver-unresolved",
  spotLightUnported: "static-mesh-hardware-spot-light-unported",
  zeroProfileUnresolved: "static-mesh-hardware-light-zero-profile-unresolved",
  sunNotMovableSun: "static-mesh-hardware-sun-light-not-movable-sun",
} as const;

export interface StaticMeshHardwareScene extends WorldHardwareLightScene {
  readonly receivers: StaticMeshHardwareReceivers;
}

export interface HardwareSlotReceiver {
  readonly maxLights: number;
  readonly selectedInstance: boolean;
  readonly selectedLevelOfDetail: number;
}

export type StaticMeshHardwareSlots =
  | { readonly status: "resolved"; readonly slots: readonly ScoredWorldHardwareLight[]; readonly gaps: readonly string[] }
  | { readonly status: "unresolved"; readonly reason: string };

export interface StaticMeshHardwareBake {
  readonly diffuse: Float32Array;
  readonly sunNormals: Float32Array;
}

export interface StaticMeshHardwareBakeInput {
  readonly receiver: StaticMeshHardwareReceiver;
  readonly slots: readonly ScoredWorldHardwareLight[];
  readonly nativePositions: Float32Array;
  readonly nativeNormals: Float32Array;
  readonly colourOf: (light: WorldHardwareLight) => RebuildFieldResult<NativePlane>;
}

const unselectedLevelOfDetail = -1;
const vectorComponents = 3;
const { capturedOverbrightLighting, dynamicSeedLimit, skippedLevelOfDetail, specialLitSphereRadius, staticPassDrawType } = HARDWARE_LIGHTING_ENGINE_CONSTANTS;

export function createStaticMeshHardwareScene(staged: StagedLightingInput<StaticMeshHardwareReceivers>, lightActors: readonly TileLightActorRecord[],
  partitionNodes: HardwarePartitionNodes | null): RebuildFieldResult<StaticMeshHardwareScene> {
  if (staged.status !== "staged") return { status: "unresolved", reason: staged.reason };
  const receivers = staged.value;
  const scene = createWorldHardwareLightScene(receivers, lightActors, partitionNodes);
  return scene.status === "resolved" ? resolvedResult({ ...scene.value, receivers }) : scene;
}

export function admittedHardwareSlotLights<Light extends DynamicLightCacheFlags>(selected: readonly Light[], receiver: HardwareSlotReceiver): Light[] {
  if (receiver.selectedLevelOfDetail === skippedLevelOfDetail.value) return [];
  return selected.filter(light => !receiver.selectedInstance || light.dynamicFlag || light.changedFlag);
}

export function staticMeshHardwareSlotsOf(scene: StaticMeshHardwareScene, actorExportIndex: number, selectedInstance: boolean, leafReached: (leaf: number) => boolean):
  StaticMeshHardwareSlots {
  const receiver = scene.receivers.receivers.get(actorExportIndex);
  if (receiver === undefined) return { status: "unresolved", reason: staticMeshHardwareReasons.receiverAbsent };
  if (receiver === null) return { status: "unresolved", reason: staticMeshHardwareReasons.receiverUnresolved };
  const staticLights = permeatingLightsByLeaf(scene, receiver.leaves);
  if (staticLights.status !== "resolved") return staticLights;
  const { flags } = receiver;
  const candidates = gatherHardwareReceiverLights({ sphere: receiver.sphere, leaves: Array.from(receiver.leaves), specialLit: flags.specialLit,
    useDynamicLights: flags.useDynamicLights,
    staticPassSkipped: receiver.drawType === staticPassDrawType.value && flags.static && !flags.lightChanged && selectedInstance, sunLightAdmitted: true }, {
    staticLights: leaf => staticLights.value.get(leaf)!,
    dynamicLights: leaf => leafReached(leaf) ? scene.dynamicByLeaf[leaf]! : null,
  });
  const scored = candidates.map(light => ({ ...light, score: hardwareLightImportance(light, receiver.sphere, false),
    cacheTarget: stationaryReceiverCacheTarget(light.effect, flags) }));
  const slots = admittedHardwareSlotLights(selectHardwareLightsFromFreshCache(scored, receiver.maxLights),
    { maxLights: receiver.maxLights, selectedInstance, selectedLevelOfDetail: unselectedLevelOfDetail });
  if (slots.some(light => isSpotLightEffect(light.effect))) return { status: "unresolved", reason: staticMeshHardwareReasons.spotLightUnported };
  if (slots.some(light => light.effect === sunLightEffect && !isMovableSunLight(light.actor))) {
    return { status: "unresolved", reason: staticMeshHardwareReasons.sunNotMovableSun };
  }
  const gaps = [...(slots.some(light => light.effect !== sunLightEffect) ? [staticMeshHardwareGaps.attenuationCache] : []),
    ...(scene.seededCount > dynamicSeedLimit.value ? [staticMeshHardwareGaps.dynamicSeedCapOrder] : []),
    ...scene.unresolvedSeedExports.map(exportIndex => `${staticMeshHardwareGaps.dynamicSeedUnresolvedPrefix}${exportIndex}`)];
  return { status: "resolved", slots, gaps };
}

function fillSphere(receiver: StaticMeshHardwareReceiver): NativePlane {
  const { sphere, flags } = receiver;
  return flags.specialLit && !flags.staticLighting ? [sphere[0], sphere[1], sphere[2], specialLitSphereRadius.value] : sphere;
}

const rowsOf = (matrix: Float32Array): LinearRows => [[matrix[0]!, matrix[1]!, matrix[2]!], [matrix[4]!, matrix[5]!, matrix[6]!], [matrix[8]!, matrix[9]!, matrix[10]!]];
const vectorAt = (components: Float32Array, vertex: number): NativeVector3 =>
  [components[vertex * vectorComponents]!, components[vertex * vectorComponents + 1]!, components[vertex * vectorComponents + 2]!];

export function bakeStaticMeshHardwareLighting(input: StaticMeshHardwareBakeInput): RebuildFieldResult<StaticMeshHardwareBake> {
  const records: Direct3dLightRecord[] = [];
  for (const light of input.slots) {
    if (light.effect === sunLightEffect) continue;
    const colour = input.colourOf(light);
    if (colour.status !== "resolved") return colour;
    const fill = fillDirect3dLightRecord({ ...light, colour: colour.value }, halfColourType, capturedOverbrightLighting.value, fillSphere(input.receiver));
    if (fill.status !== "filled") return { status: "unresolved", reason: staticMeshHardwareReasons.zeroProfileUnresolved };
    records.push(fill.record);
  }
  const sunAdmitted = input.slots.some(light => light.effect === sunLightEffect);
  const vertexCount = input.nativePositions.length / vectorComponents;
  const diffuse = new Float32Array(input.nativePositions.length), sunNormals = new Float32Array(input.nativePositions.length);
  if (records.length === 0 && !sunAdmitted) return resolvedResult({ diffuse, sunNormals });
  const rows = rowsOf(input.receiver.localToWorld), origin: NativeVector3 = [input.receiver.localToWorld[12]!, input.receiver.localToWorld[13]!, input.receiver.localToWorld[14]!];
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const worldNormal = inverseTransposeNormal(rows, vectorAt(input.nativeNormals, vertex));
    if (sunAdmitted) sunNormals.set(worldNormal, vertex * vectorComponents);
    if (records.length > 0) {
      diffuse.set(fixedFunctionPositionalDiffuseSum(records, rowVectorTransform(rows, origin, vectorAt(input.nativePositions, vertex)), worldNormal), vertex * vectorComponents);
    }
  }
  return resolvedResult({ diffuse, sunNormals });
}
