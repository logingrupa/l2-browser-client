import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import { TERRAIN_GROUP_LIGHTING_CONSTANTS } from "./terrainGroupLightingEngineConstants";

export interface TerrainSectorWorldBox {
  readonly min: NativeVector3;
  readonly max: NativeVector3;
}

export interface TerrainGroupLightGates {
  readonly dynamicFlag: boolean;
  readonly changedFlag: boolean;
  readonly timeLight: boolean;
  readonly classByte: number;
}

export interface TerrainGroupLightReach {
  readonly position: NativeVector3;
  readonly radius: number;
}

export interface TerrainGroupLightCandidate extends TerrainGroupLightGates, TerrainGroupLightReach {}

export interface TerrainSectorGroupSelection<Light> {
  readonly lights: readonly Light[];
  readonly reachingCount: number;
}

const f32 = Math.fround;
const { acceptedLightClassBytes, groupSlotLimit } = TERRAIN_GROUP_LIGHTING_CONSTANTS;

export function expandTerrainSectorWorldBox(box: TerrainSectorWorldBox, radius: number): TerrainSectorWorldBox {
  const shifted = (corner: NativeVector3, delta: number): NativeVector3 => [f32(corner[0] + delta), f32(corner[1] + delta), f32(corner[2] + delta)];
  return { min: shifted(box.min, -radius), max: shifted(box.max, radius) };
}

export function terrainGroupLightPassesSectorGates(light: TerrainGroupLightGates): boolean {
  return (light.dynamicFlag || light.changedFlag) && !light.timeLight && (acceptedLightClassBytes.value as readonly number[]).includes(light.classByte);
}

export function terrainGroupLightReachesSector(light: TerrainGroupLightReach, box: TerrainSectorWorldBox): boolean {
  const expanded = expandTerrainSectorWorldBox(box, light.radius);
  return light.position.every((component, axis) => expanded.min[axis]! <= component && component <= expanded.max[axis]!);
}

export function selectTerrainSectorGroupLights<Light extends TerrainGroupLightCandidate>(candidates: readonly Light[], box: TerrainSectorWorldBox):
  TerrainSectorGroupSelection<Light> {
  const reaching = candidates.filter(candidate => terrainGroupLightPassesSectorGates(candidate) && terrainGroupLightReachesSector(candidate, box));
  return { lights: reaching.slice(0, groupSlotLimit.value), reachingCount: reaching.length };
}
