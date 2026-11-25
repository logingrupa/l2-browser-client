import {
  terrainSectorCount, terrainSectorIndexOfOffset, terrainSectorIsEdge, terrainSectorOffsetIsValid, terrainSectorVertexCount,
} from "../../../environment/model/terrainSectorLayout";
import { terrainLightMaskCoversVertex } from "../../../environment/model/terrainStaticLight";
import type { TypedPayload } from "../../../shared/typedPayload";
import { requireLightingInput, requireLightingPrefixStarts } from "./stagedLightingInput";

export interface TerrainSectorLightEntry {
  readonly light: number;
  readonly visibility: Uint8Array;
}

export interface TerrainSectorLighting {
  readonly sectorIndex: number;
  readonly offset: readonly [x: number, y: number];
  readonly lights: readonly TerrainSectorLightEntry[];
  readonly intensityPatchCount: number;
  readonly litVertices: Uint16Array;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly serializedColours: Uint8Array;
}

export interface TerrainSectorLightingInputs {
  readonly sectors: readonly TerrainSectorLighting[];
}

export const terrainSectorLightingInputNames = [
  "TSEC.exportIndex", "TSEC.offset", "TSEC.lightStart", "TSEC.shadowMapStart", "TSEC.litVertexStart", "TLIT.light", "TLIT.bitStart", "TLIT.bits",
  "TSHM.byteStart", "TSLV.vertex", "TSLV.position", "TSLV.normal", "TSLV.serializedColour",
] as const;

const offsetComponents = 2;
const vectorComponents = 3;
const colourChannels = 4;

function decodeSectorOffsets(payload: TypedPayload, sectorCount: number): Int32Array {
  const offsets = payload.int32("TSEC.offset");
  requireLightingInput(offsets.length === sectorCount * offsetComponents, `TSEC.offset holds ${offsets.length} values for ${sectorCount} sectors.`);
  const bad = offsets.findIndex(offset => !terrainSectorOffsetIsValid(offset));
  requireLightingInput(bad === -1, `TSEC.offset[${bad}] = ${offsets[bad]} is not a seamless sector offset.`);
  return offsets;
}

function sectorLightEntries(payload: TypedPayload, sectorCount: number): (sector: number) => TerrainSectorLightEntry[] {
  const lightStart = payload.uint32("TSEC.lightStart"), light = payload.int32("TLIT.light"), bitStart = payload.uint32("TLIT.bitStart"), bits = payload.uint8("TLIT.bits");
  requireLightingPrefixStarts("TSEC.lightStart", lightStart, sectorCount, light.length);
  requireLightingPrefixStarts("TLIT.bitStart", bitStart, light.length, bits.length);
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

function maskedVertexUnion(lights: readonly TerrainSectorLightEntry[]): number[] {
  return Array.from({ length: terrainSectorVertexCount }, (_, vertexIndex) => vertexIndex)
    .filter(vertexIndex => lights.some(entry => terrainLightMaskCoversVertex(entry.visibility, vertexIndex)));
}

function sectorLitVertices(payload: TypedPayload, sectorCount: number) {
  const litVertexStart = payload.uint32("TSEC.litVertexStart"), vertex = payload.uint32("TSLV.vertex");
  const position = payload.float32("TSLV.position"), normal = payload.float32("TSLV.normal"), serializedColour = payload.uint8("TSLV.serializedColour");
  requireLightingPrefixStarts("TSEC.litVertexStart", litVertexStart, sectorCount, vertex.length);
  requireLightingInput(position.length === vertex.length * vectorComponents && normal.length === vertex.length * vectorComponents
    && serializedColour.length === vertex.length * colourChannels,
  `TSLV.position, TSLV.normal and TSLV.serializedColour hold ${position.length}, ${normal.length} and ${serializedColour.length} values for ${vertex.length} rows.`);
  const outside = vertex.findIndex(value => value >= terrainSectorVertexCount);
  requireLightingInput(outside === -1, `TSLV.vertex[${outside}] = ${vertex[outside]} is outside 0..${terrainSectorVertexCount - 1}.`);
  return (sector: number) => {
    const start = litVertexStart[sector]!, end = litVertexStart[sector + 1]!;
    return { litVertices: Uint16Array.from(vertex.subarray(start, end)), positions: position.subarray(start * vectorComponents, end * vectorComponents),
      normals: normal.subarray(start * vectorComponents, end * vectorComponents), serializedColours: serializedColour.subarray(start * colourChannels, end * colourChannels) };
  };
}

function requireSectorRows(sector: TerrainSectorLighting): void {
  const [offsetX, offsetY] = sector.offset, label = `terrain sector at (${offsetX}, ${offsetY})`;
  const rows = Array.from(sector.litVertices);
  requireLightingInput(rows.every((vertexIndex, row) => row === 0 || vertexIndex > rows[row - 1]!), `TSLV.vertex of ${label} does not ascend strictly.`);
  if (terrainSectorIsEdge(offsetX, offsetY)) {
    requireLightingInput(rows.length === 0, `edge ${label} holds ${rows.length} lit vertex rows.`);
    return;
  }
  const covered = maskedVertexUnion(sector.lights);
  requireLightingInput(covered.length === rows.length && covered.every((vertexIndex, row) => rows[row] === vertexIndex),
    `TSLV.vertex of ${label} lists ${rows.length} vertices, not the ${covered.length} its TLIT masks set.`);
}

export function decodeTerrainSectorLighting(payload: TypedPayload): TerrainSectorLightingInputs {
  const sectorCount = payload.int32("TSEC.exportIndex").length;
  requireLightingInput(sectorCount === terrainSectorCount, `TSEC.exportIndex lists ${sectorCount} sectors, not ${terrainSectorCount}.`);
  const offsets = decodeSectorOffsets(payload, sectorCount), lightsOf = sectorLightEntries(payload, sectorCount);
  const patchCountOf = sectorIntensityPatchCounts(payload, sectorCount), litVerticesOf = sectorLitVertices(payload, sectorCount);
  const sectors = new Array<TerrainSectorLighting | undefined>(terrainSectorCount);
  for (let serialized = 0; serialized < sectorCount; serialized += 1) {
    const offset = [offsets[serialized * offsetComponents]!, offsets[serialized * offsetComponents + 1]!] as const;
    const sectorIndex = terrainSectorIndexOfOffset(offset[0], offset[1]);
    requireLightingInput(sectors[sectorIndex] === undefined, `TSEC.offset (${offset[0]}, ${offset[1]}) repeats.`);
    const sector: TerrainSectorLighting = { sectorIndex, offset, lights: lightsOf(serialized), intensityPatchCount: patchCountOf(serialized), ...litVerticesOf(serialized) };
    requireSectorRows(sector);
    sectors[sectorIndex] = sector;
  }
  return { sectors: sectors as TerrainSectorLighting[] };
}
