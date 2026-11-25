import { fillDirect3dLightRecord, halfColourType, type Direct3dLightRecord } from "../../../environment/model/direct3dLightRecordFill";
import { fixedFunctionPositionalDiffuseSum, inverseTransposeNormal, rowVectorTransform, type LinearRows } from "../../../environment/model/fixedFunctionVertexLighting";
import { resolvedResult, type NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../../environment/model/nativePlane";
import { gatherStaticMeshHardwareLights } from "../../../environment/model/staticMeshHardwareLightGather";
import { isSpotLightEffect, staticMeshHardwareLightImportance, sunLightEffect } from "../../../environment/model/staticMeshHardwareLightImportance";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "../../../environment/model/staticMeshHardwareLightingEngineConstants";
import { admittedHardwareSlotLights, selectStaticMeshHardwareLights } from "../../../environment/model/staticMeshHardwareLightSelection";
import { stationaryReceiverCacheTarget } from "../../../environment/model/staticMeshHardwareSunGate";
import type { StaticMeshHardwareReceiver, StaticMeshHardwareReceivers } from "./decodeStaticMeshHardwareReceivers";
import type { TileLightActorRecord } from "./lightmapRebuildActors";
import { isMovableSunLight } from "./movableSunState";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { StagedLightingInput } from "./stagedLightingInput";
import { dynamicLightsByLeaf, type HardwarePartitionNodes } from "./staticMeshHardwareDynamicLightLeaves";
import {
  movableSunHardwareLights, renderLevelSeeds, resolveStaticMeshHardwareLights, type ScoredStaticMeshHardwareLight, type StaticMeshHardwareLight,
} from "./staticMeshHardwareLights";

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
  partitionNodesMismatch: "static-mesh-hardware-partition-nodes-mismatch",
  partitionNodesAbsent: "static-mesh-hardware-partition-nodes-absent",
  lightRecordAbsentPrefix: "static-mesh-hardware-light-record-absent:",
  spotLightUnported: "static-mesh-hardware-spot-light-unported",
  zeroProfileUnresolved: "static-mesh-hardware-light-zero-profile-unresolved",
  sunNotMovableSun: "static-mesh-hardware-sun-light-not-movable-sun",
} as const;

export interface StaticMeshHardwareScene {
  readonly receivers: StaticMeshHardwareReceivers;
  readonly lights: ReadonlyMap<number, RebuildFieldResult<StaticMeshHardwareLight>>;
  readonly dynamicByLeaf: readonly (readonly StaticMeshHardwareLight[])[];
  readonly movableSuns: readonly RebuildFieldResult<StaticMeshHardwareLight>[];
  readonly seededCount: number;
  readonly unresolvedSeedExports: readonly number[];
}

export type StaticMeshHardwareSlots =
  | { readonly status: "resolved"; readonly slots: readonly ScoredStaticMeshHardwareLight[]; readonly gaps: readonly string[] }
  | { readonly status: "unresolved"; readonly reason: string };

export interface StaticMeshHardwareBake {
  readonly diffuse: Float32Array;
  readonly sunNormals: Float32Array;
}

export interface StaticMeshHardwareBakeInput {
  readonly receiver: StaticMeshHardwareReceiver;
  readonly slots: readonly ScoredStaticMeshHardwareLight[];
  readonly nativePositions: Float32Array;
  readonly nativeNormals: Float32Array;
  readonly colourOf: (light: StaticMeshHardwareLight) => RebuildFieldResult<NativePlane>;
}

const unselectedLevelOfDetail = -1;
const vectorComponents = 3;
const { capturedOverbrightLighting, dynamicSeedLimit, specialLitSphereRadius, staticPassDrawType } = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;

export function createStaticMeshHardwareScene(staged: StagedLightingInput<StaticMeshHardwareReceivers>, lightActors: readonly TileLightActorRecord[],
  partitionNodes: HardwarePartitionNodes | null): RebuildFieldResult<StaticMeshHardwareScene> {
  if (staged.status !== "staged") return { status: "unresolved", reason: staged.reason };
  if (partitionNodes === null) return { status: "unresolved", reason: staticMeshHardwareReasons.partitionNodesAbsent };
  const receivers = staged.value;
  if (partitionNodes.leafCount !== receivers.leafCount) return { status: "unresolved", reason: staticMeshHardwareReasons.partitionNodesMismatch };
  const lights = resolveStaticMeshHardwareLights(lightActors);
  const seeds = renderLevelSeeds(lightActors, lights);
  const seeded = seeds.flatMap(({ light }) => light.status === "resolved" ? [light.value] : []);
  const unresolvedSeedExports = seeds.flatMap(({ actor, light }) => light.status === "resolved" ? [] : [actor.exportIndex]).sort((left, right) => left - right);
  return resolvedResult({ receivers, lights, dynamicByLeaf: dynamicLightsByLeaf(partitionNodes, seeded), movableSuns: movableSunHardwareLights(lightActors, lights),
    seededCount: seeded.length, unresolvedSeedExports });
}

function staticLeafLights(scene: StaticMeshHardwareScene, leaves: Int32Array): RebuildFieldResult<ReadonlyMap<number, readonly StaticMeshHardwareLight[]>> {
  const byLeaf = new Map<number, StaticMeshHardwareLight[]>();
  for (const leaf of leaves) {
    const lights: StaticMeshHardwareLight[] = [];
    for (const exportIndex of scene.receivers.leafLights(leaf)) {
      const light = scene.lights.get(exportIndex);
      if (light === undefined) return { status: "unresolved", reason: `${staticMeshHardwareReasons.lightRecordAbsentPrefix}${exportIndex}` };
      if (light.status !== "resolved") return light;
      lights.push(light.value);
    }
    byLeaf.set(leaf, lights);
  }
  return resolvedResult(byLeaf);
}

export function staticMeshHardwareSlotsOf(scene: StaticMeshHardwareScene, actorExportIndex: number, selectedInstance: boolean, leafReached: (leaf: number) => boolean):
  StaticMeshHardwareSlots {
  const receiver = scene.receivers.receivers.get(actorExportIndex);
  if (receiver === undefined) return { status: "unresolved", reason: staticMeshHardwareReasons.receiverAbsent };
  if (receiver === null) return { status: "unresolved", reason: staticMeshHardwareReasons.receiverUnresolved };
  const staticLights = staticLeafLights(scene, receiver.leaves);
  if (staticLights.status !== "resolved") return staticLights;
  const { flags } = receiver;
  const candidates = gatherStaticMeshHardwareLights({ sphere: receiver.sphere, leaves: Array.from(receiver.leaves), specialLit: flags.specialLit,
    useDynamicLights: flags.useDynamicLights,
    staticPassSkipped: receiver.drawType === staticPassDrawType.value && flags.static && !flags.lightChanged && selectedInstance }, {
    staticLights: leaf => staticLights.value.get(leaf)!,
    dynamicLights: leaf => leafReached(leaf) ? scene.dynamicByLeaf[leaf]! : null,
  });
  const scored = candidates.map(light => ({ ...light, score: staticMeshHardwareLightImportance(light, receiver.sphere, false),
    cacheTarget: stationaryReceiverCacheTarget(light.effect, flags) }));
  const slots = admittedHardwareSlotLights(selectStaticMeshHardwareLights(scored, receiver.maxLights),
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
