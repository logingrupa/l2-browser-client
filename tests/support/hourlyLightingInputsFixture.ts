import { readFileSync } from "node:fs";
import { environmentColour, environmentLightPlane } from "../../src/environment/model/nativeEnvironmentColours";
import { untracedTransitionFields, type NativeEnvironmentBlend } from "../../src/environment/model/nativeEnvironmentManager";
import { terrainSectorCount, terrainSectorOffsetOf, terrainSectorVerticesPerAxis } from "../../src/environment/model/terrainSectorLayout";
import type { HourlyEnvironmentLighting } from "../../src/scene/world/worldTimeOfDay";
import { readDayNightLoadedTables } from "./dayNightFixtures";
import { readHourlyLightingFixtures } from "./hourlyLightingFixtures";
import { readStaticMeshLightingFixtures } from "./staticMeshLightingFixtures";
import type { TypedPayloadFixtureArray } from "./typedPayloadFixture";

interface ConverterExpectations {
  readonly staticMesh: {
    readonly mesh: { readonly vertexCount: number };
    readonly instance: { readonly actorExportIndex: number; readonly instanceExportIndex: number; readonly environmentLights: readonly { readonly light: number; readonly maskHex: string }[] };
  };
}

export const terrainMapEdge = 257;
export const probeColumn = 134, probeRow = 129;
const converterExpectationsFile = new URL("../fixtures/environment/hourly-lighting-db7-converter-expectations.json", import.meta.url);
const settledBlend: NativeEnvironmentBlend = { oldType: 0, targetType: 0, weight: 1, transitionFields: untracedTransitionFields };

const prefixStarts = (counts: readonly number[]) => counts.reduce<number[]>((starts, count) => [...starts, starts.at(-1)! + count], [0]);
const hexBytes = (hex: string) => Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));

export function readConverterExpectations(): ConverterExpectations {
  return JSON.parse(readFileSync(converterExpectationsFile, "utf8")) as ConverterExpectations;
}

export function terrainIntensityArrays(): TypedPayloadFixtureArray[] {
  const { context } = readHourlyLightingFixtures();
  const samplesPerMap = terrainMapEdge * terrainMapEdge, probeSample = probeRow * terrainMapEdge + probeColumn;
  const intensity = new Array<number>(context.tIntMapTimes.length * samplesPerMap).fill(0);
  context.tIntMapSample134x129.forEach((value, map) => { intensity[map * samplesPerMap + probeSample] = value; });
  return [
    { name: "TINT.time", type: "float32", values: context.tIntMapTimes },
    { name: "TINT.width", type: "uint32", values: [terrainMapEdge] },
    { name: "TINT.height", type: "uint32", values: [terrainMapEdge] },
    { name: "TINT.intensity", type: "uint8", values: intensity },
  ];
}

export interface TerrainSectorFixtureLight {
  readonly light: number;
  readonly maskBytes: readonly number[];
}

export interface TerrainSectorFixtureLitRow {
  readonly vertex: number;
  readonly position: readonly number[];
  readonly normal: readonly number[];
}

export interface TerrainSectorFixture {
  readonly sectorIndex: number;
  readonly lights?: readonly TerrainSectorFixtureLight[];
  readonly litRows?: readonly TerrainSectorFixtureLitRow[];
  readonly intensityPatchCount?: number;
  readonly worldBox?: readonly number[];
}

export const probeSectorIndex = 136, probeSectorVertex = 23;
const terrainSectorExportBase = 2000;
const syntheticQuadSide = 128;
const sectorQuads = terrainSectorVerticesPerAxis - 1;

function syntheticSectorWorldBox(sectorIndex: number): number[] {
  const [offsetX, offsetY] = terrainSectorOffsetOf(sectorIndex);
  const minimumX = offsetX * syntheticQuadSide, minimumY = offsetY * syntheticQuadSide;
  return [minimumX, minimumY, 0, minimumX + sectorQuads * syntheticQuadSide, minimumY + sectorQuads * syntheticQuadSide, 0];
}

export function terrainSectorLightingArrays(sectors: readonly TerrainSectorFixture[] = []): TypedPayloadFixtureArray[] {
  const bySector = new Map(sectors.map(sector => [sector.sectorIndex, sector]));
  const all = Array.from({ length: terrainSectorCount }, (_, sectorIndex): TerrainSectorFixture => bySector.get(sectorIndex) ?? { sectorIndex });
  const patchCounts = all.map(sector => sector.intensityPatchCount ?? readHourlyLightingFixtures().context.tIntMapTimes.length);
  const lights = all.flatMap(sector => sector.lights ?? []), rows = all.flatMap(sector => sector.litRows ?? []);
  return [
    { name: "TSEC.exportIndex", type: "int32", values: all.map(sector => terrainSectorExportBase + sector.sectorIndex) },
    { name: "TSEC.offset", type: "int32", values: all.flatMap(sector => [...terrainSectorOffsetOf(sector.sectorIndex)]) },
    { name: "TSEC.worldBox", type: "float32", values: all.flatMap(sector => sector.worldBox ?? syntheticSectorWorldBox(sector.sectorIndex)) },
    { name: "TSEC.lightStart", type: "uint32", values: prefixStarts(all.map(sector => sector.lights?.length ?? 0)) },
    { name: "TSEC.shadowMapStart", type: "uint32", values: prefixStarts(patchCounts) },
    { name: "TSEC.litVertexStart", type: "uint32", values: prefixStarts(all.map(sector => sector.litRows?.length ?? 0)) },
    { name: "TLIT.light", type: "int32", values: lights.map(entry => entry.light) },
    { name: "TLIT.bitStart", type: "uint32", values: prefixStarts(lights.map(entry => entry.maskBytes.length)) },
    { name: "TLIT.bits", type: "uint8", values: lights.flatMap(entry => entry.maskBytes) },
    { name: "TSHM.byteStart", type: "uint32", values: new Array<number>(patchCounts.reduce((sum, count) => sum + count, 0) + 1).fill(0) },
    { name: "TSHM.bytes", type: "uint8", values: [] },
    { name: "TSLV.vertex", type: "uint32", values: rows.map(row => row.vertex) },
    { name: "TSLV.position", type: "float32", values: rows.flatMap(row => row.position) },
    { name: "TSLV.nativeNormal", type: "float32", values: rows.flatMap(row => row.normal) },
  ];
}

export function staticMeshLightListArrays(): TypedPayloadFixtureArray[] {
  const { mesh, instance } = readConverterExpectations().staticMesh;
  const { pillar } = readStaticMeshLightingFixtures();
  const hourlyMasks = [instance.environmentLights, pillar.hourlyMasks].map(entries => entries.map(entry => hexBytes(entry.maskHex)));
  const ordinaryMasks = pillar.ordinaryMasks.map(entry => hexBytes(entry.maskHex));
  return [
    { name: "SMLL.actorExportIndex", type: "int32", values: [instance.actorExportIndex, pillar.actorExportIndex] },
    { name: "SMLL.instanceExportIndex", type: "int32", values: [instance.instanceExportIndex, pillar.instanceExportIndex] },
    { name: "SMLL.colorCount", type: "uint32", values: [mesh.vertexCount, pillar.vertexCount] },
    { name: "SMLL.sceneStart", type: "uint32", values: [0, 0, ordinaryMasks.length] },
    { name: "SMLL.environmentStart", type: "uint32", values: prefixStarts(hourlyMasks.map(masks => masks.length)) },
    { name: "SMSC.light", type: "int32", values: pillar.ordinaryMasks.map(entry => entry.light) },
    { name: "SMSC.bitStart", type: "uint32", values: prefixStarts(ordinaryMasks.map(mask => mask.length)) },
    { name: "SMSC.bits", type: "uint8", values: ordinaryMasks.flat() },
    { name: "SMEN.light", type: "int32", values: [...instance.environmentLights, ...pillar.hourlyMasks].map(entry => entry.light) },
    { name: "SMEN.bitStart", type: "uint32", values: prefixStarts(hourlyMasks.flat().map(mask => mask.length)) },
    { name: "SMEN.bits", type: "uint8", values: hourlyMasks.flat().flat() },
  ];
}

export interface StaticMeshAmbientZoneRow {
  readonly actorExportIndex: number;
  readonly zones: readonly number[];
  readonly resolved?: boolean;
  readonly ambientGlow?: number;
  readonly unlit?: boolean;
}

export function staticMeshAmbientZoneArrays(rows: readonly StaticMeshAmbientZoneRow[]): TypedPayloadFixtureArray[] {
  return [
    { name: "SMAZ.actorExportIndex", type: "int32", values: rows.map(row => row.actorExportIndex) },
    { name: "SMAZ.resolved", type: "int32", values: rows.map(row => row.resolved === false ? 0 : 1) },
    { name: "SMAZ.ambientGlow", type: "int32", values: rows.map(row => row.ambientGlow ?? 0) },
    { name: "SMAZ.unlit", type: "int32", values: rows.map(row => row.unlit === true ? 1 : 0) },
    { name: "SMAZ.zoneStart", type: "uint32", values: prefixStarts(rows.map(row => row.zones.length)) },
    { name: "SMAZ.zone", type: "int32", values: rows.flatMap(row => row.zones) },
  ];
}

export function staticMeshOrdinaryInputArrays(): TypedPayloadFixtureArray[] {
  const { fixtures } = readStaticMeshLightingFixtures();
  return [
    { name: "SMLL.ordinaryInputsResolved", type: "int32", values: [0, 1] },
    { name: "SMLL.scaleGlow", type: "float32", values: [0, 1] },
    { name: "SMLL.localToWorld", type: "float32", values: [...new Array<number>(16).fill(0), ...fixtures[0]!.matrix] },
  ];
}

export function hourlyEnvironmentAt(hour: number, blend: NativeEnvironmentBlend = settledBlend): HourlyEnvironmentLighting {
  const tables = readDayNightLoadedTables();
  return { hour,
    terrainAmbient: environmentColour(tables, blend, "TerrainAmbient", hour), terrainLight: environmentLightPlane(tables, blend, "HSVTerrainLight", hour),
    staticMeshAmbient: environmentColour(tables, blend, "StaticMeshAmbient", hour), staticMeshLight: environmentLightPlane(tables, blend, "HSVStaticMeshLight", hour),
    actorAmbient: environmentColour(tables, blend, "ActorAmbient", hour), bspAmbient: environmentColour(tables, blend, "BSPAmbient", hour) };
}
