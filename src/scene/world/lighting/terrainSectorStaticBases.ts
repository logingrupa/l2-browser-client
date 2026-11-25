import { terrainSectorCount, terrainSectorVertexCount } from "../../../environment/model/terrainSectorLayout";
import {
  terrainLightMaskByteCount, terrainLightMaskNeedsVertexRow, terrainSectorStaticBase, type TerrainSectorLightMask,
} from "../../../environment/model/terrainStaticLight";
import type { TerrainSectorLighting, TerrainSectorLightingInputs } from "./decodeTerrainSectorLighting";
import type { TerrainStaticLightResolver } from "./terrainStaticLights";

export interface TerrainSectorStaticBases {
  readonly bgra: Uint8Array;
  readonly unresolvedReasonIndex: Int16Array;
  readonly unresolvedReasons: readonly string[];
}

export const terrainSectorStaticBaseReasons = {
  lightMaskSizeUnverifiedPrefix: "terrain-light-mask-size-unverified:",
  lightMaskBitPastSerializedMask: "terrain-light-mask-bit-past-serialized-mask",
  intensityPatchesUnverifiedPrefix: "terrain-sector-intensity-patches-unverified:",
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
  const overSized = sector.lights.find(entry => entry.visibility.length > terrainLightMaskByteCount);
  if (overSized !== undefined) return `${terrainSectorStaticBaseReasons.lightMaskSizeUnverifiedPrefix}${overSized.visibility.length}`;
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
  const resolvedMasks: TerrainSectorLightMask[] = [];
  for (const entry of sector.lights) {
    const light = resolveLight(entry.light);
    if (light.status === "resolved") { resolvedMasks.push({ light: light.value, visibility: entry.visibility }); continue; }
    for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
      if (terrainLightMaskNeedsVertexRow(entry.visibility, vertexIndex)) markUnresolved(vertexIndex, light.reason);
    }
  }
  const staticBase = terrainSectorStaticBase(resolvedMasks, sector);
  bgra.set(staticBase.bgra, vertexStart * colourChannels);
  for (const vertexIndex of staticBase.verticesLitPastSerializedMask) markUnresolved(vertexIndex, terrainSectorStaticBaseReasons.lightMaskBitPastSerializedMask);
}

export function buildTerrainSectorStaticBases(inputs: TerrainSectorLightingInputs, intensityMapCount: number, resolveLight: TerrainStaticLightResolver):
  TerrainSectorStaticBases {
  const writer = staticBaseWriter();
  for (const sector of inputs.sectors) writeSector(writer, sector, intensityMapCount, resolveLight);
  return writer.bases;
}
