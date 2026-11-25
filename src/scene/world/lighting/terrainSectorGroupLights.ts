import { fillDirect3dLightRecord, terrainColourType, type Direct3dLightRecord } from "../../../environment/model/direct3dLightRecordFill";
import { resolvedResult } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { worldLightRadius } from "../../../environment/model/lightmapRebuild/worldLightRadius";
import type { NativePlane } from "../../../environment/model/nativePlane";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "../../../environment/model/staticMeshHardwareLightingEngineConstants";
import { TERRAIN_GROUP_LIGHTING_CONSTANTS } from "../../../environment/model/terrainGroupLightingEngineConstants";
import {
  selectTerrainSectorGroupLights, terrainGroupLightPassesSectorGates, terrainGroupLightReachesSector, type TerrainGroupLightCandidate, type TerrainGroupLightReach,
  type TerrainSectorWorldBox,
} from "../../../environment/model/terrainSectorGroupLights";
import type { LightActorColourEnvironment } from "./lightActorColour";
import type { TileLightActorRecord } from "./lightmapRebuildActors";
import {
  allFieldsResolved, readBooleanField, readByteField, readNumberField, readVectorField, type RebuildFieldOwner, type RebuildFieldResult,
} from "./rebuildFieldReaders";
import { isSeededDynamicLight, resolveStaticMeshHardwareLights, staticMeshHardwareLightColour, type StaticMeshHardwareLight } from "./staticMeshHardwareLights";

export interface TerrainGroupLight extends StaticMeshHardwareLight, TerrainGroupLightCandidate {}

export type TerrainGroupCandidate =
  | { readonly status: "resolved"; readonly value: TerrainGroupLight }
  | { readonly status: "unresolved"; readonly reason: string; readonly reach: TerrainGroupLightReach | null };

export interface TerrainSectorGroup {
  readonly lightExports: readonly number[];
  readonly records: readonly Direct3dLightRecord[];
}

export interface TerrainGroupLightSource {
  readonly candidateCount: number;
  sectorGroup(worldBox: TerrainSectorWorldBox): RebuildFieldResult<TerrainSectorGroup>;
}

export const terrainGroupLightReasons = {
  sunDynamicBoundsUnwritten: "terrain-group-light-sun-dynamic-bounds-unwritten",
  actorOrderUnresolved: "terrain-group-light-actor-order-unresolved",
  zeroProfileUnresolved: "terrain-group-light-zero-profile-unresolved",
} as const;

const emitterLightClass = "Engine.EmitterLight";
const emitterLightTypeField = "EmitterLightType";
const { capturedOverbrightLighting, dynamicSeedLimit, sunLightEffect } = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;
const { groupSlotLimit, ordinaryLightClassByte, receiverSphere } = TERRAIN_GROUP_LIGHTING_CONSTANTS;
const emptyGroup: TerrainSectorGroup = Object.freeze({ lightExports: [], records: [] });

function groupLightOwner(actor: TileLightActorRecord): RebuildFieldOwner {
  return { fields: actor.fields, reasonPrefix: "terrain-group-light", label: `light ${actor.object}` };
}

function isEmitterLightRecord(actor: TileLightActorRecord): boolean {
  return actor.actorClass === emitterLightClass || actor.fields.has(emitterLightTypeField);
}

function lightClassByte(actor: TileLightActorRecord, owner: RebuildFieldOwner): RebuildFieldResult<number> {
  return isEmitterLightRecord(actor) ? readByteField(owner, emitterLightTypeField) : resolvedResult(ordinaryLightClassByte.value);
}

function authoredReach(actor: TileLightActorRecord): TerrainGroupLightReach | null {
  const owner = groupLightOwner(actor);
  const placement = allFieldsResolved({ effect: readByteField(owner, "LightEffect"), position: readVectorField(owner, "Location"),
    lightRadius: readNumberField(owner, "LightRadius") });
  if (placement.status !== "resolved" || placement.value.effect === sunLightEffect.value) return null;
  return { position: placement.value.position, radius: worldLightRadius(placement.value.lightRadius) };
}

function unresolvedCandidate(actor: TileLightActorRecord, reason: string): TerrainGroupCandidate {
  return { status: "unresolved", reason, reach: authoredReach(actor) };
}

function seededLight(actor: TileLightActorRecord, light: RebuildFieldResult<StaticMeshHardwareLight>): RebuildFieldResult<StaticMeshHardwareLight> | null {
  const isStatic = readBooleanField(groupLightOwner(actor), "bStatic");
  if (isStatic.status !== "resolved") return isStatic;
  if (isStatic.value) return null;
  return light.status !== "resolved" || isSeededDynamicLight(light.value) ? light : null;
}

function groupCandidateOf(actor: TileLightActorRecord, light: RebuildFieldResult<StaticMeshHardwareLight>): TerrainGroupCandidate | null {
  if (light.status !== "resolved") return unresolvedCandidate(actor, light.reason);
  const owner = groupLightOwner(actor);
  const gates = allFieldsResolved({ timeLight: readBooleanField(owner, "bTimeLight"), classByte: lightClassByte(actor, owner) });
  if (gates.status !== "resolved") return unresolvedCandidate(actor, gates.reason);
  const groupLight: TerrainGroupLight = { ...light.value, ...gates.value };
  if (!terrainGroupLightPassesSectorGates(groupLight)) return null;
  return groupLight.effect === sunLightEffect.value ? unresolvedCandidate(actor, terrainGroupLightReasons.sunDynamicBoundsUnwritten) : resolvedResult(groupLight);
}

export function gatherTerrainGroupLights(actors: readonly TileLightActorRecord[]): readonly TerrainGroupCandidate[] {
  const lights = resolveStaticMeshHardwareLights(actors);
  const seeded = actors.flatMap(actor => {
    const light = seededLight(actor, lights.get(actor.exportIndex)!);
    return light === null ? [] : [{ actor, light }];
  });
  if (seeded.length > dynamicSeedLimit.value) return [{ status: "unresolved", reason: terrainGroupLightReasons.actorOrderUnresolved, reach: null }];
  return seeded.flatMap(({ actor, light }) => {
    const candidate = groupCandidateOf(actor, light);
    return candidate === null ? [] : [candidate];
  });
}

export function terrainSectorGroup(candidates: readonly TerrainGroupCandidate[], worldBox: TerrainSectorWorldBox,
  colourOf: (light: TerrainGroupLight) => RebuildFieldResult<NativePlane>): RebuildFieldResult<TerrainSectorGroup> {
  const resolved: TerrainGroupLight[] = [];
  for (const candidate of candidates) {
    if (candidate.status === "resolved") { resolved.push(candidate.value); continue; }
    if (candidate.reach === null || terrainGroupLightReachesSector(candidate.reach, worldBox)) return { status: "unresolved", reason: candidate.reason };
  }
  const selection = selectTerrainSectorGroupLights(resolved, worldBox);
  if (selection.reachingCount > groupSlotLimit.value) return { status: "unresolved", reason: terrainGroupLightReasons.actorOrderUnresolved };
  if (selection.lights.length === 0) return resolvedResult(emptyGroup);
  const records: Direct3dLightRecord[] = [];
  for (const light of selection.lights) {
    const colour = colourOf(light);
    if (colour.status !== "resolved") return colour;
    const fill = fillDirect3dLightRecord({ ...light, colour: colour.value }, terrainColourType.value, capturedOverbrightLighting.value, receiverSphere.value);
    if (fill.status !== "filled") return { status: "unresolved", reason: terrainGroupLightReasons.zeroProfileUnresolved };
    records.push(fill.record);
  }
  return resolvedResult({ lightExports: selection.lights.map(light => light.exportIndex), records });
}

export function terrainGroupLightSource(actors: readonly TileLightActorRecord[], levelBrightness: RebuildFieldResult<number>,
  environment: () => LightActorColourEnvironment): TerrainGroupLightSource {
  const candidates = gatherTerrainGroupLights(actors);
  const colourOf = (light: TerrainGroupLight): RebuildFieldResult<NativePlane> => levelBrightness.status === "resolved"
    ? staticMeshHardwareLightColour(light, levelBrightness.value, environment()) : levelBrightness;
  return { candidateCount: candidates.length, sectorGroup: worldBox => terrainSectorGroup(candidates, worldBox, colourOf) };
}
