import { terrainSectorCount, terrainSectorIsEdge, terrainSectorVertexCount } from "../../../environment/model/terrainSectorLayout";
import {
  terrainLightMaskByteCount, terrainLightMaskCoversVertex, terrainSectorStaticBaseBgra, terrainStaticLightInitialColour, type TerrainSectorLightMask,
} from "../../../environment/model/terrainStaticLight";
import type { TerrainSectorLighting, TerrainSectorLightingInputs } from "./decodeTerrainSectorLighting";
import { nullLightReference } from "./staticMeshLightCacheGate";
import type { TerrainStaticLightResolver } from "./terrainStaticLights";

export interface TerrainSectorStaticBases {
  readonly bgra: Uint8Array;
  readonly unresolvedReasonIndex: Int16Array;
  readonly unresolvedReasons: readonly string[];
}

export const terrainSectorStaticBaseReasons = {
  edgeSectorLightMaskUnverified: "terrain-edge-sector-light-mask-unverified",
  lightMaskSizeUnverifiedPrefix: "terrain-light-mask-size-unverified:",
  intensityPatchesUnverifiedPrefix: "terrain-sector-intensity-patches-unverified:",
  baseDiffersFromSerializedCache: "terrain-static-base-differs-from-serialized-cache",
} as const;

export const resolvedStaticBase = -1;
const colourChannels = 4;

interface StaticBaseWriter {
  readonly bases: TerrainSectorStaticBases;
  reasonIndexOf(reason: string): number;
}

function staticBaseWriter(): StaticBaseWriter {
  const reasons: string[] = [];
  const bases = { bgra: new Uint8Array(terrainSectorCount * terrainSectorVertexCount * colourChannels),
    unresolvedReasonIndex: new Int16Array(terrainSectorCount * terrainSectorVertexCount).fill(resolvedStaticBase), unresolvedReasons: reasons };
  return { bases, reasonIndexOf: reason => {
    const known = reasons.indexOf(reason);
    if (known !== -1) return known;
    reasons.push(reason);
    return reasons.length - 1;
  } };
}

function sectorWideReason(sector: TerrainSectorLighting, intensityMapCount: number): string | null {
  const [offsetX, offsetY] = sector.offset;
  if (terrainSectorIsEdge(offsetX, offsetY)) {
    if (sector.lights.some(entry => entry.visibility.some(byte => byte !== 0))) return terrainSectorStaticBaseReasons.edgeSectorLightMaskUnverified;
  } else {
    const wrongSize = sector.lights.find(entry => entry.visibility.length !== terrainLightMaskByteCount);
    if (wrongSize !== undefined) return `${terrainSectorStaticBaseReasons.lightMaskSizeUnverifiedPrefix}${wrongSize.visibility.length}`;
  }
  if (sector.intensityPatchCount !== intensityMapCount) return `${terrainSectorStaticBaseReasons.intensityPatchesUnverifiedPrefix}${sector.intensityPatchCount}`;
  return null;
}

function writeSector(writer: StaticBaseWriter, sector: TerrainSectorLighting, intensityMapCount: number, resolveLight: TerrainStaticLightResolver): void {
  const { bgra, unresolvedReasonIndex } = writer.bases;
  const vertexStart = sector.sectorIndex * terrainSectorVertexCount;
  const markUnresolved = (vertexIndex: number, reason: string) => {
    if (unresolvedReasonIndex[vertexStart + vertexIndex] === resolvedStaticBase) unresolvedReasonIndex[vertexStart + vertexIndex] = writer.reasonIndexOf(reason);
  };
  const sectorReason = sectorWideReason(sector, intensityMapCount);
  if (sectorReason !== null) {
    for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) markUnresolved(vertexIndex, sectorReason);
    return;
  }
  if (terrainSectorIsEdge(sector.offset[0], sector.offset[1])) {
    for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) bgra.set(terrainStaticLightInitialColour, (vertexStart + vertexIndex) * colourChannels);
    return;
  }
  const resolvedMasks: TerrainSectorLightMask[] = [];
  for (const entry of sector.lights) {
    if (entry.light === nullLightReference) continue;
    const light = resolveLight(entry.light);
    if (light.status === "resolved") { resolvedMasks.push({ light: light.value, visibility: entry.visibility }); continue; }
    for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
      if (terrainLightMaskCoversVertex(entry.visibility, vertexIndex)) markUnresolved(vertexIndex, light.reason);
    }
  }
  const sectorBases = terrainSectorStaticBaseBgra(resolvedMasks, sector);
  bgra.set(sectorBases, vertexStart * colourChannels);
  sector.litVertices.forEach((vertexIndex, row) => {
    const computed = sectorBases.subarray(vertexIndex * colourChannels, (vertexIndex + 1) * colourChannels);
    const serialized = sector.serializedColours.subarray(row * colourChannels, (row + 1) * colourChannels);
    if (computed.some((channel, position) => channel !== serialized[position])) markUnresolved(vertexIndex, terrainSectorStaticBaseReasons.baseDiffersFromSerializedCache);
  });
}

export function buildTerrainSectorStaticBases(inputs: TerrainSectorLightingInputs, intensityMapCount: number, resolveLight: TerrainStaticLightResolver):
  TerrainSectorStaticBases {
  const writer = staticBaseWriter();
  for (const sector of inputs.sectors) writeSector(writer, sector, intensityMapCount, resolveLight);
  return writer.bases;
}
