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
import { sameNumberLists } from "./sameNumberLists";
import { isSeededDynamicLight, resolveStaticMeshHardwareLights, staticMeshHardwareLightColour, type StaticMeshHardwareLight } from "./staticMeshHardwareLights";

export interface TerrainGroupLight extends StaticMeshHardwareLight, TerrainGroupLightCandidate {}

export const terrainGroupLightNotes = {
  sunDynamicBoundsUnwritten: "terrain-group-light-sun-dynamic-bounds-unwritten",
} as const;

export type TerrainGroupLightNote = typeof terrainGroupLightNotes[keyof typeof terrainGroupLightNotes];

export type TerrainGroupCandidate =
  | { readonly status: "resolved"; readonly value: TerrainGroupLight }
  | { readonly status: "unresolved"; readonly reason: string; readonly reach: TerrainGroupLightReach | null }
  | { readonly status: "noted"; readonly note: TerrainGroupLightNote };

export interface TerrainSectorGroup {
  readonly lightExports: readonly number[];
  readonly records: readonly Direct3dLightRecord[];
}

export type TerrainSectorGroups = readonly RebuildFieldResult<TerrainSectorGroup>[];

export type TerrainSectorGroupNotes = readonly (readonly TerrainGroupLightNote[])[];

export interface TerrainGroupLightSource {
  readonly candidateCount: number;
  bindSectors(worldBoxes: readonly TerrainSectorWorldBox[]): TerrainSectorGroupRefresh;
}

export const terrainGroupLightReasons = {
  actorOrderUnresolved: "terrain-group-light-actor-order-unresolved",
  zeroProfileUnresolved: "terrain-group-light-zero-profile-unresolved",
} as const;

const emitterLightClass = "Engine.EmitterLight";
const emitterLightTypeField = "EmitterLightType";
const { capturedOverbrightLighting, dynamicSeedLimit, sunLightEffect } = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;
const { groupSlotLimit, ordinaryLightClassByte, receiverSphere } = TERRAIN_GROUP_LIGHTING_CONSTANTS;
const emptyGroup: TerrainSectorGroup = Object.freeze({ lightExports: [], records: [] });
const unchangedGroups: TerrainSectorGroupChanges = Object.freeze({ recordsChanged: false, resolutionChanged: false });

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
  return groupLight.effect === sunLightEffect.value ? { status: "noted", note: terrainGroupLightNotes.sunDynamicBoundsUnwritten } : resolvedResult(groupLight);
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

type TerrainGroupLightColourOf = (light: TerrainGroupLight) => RebuildFieldResult<NativePlane>;

interface TerrainSectorBoundSelection {
  readonly lightExports: readonly number[];
  readonly lights: readonly TerrainGroupLight[];
}

interface TerrainGroupLightFill {
  readonly colour: RebuildFieldResult<NativePlane>;
  readonly record: RebuildFieldResult<Direct3dLightRecord>;
}

export interface TerrainSectorGroupChanges {
  readonly recordsChanged: boolean;
  readonly resolutionChanged: boolean;
}

export interface TerrainSectorGroupBinding {
  readonly groups: TerrainSectorGroups;
  readonly sectorNotes: TerrainSectorGroupNotes;
  refresh(colourOf: TerrainGroupLightColourOf): TerrainSectorGroupChanges;
}

export interface TerrainSectorGroupRefresh {
  readonly groups: TerrainSectorGroups;
  readonly sectorNotes: TerrainSectorGroupNotes;
  refresh(): TerrainSectorGroupChanges;
}

function terrainSectorBoundSelection(candidates: readonly TerrainGroupCandidate[], worldBox: TerrainSectorWorldBox): RebuildFieldResult<TerrainSectorBoundSelection> {
  const resolved: TerrainGroupLight[] = [];
  for (const candidate of candidates) {
    if (candidate.status === "resolved") { resolved.push(candidate.value); continue; }
    if (candidate.status === "noted") continue;
    if (candidate.reach === null || terrainGroupLightReachesSector(candidate.reach, worldBox)) return { status: "unresolved", reason: candidate.reason };
  }
  const selection = selectTerrainSectorGroupLights(resolved, worldBox);
  if (selection.reachingCount > groupSlotLimit.value) return { status: "unresolved", reason: terrainGroupLightReasons.actorOrderUnresolved };
  return resolvedResult({ lightExports: selection.lights.map(light => light.exportIndex), lights: selection.lights });
}

function groupLightRecord(light: TerrainGroupLight, colour: RebuildFieldResult<NativePlane>): RebuildFieldResult<Direct3dLightRecord> {
  if (colour.status !== "resolved") return colour;
  const fill = fillDirect3dLightRecord({ ...light, colour: colour.value }, terrainColourType.value, capturedOverbrightLighting.value, receiverSphere.value);
  return fill.status === "filled" ? resolvedResult(fill.record) : { status: "unresolved", reason: terrainGroupLightReasons.zeroProfileUnresolved };
}

function sameColourResult(first: RebuildFieldResult<NativePlane>, second: RebuildFieldResult<NativePlane>): boolean {
  if (first.status !== "resolved") return second.status !== "resolved" && first.reason === second.reason;
  if (second.status !== "resolved") return false;
  return sameNumberLists(first.value, second.value);
}

function filledSectorGroup(selection: TerrainSectorBoundSelection, fills: ReadonlyMap<TerrainGroupLight, TerrainGroupLightFill>): RebuildFieldResult<TerrainSectorGroup> {
  const records: Direct3dLightRecord[] = [];
  for (const light of selection.lights) {
    const { record } = fills.get(light)!;
    if (record.status !== "resolved") return record;
    records.push(record.value);
  }
  return resolvedResult({ lightExports: selection.lightExports, records });
}

function sameGroupResolution(previous: RebuildFieldResult<TerrainSectorGroup>, next: RebuildFieldResult<TerrainSectorGroup>): boolean {
  if (previous.status !== "resolved") return next.status !== "resolved" && previous.reason === next.reason;
  return next.status === "resolved";
}

function selectsChangedLight(selection: TerrainSectorBoundSelection, changedLights: ReadonlySet<TerrainGroupLight>): boolean {
  for (const light of selection.lights) if (changedLights.has(light)) return true;
  return false;
}

export function bindTerrainSectorGroups(candidates: readonly TerrainGroupCandidate[], worldBoxes: readonly TerrainSectorWorldBox[]): TerrainSectorGroupBinding {
  const selections = worldBoxes.map(worldBox => terrainSectorBoundSelection(candidates, worldBox));
  const notes = [...new Set(candidates.flatMap(candidate => candidate.status === "noted" ? [candidate.note] : []))];
  const boundLights = [...new Set(selections.flatMap(selection => selection.status === "resolved" ? selection.value.lights : []))];
  const fills = new Map<TerrainGroupLight, TerrainGroupLightFill>();
  const changedLights = new Set<TerrainGroupLight>();
  const groups: RebuildFieldResult<TerrainSectorGroup>[] = [];
  let refreshed = false;
  return {
    groups,
    sectorNotes: worldBoxes.map(() => notes),
    refresh(colourOf) {
      changedLights.clear();
      for (const light of boundLights) {
        const colour = colourOf(light), previous = fills.get(light);
        if (previous !== undefined && sameColourResult(previous.colour, colour)) continue;
        fills.set(light, { colour, record: groupLightRecord(light, colour) });
        changedLights.add(light);
      }
      const firstRefresh = !refreshed;
      if (!firstRefresh && changedLights.size === 0) return unchangedGroups;
      refreshed = true;
      let resolutionChanged = firstRefresh;
      for (let sectorIndex = 0; sectorIndex < selections.length; sectorIndex += 1) {
        const selection = selections[sectorIndex]!;
        if (selection.status !== "resolved") { if (firstRefresh) groups[sectorIndex] = selection; continue; }
        if (selection.value.lights.length === 0) { if (firstRefresh) groups[sectorIndex] = resolvedResult(emptyGroup); continue; }
        if (!firstRefresh && !selectsChangedLight(selection.value, changedLights)) continue;
        const group = filledSectorGroup(selection.value, fills);
        resolutionChanged ||= !sameGroupResolution(groups[sectorIndex]!, group);
        groups[sectorIndex] = group;
      }
      return { recordsChanged: true, resolutionChanged };
    },
  };
}

export function terrainGroupLightSource(actors: readonly TileLightActorRecord[], levelBrightness: RebuildFieldResult<number>,
  environment: () => LightActorColourEnvironment): TerrainGroupLightSource {
  const candidates = gatherTerrainGroupLights(actors);
  let refreshEnvironment: LightActorColourEnvironment | null = null;
  const colourOf: TerrainGroupLightColourOf = light => {
    if (levelBrightness.status !== "resolved") return levelBrightness;
    refreshEnvironment ??= environment();
    return staticMeshHardwareLightColour(light, levelBrightness.value, refreshEnvironment);
  };
  return {
    candidateCount: candidates.length,
    bindSectors(worldBoxes) {
      const binding = bindTerrainSectorGroups(candidates, worldBoxes);
      return { groups: binding.groups, sectorNotes: binding.sectorNotes, refresh() {
        refreshEnvironment = null;
        return binding.refresh(colourOf);
      } };
    },
  };
}
