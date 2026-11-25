import {
  terrainSectorCount, terrainSectorIndexOfOffset, terrainSectorOffsetIsValid, terrainSectorVertexCount,
} from "../../../environment/model/terrainSectorLayout";
import type { TerrainSectorWorldBox } from "../../../environment/model/terrainSectorGroupLights";
import { terrainLightMaskNeedsVertexRow } from "../../../environment/model/terrainStaticLight";
import type { TypedPayload } from "../../../shared/typedPayload";
import { requireLightingInput, requireLightingPrefixStarts } from "./stagedLightingInput";

export interface TerrainSectorLightEntry {
  readonly light: number;
  readonly visibility: Uint8Array;
}

export interface TerrainSectorLighting {
  readonly sectorIndex: number;
  readonly offset: readonly [x: number, y: number];
  readonly worldBox: TerrainSectorWorldBox;
  readonly lights: readonly TerrainSectorLightEntry[];
  readonly intensityPatchCount: number;
  readonly litVertices: Uint16Array;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
}

export interface TerrainSectorLightingInputs {
  readonly sectors: readonly TerrainSectorLighting[];
}

export const terrainSectorLightingInputNames = [
  "TSEC.exportIndex", "TSEC.offset", "TSEC.worldBox", "TSEC.lightStart", "TSEC.shadowMapStart", "TSEC.litVertexStart", "TLIT.light", "TLIT.bitStart", "TLIT.bits",
  "TSHM.byteStart", "TSLV.vertex", "TSLV.position", "TSLV.nativeNormal",
] as const;

const offsetComponents = 2;
const vectorComponents = 3;
const worldBoxComponents = 6;

function decodeSectorOffsets(payload: TypedPayload, sectorCount: number): Int32Array {
  const offsets = payload.int32("TSEC.offset");
  requireLightingInput(offsets.length === sectorCount * offsetComponents, `TSEC.offset holds ${offsets.length} values for ${sectorCount} sectors.`);
  const bad = offsets.findIndex(offset => !terrainSectorOffsetIsValid(offset));
  requireLightingInput(bad === -1, `TSEC.offset[${bad}] = ${offsets[bad]} is not a seamless sector offset.`);
  return offsets;
}

function sectorWorldBoxes(payload: TypedPayload, sectorCount: number): (sector: number) => TerrainSectorWorldBox {
  const boxes = payload.float32("TSEC.worldBox");
  requireLightingInput(boxes.length === sectorCount * worldBoxComponents, `TSEC.worldBox holds ${boxes.length} values for ${sectorCount} sectors.`);
  for (let sector = 0; sector < sectorCount; sector += 1) {
    for (let axis = 0; axis < vectorComponents; axis += 1) {
      const minimum = boxes[sector * worldBoxComponents + axis]!, maximum = boxes[sector * worldBoxComponents + vectorComponents + axis]!;
      requireLightingInput(minimum <= maximum, `TSEC.worldBox of serialized sector ${sector} holds minimum ${minimum} above maximum ${maximum} on axis ${axis}.`);
    }
  }
  return sector => {
    const start = sector * worldBoxComponents;
    return { min: [boxes[start]!, boxes[start + 1]!, boxes[start + 2]!], max: [boxes[start + 3]!, boxes[start + 4]!, boxes[start + 5]!] };
  };
}

function sectorLightEntries(payload: TypedPayload, sectorCount: number): (sector: number) => TerrainSectorLightEntry[] {
  const lightStart = payload.uint32("TSEC.lightStart"), light = payload.int32("TLIT.light"), bitStart = payload.uint32("TLIT.bitStart"), bits = payload.uint8("TLIT.bits");
  requireLightingPrefixStarts("TSEC.lightStart", lightStart, sectorCount, light.length);
  requireLightingPrefixStarts("TLIT.bitStart", bitStart, light.length, bits.length);
  const nonExport = light.findIndex(reference => reference <= 0);
  requireLightingInput(nonExport === -1, `TLIT.light[${nonExport}] = ${light[nonExport]} is not a map export, which the converter drops and counts.`);
  return sector => Array.from({ length: lightStart[sector + 1]! - lightStart[sector]! }, (_, position) => {
    const entry = lightStart[sector]! + position;
    return { light: light[entry]!, visibility: bits.subarray(bitStart[entry]!, bitStart[entry + 1]!) };
  });
}

function sectorIntensityPatchCounts(payload: TypedPayload, sectorCount: number): (sector: number) => number {
  const shadowMapStart = payload.uint32("TSEC.shadowMapStart"), patchCount = payload.uint32("TSHM.byteStart").length - 1;
  requireLightingPrefixStarts("TSEC.shadowMapStart", shadowMapStart, sectorCount, patchCount);
  return sector => shadowMapStart[sector + 1]! - shadowMapStart[sector]!;
}

function rowNeedingVertices(lights: readonly TerrainSectorLightEntry[]): number[] {
  return Array.from({ length: terrainSectorVertexCount }, (_, vertexIndex) => vertexIndex)
    .filter(vertexIndex => lights.some(entry => terrainLightMaskNeedsVertexRow(entry.visibility, vertexIndex)));
}

function sectorLitVertices(payload: TypedPayload, sectorCount: number) {
  const litVertexStart = payload.uint32("TSEC.litVertexStart"), vertex = payload.uint32("TSLV.vertex");
  const position = payload.float32("TSLV.position"), normal = payload.float32("TSLV.nativeNormal");
  requireLightingPrefixStarts("TSEC.litVertexStart", litVertexStart, sectorCount, vertex.length);
  requireLightingInput(position.length === vertex.length * vectorComponents && normal.length === vertex.length * vectorComponents,
    `TSLV.position and TSLV.nativeNormal hold ${position.length} and ${normal.length} values for ${vertex.length} rows.`);
  const outside = vertex.findIndex(value => value >= terrainSectorVertexCount);
  requireLightingInput(outside === -1, `TSLV.vertex[${outside}] = ${vertex[outside]} is outside 0..${terrainSectorVertexCount - 1}.`);
  return (sector: number) => {
    const start = litVertexStart[sector]!, end = litVertexStart[sector + 1]!;
    return { litVertices: Uint16Array.from(vertex.subarray(start, end)), positions: position.subarray(start * vectorComponents, end * vectorComponents),
      normals: normal.subarray(start * vectorComponents, end * vectorComponents) };
  };
}

function requireSectorRows(sector: TerrainSectorLighting): void {
  const [offsetX, offsetY] = sector.offset, label = `terrain sector at (${offsetX}, ${offsetY})`;
  const rows = Array.from(sector.litVertices);
  requireLightingInput(rows.every((vertexIndex, row) => row === 0 || vertexIndex > rows[row - 1]!), `TSLV.vertex of ${label} does not ascend strictly.`);
  const needed = rowNeedingVertices(sector.lights);
  requireLightingInput(needed.length === rows.length && needed.every((vertexIndex, row) => rows[row] === vertexIndex),
    `TSLV.vertex of ${label} lists ${rows.length} vertices, not the ${needed.length} its TLIT masks set or leave past their serialized bits.`);
}

export function decodeTerrainSectorLighting(payload: TypedPayload): TerrainSectorLightingInputs {
  const sectorCount = payload.int32("TSEC.exportIndex").length;
  requireLightingInput(sectorCount === terrainSectorCount, `TSEC.exportIndex lists ${sectorCount} sectors, not ${terrainSectorCount}.`);
  const offsets = decodeSectorOffsets(payload, sectorCount), worldBoxOf = sectorWorldBoxes(payload, sectorCount), lightsOf = sectorLightEntries(payload, sectorCount);
  const patchCountOf = sectorIntensityPatchCounts(payload, sectorCount), litVerticesOf = sectorLitVertices(payload, sectorCount);
  const sectors = new Array<TerrainSectorLighting | undefined>(terrainSectorCount);
  for (let serialized = 0; serialized < sectorCount; serialized += 1) {
    const offset = [offsets[serialized * offsetComponents]!, offsets[serialized * offsetComponents + 1]!] as const;
    const sectorIndex = terrainSectorIndexOfOffset(offset[0], offset[1]);
    requireLightingInput(sectors[sectorIndex] === undefined, `TSEC.offset (${offset[0]}, ${offset[1]}) repeats.`);
    const sector: TerrainSectorLighting = { sectorIndex, offset, worldBox: worldBoxOf(serialized), lights: lightsOf(serialized), intensityPatchCount: patchCountOf(serialized), ...litVerticesOf(serialized) };
    requireSectorRows(sector);
    sectors[sectorIndex] = sector;
  }
  return { sectors: sectors as TerrainSectorLighting[] };
}
