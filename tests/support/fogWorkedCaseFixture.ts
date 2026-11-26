import { readFileSync } from "node:fs";
import { parseNativeTimeTables } from "../../src/environment/parseNativeTimeTables";
import type { EnvironmentFogRanges } from "../../src/materials/ue2/model/fog";
import type { TileVisibilityFrame } from "../../src/scene/world/bspVisibility/core/tileVisibilityFrame";
import { zoneSetOf } from "../../src/scene/world/bspVisibility/core/zoneSet";
import { decodeTileLightingRecords, readTileLightingRecordsDocument, type TileLightingRecords } from "../../src/scene/world/lighting/tileLightingRecords";
import { timeTablesDocument } from "./worldTimeOfDayFixture";

export type FogWorkedCaseTile = "15_22" | "20_21";

interface FogWorkedCaseZoneRecord {
  readonly zoneIndex: number;
  readonly actor: string | null;
  distanceFog: { field: string; provenance: string; value: unknown }[];
}

interface FogWorkedCaseFieldRecord {
  readonly field: string;
  readonly value: unknown;
  readonly provenance: string;
  readonly declaringClass: string | null;
}

interface FogWorkedCaseTileRecords {
  readonly fogInfos: { readonly exportIndex: number; readonly levelActorSlot: number | null; readonly object: string;
    readonly fields: readonly FogWorkedCaseFieldRecord[] }[];
  readonly zones: FogWorkedCaseZoneRecord[];
}

const fixturePath = new URL("../fixtures/fog/fog-worked-cases.json", import.meta.url);
const lightingRulesPath = new URL("../../recipes/world/lighting-rules.json", import.meta.url);
const spawnedDefaultPriorityRule = "spawned-default-physics-volume-priority";
const physicsVolumeFogFieldNames = ["bDistanceFog", "DistanceFogColor", "DistanceFogStart", "DistanceFogEnd", "bUseDistanceFogColor", "bL2WaterVolume"] as const;
const waterVolumeClassFields = { bDistanceFog: true, DistanceFogColor: { R: 32, G: 64, B: 128, A: 64 }, DistanceFogStart: 8, DistanceFogEnd: 2000,
  bUseDistanceFogColor: null, bL2WaterVolume: true, Priority: null, bDeleteMe: null, bCollideActors: true, bBlockNonZeroExtentTraces: true, CollisionRadius: 22,
  CollisionHeight: 22 } as const;

export type PhysicsVolumeFieldValues = Readonly<Record<string, unknown>>;
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { readonly environmentFog: { readonly setup: unknown };
  readonly tiles: Record<FogWorkedCaseTile, FogWorkedCaseTileRecords> };

export function fogWorkedCaseTileRecords(tile: FogWorkedCaseTile): FogWorkedCaseTileRecords {
  return structuredClone(fixture.tiles[tile]);
}

export function fogWorkedCaseFogInfoFieldRecord(tile: FogWorkedCaseTile, exportIndex: number, fieldName: string): FogWorkedCaseFieldRecord {
  const field = fixture.tiles[tile].fogInfos.find(fogInfo => fogInfo.exportIndex === exportIndex)?.fields.find(entry => entry.field === fieldName);
  if (field === undefined) throw new Error(`The worked-case fixture has no ${tile} fog info ${exportIndex} field ${fieldName}.`);
  return structuredClone(field);
}

export function fogWorkedCaseFogInfoField(tile: FogWorkedCaseTile, exportIndex: number, fieldName: string): unknown {
  return fogWorkedCaseFogInfoFieldRecord(tile, exportIndex, fieldName).value;
}

export function fogWorkedCaseLevelActorSlot(tile: FogWorkedCaseTile, exportIndex: number): number | null {
  const fogInfo = fixture.tiles[tile].fogInfos.find(entry => entry.exportIndex === exportIndex);
  if (fogInfo === undefined) throw new Error(`The worked-case fixture has no ${tile} fog info ${exportIndex}.`);
  return fogInfo.levelActorSlot;
}

export function convertedEnvironmentFogRanges(): EnvironmentFogRanges {
  const document = timeTablesDocument();
  const parsed = parseNativeTimeTables({ ...document, setup: { ...document.setup, fog: fixture.environmentFog.setup } });
  if (parsed.status !== "complete") throw new Error(`The converted Env.int fog setup is incomplete: ${parsed.unresolved.join(", ")}.`);
  return parsed.timeTables.fogRanges;
}

const physicsVolumeField = (field: string, value: unknown) =>
  ({ declaringClass: "Engine.PhysicsVolume", field, provenance: value === null ? "ue-zero" : "class-default", value });

export interface PhysicsVolumeVolsJoin {
  readonly decision: string;
  readonly nodeCount: number;
  readonly octreeBox: readonly number[] | null;
}

export function physicsVolumeRecord(exportIndex: number, object: string, fieldValues: PhysicsVolumeFieldValues = {}, levelActorSlot: number | null = exportIndex,
  vols: PhysicsVolumeVolsJoin | null = null) {
  const values: PhysicsVolumeFieldValues = { ...waterVolumeClassFields, Location: { X: 0, Y: 0, Z: 0 }, Brush: { class: "Object", object: `${object}.Brush` }, ...fieldValues };
  return { exportIndex, object, actorClass: "Gameplay.WaterVolume", baseClass: "Engine.PhysicsVolume", zone: null, levelActorSlot, vols,
    fields: Object.entries(values).map(([field, value]) => physicsVolumeField(field, value)) };
}

export function levelInfoRecord(physicsVolumeObject: string | null) {
  return { exportIndex: 1, object: "20_20.LevelInfo0", actorClass: "Engine.LevelInfo", baseClass: "Engine.LevelInfo", zone: null,
    fields: [{ declaringClass: "Engine.LevelInfo", field: "PhysicsVolume", provenance: physicsVolumeObject === null ? "ue-zero" : "authored",
      value: physicsVolumeObject === null ? null : { class: "Object", object: physicsVolumeObject } }] };
}

export function spawnedDefaultPhysicsVolumeRecord() {
  const rules = JSON.parse(readFileSync(lightingRulesPath, "utf8")) as { readonly rows: readonly { readonly id: string; readonly value: unknown }[] };
  const priority = rules.rows.find(row => row.id === spawnedDefaultPriorityRule)!.value;
  return { fields: physicsVolumeFogFieldNames.map(field => ({ declaringClass: "Engine.PhysicsVolume", field, provenance: "ue-zero", value: null })),
    priority: { value: priority, rule: spawnedDefaultPriorityRule } };
}

export function decodedFogWorkedCaseRecords(tileRecords: FogWorkedCaseTileRecords): TileLightingRecords {
  const document = { schemaVersion: 4, kind: "native-tile-lighting-records", fogInfos: tileRecords.fogInfos, zones: tileRecords.zones, physicsVolumes: [],
    levelInfos: [levelInfoRecord(null)], spawnedDefaultPhysicsVolume: spawnedDefaultPhysicsVolumeRecord() };
  return decodeTileLightingRecords(readTileLightingRecordsDocument(new TextEncoder().encode(JSON.stringify(document))));
}

export function zoneIndexOfActor(tileRecords: FogWorkedCaseTileRecords, actor: string): number {
  const zone = tileRecords.zones.find(record => record.actor === actor);
  if (zone === undefined) throw new Error(`The worked-case fixture has no zone of ${actor}.`);
  return zone.zoneIndex;
}

export function frameInZone(cameraZone: number): TileVisibilityFrame {
  return { culling: false, cameraLeaf: 0, cameraZone, outdoorView: false, visibleZones: zoneSetOf(cameraZone < 0 ? 0 : cameraZone), visibleZoneCount: 1, openedPortalCount: 0,
    sharedSkyTriggerNode: -1, sharedSkyOtherZoneCandidates: 0, sectionVisible: new Uint8Array(0), rangeVisible: new Uint8Array(0), memberVisible: new Uint8Array(0), leafReached: null, terrainVisible: true, translucentOrder: new Map() };
}
