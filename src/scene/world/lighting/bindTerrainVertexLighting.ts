import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { HOURLY_LIGHTING_CONSTANTS } from "../../../environment/model/hourlyLightingEngineConstants";
import type { BgraBytes } from "../../../environment/model/nativeColourBytes";
import { terrainRefreshThreshold } from "../../../environment/model/nativeDrawLightingStates";
import type { NativePlane } from "../../../environment/model/nativePlane";
import { terrainIntensityMapBlend, type HourlyKeyBlend, type RgbBytes } from "../../../environment/model/sampleNativeTimeTables";
import { terrainSectorVertexCount, terrainSectorVertexOfQuadCorner } from "../../../environment/model/terrainSectorLayout";
import { terrainHourlyColour, terrainIntensitySampleIndex, truncatedTerrainIntensity } from "../../../environment/model/terrainVertexLighting";
import type { HourlyEnvironmentLighting } from "../worldTimeOfDay";
import type { TerrainIntensityMaps } from "./decodeHourlyLightingInputs";
import type { TerrainSectorLightingInputs } from "./decodeTerrainSectorLighting";
import type { StagedLightingInput } from "./stagedLightingInput";
import {
  terrainMeshGroupGap, terrainSectorBoundaryColourSplitReason, writeTerrainMeshDiffuse, type KeyedTerrainMesh, type TerrainSectorGroups,
} from "./terrainMeshDiffuse";
import { terrainMeshSectorVertices } from "./terrainMeshSectorVertices";
import type { TerrainGroupLightSource } from "./terrainSectorGroupLights";
import { buildTerrainSectorStaticBases, resolvedStaticBase, type TerrainSectorStaticBases } from "./terrainSectorStaticBases";
import type { TerrainStaticLightResolver } from "./terrainStaticLights";
import {
  createTerrainVertexColourStore, terrainSectorVertexTotal, terrainVertexColourGapSource, terrainVertexColourUnbuiltReason, type TerrainVertexColourSource,
  type TerrainVertexColourStore,
} from "./terrainVertexColourSource";

export interface TerrainVertexLightingProbe {
  readonly column: number;
  readonly row: number;
  readonly intensity: number;
  readonly bgra: BgraBytes;
  readonly unresolvedReason: string | null;
}

export interface TerrainGroupLightInspection {
  readonly candidateCount: number;
  readonly boundSectorCount: number;
  readonly boundLightCount: number;
  readonly unresolvedSectors: Readonly<Record<string, readonly number[]>>;
}

export interface TerrainStaticBaseInspection {
  readonly litVertexCount: number;
  readonly litSectorCount: number;
  readonly unresolvedVertexCounts: Readonly<Record<string, number>>;
}

interface TerrainVertexLightingInspectionReadings {
  readonly rebuildCount: number;
  readonly lastRebuildHour: number | null;
  readonly heldReason: string | null;
  readonly mapTimes: readonly number[];
  readonly mapBlend: HourlyKeyBlend | null;
  readonly ambient: RgbBytes | null;
  readonly halvedAmbient: RgbBytes | null;
  readonly light: NativePlane | null;
  readonly probe: TerrainVertexLightingProbe | null;
  readonly groupLights: TerrainGroupLightInspection | null;
  readonly colourSource: { readonly revision: number; readonly resolvedVertexCount: number; readonly vertexCount: number };
  readonly colouredMeshCount: number;
  readonly colouredVertexCount: number;
  readonly meshGaps: Readonly<Record<string, number>>;
  readonly refreshThreshold: typeof terrainRefreshThreshold;
}

export type TerrainVertexLightingInspection = TerrainVertexLightingInspectionReadings
  & ({ readonly gap: string; readonly staticBase: null } | { readonly gap: null; readonly staticBase: TerrainStaticBaseInspection });

export interface TerrainVertexLightingInputs {
  readonly intensityMaps: StagedLightingInput<TerrainIntensityMaps>;
  readonly sectorLighting: StagedLightingInput<TerrainSectorLightingInputs>;
  readonly resolveLight: TerrainStaticLightResolver;
  readonly groupLights: TerrainGroupLightSource;
}

export interface TerrainVertexLightingBinding {
  readonly colourSource: TerrainVertexColourSource;
  addChunk(chunkId: string, meshes: readonly AbstractMesh[], environment: () => HourlyEnvironmentLighting): void;
  removeChunk(chunkId: string): void;
  update(lightingDirty: boolean, environment: () => HourlyEnvironmentLighting): void;
  meshColourGap(mesh: AbstractMesh): string | null;
  inspection(): TerrainVertexLightingInspection;
}

interface KeyedTerrainChunk {
  readonly keyedMeshes: readonly KeyedTerrainMesh[];
  readonly meshGaps: readonly string[];
}

interface LatchedTerrainLighting {
  readonly hour: number;
  readonly mapBlend: HourlyKeyBlend;
  readonly ambient: RgbBytes;
  readonly light: NativePlane;
  readonly intensityAtSample: (sampleIndex: number) => number;
}

interface BoundTerrainColours {
  readonly maps: TerrainIntensityMaps;
  readonly sectorLighting: TerrainSectorLightingInputs;
  readonly staticBases: TerrainSectorStaticBases;
  readonly staticBase: TerrainStaticBaseInspection;
  readonly store: TerrainVertexColourStore;
}

export const terrainProbeSample = { column: 134, row: 129, source: "DB-7 claim audit terrain sample 20_21 TerrainSector136 vertex global (134,129)" } as const;
const terrainIntensityMapsEmptyReason = "terrain-intensity-maps-empty";
const terrainIntensityMapWidthUnportedPrefix = "terrain-intensity-map-size-unported:";
const terrainMeshNotEditablePrefix = "terrain-mesh-not-editable:";
const intensityLevels = 256;
const colourChannels = 4;
const { terrainIntensityMapWidth } = HOURLY_LIGHTING_CONSTANTS;
const probeOwner = terrainSectorVertexOfQuadCorner(terrainProbeSample.column, terrainProbeSample.row, terrainProbeSample.column, terrainProbeSample.row);

function usableIntensityMaps(input: StagedLightingInput<TerrainIntensityMaps>): TerrainIntensityMaps | string {
  if (input.status === "unstaged") return input.reason;
  const { width, height, times } = input.value;
  if (width !== terrainIntensityMapWidth.value || height !== terrainIntensityMapWidth.value) return `${terrainIntensityMapWidthUnportedPrefix}${width}x${height}`;
  return times.length === 0 ? terrainIntensityMapsEmptyReason : input.value;
}

function halved(ambient: RgbBytes): RgbBytes {
  return [ambient[0] >> 1, ambient[1] >> 1, ambient[2] >> 1];
}

function staticBaseInspection(inputs: TerrainSectorLightingInputs, staticBases: TerrainSectorStaticBases): TerrainStaticBaseInspection {
  const unresolvedVertexCounts: Record<string, number> = {};
  for (const reasonIndex of staticBases.unresolvedReasonIndex) {
    if (reasonIndex === resolvedStaticBase) continue;
    const reason = staticBases.unresolvedReasons[reasonIndex]!;
    unresolvedVertexCounts[reason] = (unresolvedVertexCounts[reason] ?? 0) + 1;
  }
  const litSectors = inputs.sectors.filter(sector => sector.litVertices.length > 0);
  return { litVertexCount: litSectors.reduce((sum, sector) => sum + sector.litVertices.length, 0), litSectorCount: litSectors.length, unresolvedVertexCounts };
}

function latchTerrainLighting(maps: TerrainIntensityMaps, environment: HourlyEnvironmentLighting): { latched: LatchedTerrainLighting; hourly: BgraBytes[] } | string {
  const { terrainAmbient, terrainLight, hour } = environment;
  if (terrainAmbient.status !== "resolved") return terrainAmbient.reason;
  if (terrainLight.status !== "resolved") return terrainLight.reason;
  const hourly = Array.from({ length: intensityLevels }, (_, intensity) => terrainHourlyColour(terrainLight.value, intensity, terrainAmbient.value));
  const mapBlend = terrainIntensityMapBlend(maps.times, hour);
  const previousMap = maps.maps[mapBlend.index]!, nextMap = maps.maps[mapBlend.nextIndex]!;
  const intensityAtSample = (sampleIndex: number) => truncatedTerrainIntensity(previousMap, nextMap, sampleIndex, mapBlend.weight);
  return { latched: { hour, mapBlend, ambient: terrainAmbient.value, light: terrainLight.value, intensityAtSample }, hourly };
}

function meshColourabilityGap(firstOwners: Int32Array, ownerStarts: Int32Array, owners: Int32Array, staticBases: TerrainSectorStaticBases): string | null {
  for (let vertex = 0; vertex < firstOwners.length; vertex += 1) {
    const first = firstOwners[vertex]!;
    for (let entry = ownerStarts[vertex]!; entry < ownerStarts[vertex + 1]!; entry += 1) {
      const owner = owners[entry]!, reasonIndex = staticBases.unresolvedReasonIndex[owner]!;
      if (reasonIndex !== resolvedStaticBase) return staticBases.unresolvedReasons[reasonIndex]!;
      for (let channel = 0; channel < colourChannels; channel += 1) {
        if (staticBases.bgra[owner * colourChannels + channel] !== staticBases.bgra[first * colourChannels + channel]) return terrainSectorBoundaryColourSplitReason;
      }
    }
  }
  return null;
}

function keyTerrainMesh(mesh: AbstractMesh, staticBases: TerrainSectorStaticBases): KeyedTerrainMesh | string {
  if (!(mesh instanceof Mesh)) return `${terrainMeshNotEditablePrefix}${mesh.name}`;
  const vertexCount = mesh.getTotalVertices();
  const keyed = terrainMeshSectorVertices(mesh.name, mesh.metadata, vertexCount);
  if (keyed.status === "gap") return keyed.reason;
  const firstOwners = Int32Array.from({ length: vertexCount }, (_, vertex) => keyed.ownerSectorVertices[keyed.ownerStarts[vertex]!]!);
  const gap = meshColourabilityGap(firstOwners, keyed.ownerStarts, keyed.ownerSectorVertices, staticBases);
  return gap ?? { mesh, ownerStarts: keyed.ownerStarts, owners: keyed.ownerSectorVertices, firstOwners, colours: new Float32Array(vertexCount * colourChannels) };
}

function groupLightInspection(source: TerrainGroupLightSource, groups: TerrainSectorGroups): TerrainGroupLightInspection {
  const unresolvedSectors: Record<string, number[]> = {};
  let boundSectorCount = 0, boundLightCount = 0;
  groups.forEach((group, sectorIndex) => {
    if (group.status !== "resolved") { (unresolvedSectors[group.reason] ??= []).push(sectorIndex); return; }
    boundSectorCount += group.value.records.length > 0 ? 1 : 0;
    boundLightCount += group.value.records.length;
  });
  return { candidateCount: source.candidateCount, boundSectorCount, boundLightCount, unresolvedSectors };
}

function bindTerrainColours(inputs: TerrainVertexLightingInputs): BoundTerrainColours | string {
  const maps = usableIntensityMaps(inputs.intensityMaps);
  if (typeof maps === "string") return maps;
  if (inputs.sectorLighting.status !== "staged") return inputs.sectorLighting.reason;
  const staticBases = buildTerrainSectorStaticBases(inputs.sectorLighting.value, maps.times.length, inputs.resolveLight);
  return { maps, sectorLighting: inputs.sectorLighting.value, staticBases, staticBase: staticBaseInspection(inputs.sectorLighting.value, staticBases),
    store: createTerrainVertexColourStore(staticBases) };
}

export function bindTerrainVertexLighting(inputs: TerrainVertexLightingInputs): TerrainVertexLightingBinding {
  const bound = bindTerrainColours(inputs);
  const gap = typeof bound === "string" ? bound : null, colours = typeof bound === "string" ? null : bound;
  const colourSource = typeof bound === "string" ? terrainVertexColourGapSource(bound) : bound.store.source;
  const colourInputs = typeof bound === "string" ? { gap: bound, staticBase: null } : { gap: null, staticBase: bound.staticBase };
  const chunks = new Map<string, KeyedTerrainChunk>();
  const meshStates = new WeakMap<AbstractMesh, KeyedTerrainMesh | string>();
  const meshGroupGaps = new WeakMap<KeyedTerrainMesh, string | null>();
  let latched: LatchedTerrainLighting | null = null, heldReason: string | null = null, rebuildCount = 0, groups: TerrainSectorGroups = [];
  const writeMeshColours = (keyed: KeyedTerrainMesh, finalBgra: Uint8Array) => {
    const groupGap = terrainMeshGroupGap(keyed, groups);
    meshGroupGaps.set(keyed, groupGap);
    if (groupGap === null) writeTerrainMeshDiffuse(keyed, finalBgra, groups);
  };
  const rebuild = (environment: HourlyEnvironmentLighting) => {
    if (colours === null) return;
    const latchedNow = latchTerrainLighting(colours.maps, environment);
    if (typeof latchedNow === "string") { heldReason = latchedNow; colours.store.holdUnbuilt(latchedNow); return; }
    latched = latchedNow.latched;
    heldReason = null;
    rebuildCount += 1;
    colours.store.rebuild(latchedNow.hourly, latched.intensityAtSample);
    groups = colours.sectorLighting.sectors.map(sector => inputs.groupLights.sectorGroup(sector.worldBox));
    for (const chunk of chunks.values()) for (const keyed of chunk.keyedMeshes) writeMeshColours(keyed, colours.store.finalBgra);
  };
  const colouredMeshesOf = () => [...chunks.values()].flatMap(chunk => chunk.keyedMeshes).filter(keyed => meshGroupGaps.get(keyed) === null);
  const meshGapCounts = () => {
    const counts: Record<string, number> = {};
    for (const chunk of chunks.values()) {
      const groupGaps = chunk.keyedMeshes.flatMap(keyed => meshGroupGaps.get(keyed) ?? []);
      for (const reason of [...chunk.meshGaps, ...groupGaps]) counts[reason] = (counts[reason] ?? 0) + 1;
    }
    return counts;
  };
  const probe = (): TerrainVertexLightingProbe | null => {
    if (colours === null || latched === null) return null;
    const intensity = latched.intensityAtSample(terrainIntensitySampleIndex(terrainProbeSample.column, terrainProbeSample.row));
    const start = (probeOwner.sectorIndex * terrainSectorVertexCount + probeOwner.vertexIndex) * colourChannels;
    const bgra = colours.store.finalBgra;
    const colour = colourSource.vertexColourAt(probeOwner.sectorIndex, probeOwner.vertexIndex);
    return { column: terrainProbeSample.column, row: terrainProbeSample.row, intensity, bgra: [bgra[start]!, bgra[start + 1]!, bgra[start + 2]!, bgra[start + 3]!],
      unresolvedReason: colour.status === "resolved" ? null : colour.reason };
  };
  return {
    colourSource,
    addChunk(chunkId, meshes, environment) {
      if (colours === null || chunks.has(chunkId)) return;
      const keyedMeshes: KeyedTerrainMesh[] = [], meshGaps: string[] = [];
      for (const mesh of meshes) {
        const keyed = keyTerrainMesh(mesh, colours.staticBases);
        meshStates.set(mesh, keyed);
        if (typeof keyed === "string") meshGaps.push(keyed);
        else keyedMeshes.push(keyed);
      }
      chunks.set(chunkId, { keyedMeshes, meshGaps });
      if (latched === null) rebuild(environment());
      else for (const keyed of keyedMeshes) writeMeshColours(keyed, colours.store.finalBgra);
    },
    removeChunk(chunkId) { chunks.delete(chunkId); },
    update(lightingDirty, environment) {
      if (colours !== null && (latched === null || lightingDirty)) rebuild(environment());
    },
    meshColourGap(mesh) {
      if (gap !== null) return gap;
      const state = meshStates.get(mesh);
      if (state === undefined) return terrainVertexColourUnbuiltReason;
      if (typeof state === "string") return state;
      return latched === null ? heldReason ?? terrainVertexColourUnbuiltReason : meshGroupGaps.get(state) ?? null;
    },
    inspection() {
      const colouredMeshes = colouredMeshesOf();
      return { ...colourInputs, rebuildCount, lastRebuildHour: latched?.hour ?? null, heldReason, mapTimes: colours?.maps.times ?? [], mapBlend: latched?.mapBlend ?? null,
        ambient: latched?.ambient ?? null, halvedAmbient: latched === null ? null : halved(latched.ambient), light: latched?.light ?? null, probe: probe(),
        groupLights: latched === null ? null : groupLightInspection(inputs.groupLights, groups),
        colourSource: { revision: colourSource.revision, resolvedVertexCount: colours?.store.resolvedVertexCount() ?? 0, vertexCount: terrainSectorVertexTotal },
        colouredMeshCount: colouredMeshes.length, colouredVertexCount: colouredMeshes.reduce((sum, keyed) => sum + keyed.firstOwners.length, 0),
        meshGaps: meshGapCounts(), refreshThreshold: terrainRefreshThreshold };
    },
  };
}
