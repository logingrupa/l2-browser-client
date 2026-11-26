import { resolvedResult } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { dynamicLightsByLeaf, type HardwarePartitionNodes } from "./hardwareDynamicLightLeaves";
import type { TileLightActorRecord } from "./lightmapRebuildActors";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import { movableSunHardwareLights, renderLevelSeeds, resolveWorldHardwareLights, type WorldHardwareLight } from "./worldHardwareLights";

export interface PermeatingLeafLightLists {
  leafLights(leaf: number): Int32Array;
  readonly leafCount: number;
}

export interface WorldHardwareLightScene {
  readonly permeatingLights: PermeatingLeafLightLists;
  readonly lights: ReadonlyMap<number, RebuildFieldResult<WorldHardwareLight>>;
  readonly dynamicByLeaf: readonly (readonly WorldHardwareLight[])[];
  readonly movableSuns: readonly RebuildFieldResult<WorldHardwareLight>[];
  readonly seededCount: number;
  readonly unresolvedSeedExports: readonly number[];
}

export const worldHardwareLightSceneReasons = {
  partitionNodesMismatch: "static-mesh-hardware-partition-nodes-mismatch",
  partitionNodesAbsent: "static-mesh-hardware-partition-nodes-absent",
  lightRecordAbsentPrefix: "static-mesh-hardware-light-record-absent:",
} as const;

export function createWorldHardwareLightScene(permeatingLights: PermeatingLeafLightLists, lightActors: readonly TileLightActorRecord[],
  partitionNodes: HardwarePartitionNodes | null): RebuildFieldResult<WorldHardwareLightScene> {
  if (partitionNodes === null) return { status: "unresolved", reason: worldHardwareLightSceneReasons.partitionNodesAbsent };
  if (partitionNodes.leafCount !== permeatingLights.leafCount) return { status: "unresolved", reason: worldHardwareLightSceneReasons.partitionNodesMismatch };
  const lights = resolveWorldHardwareLights(lightActors);
  const seeds = renderLevelSeeds(lightActors, lights);
  const seeded = seeds.flatMap(({ light }) => light.status === "resolved" ? [light.value] : []);
  const unresolvedSeedExports = seeds.flatMap(({ actor, light }) => light.status === "resolved" ? [] : [actor.exportIndex]).sort((left, right) => left - right);
  return resolvedResult({ permeatingLights, lights, dynamicByLeaf: dynamicLightsByLeaf(partitionNodes, seeded), movableSuns: movableSunHardwareLights(lightActors, lights),
    seededCount: seeded.length, unresolvedSeedExports });
}

export function permeatingLightsByLeaf(scene: WorldHardwareLightScene, leaves: Iterable<number>): RebuildFieldResult<ReadonlyMap<number, readonly WorldHardwareLight[]>> {
  const byLeaf = new Map<number, WorldHardwareLight[]>();
  for (const leaf of leaves) {
    const lights: WorldHardwareLight[] = [];
    for (const exportIndex of scene.permeatingLights.leafLights(leaf)) {
      const light = scene.lights.get(exportIndex);
      if (light === undefined) return { status: "unresolved", reason: `${worldHardwareLightSceneReasons.lightRecordAbsentPrefix}${exportIndex}` };
      if (light.status !== "resolved") return light;
      lights.push(light.value);
    }
    byLeaf.set(leaf, lights);
  }
  return resolvedResult(byLeaf);
}
