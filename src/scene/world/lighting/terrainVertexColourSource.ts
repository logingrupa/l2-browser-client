import type { BgraBytes, RgbaBytes } from "../../../environment/model/nativeColourBytes";
import { terrainSectorCount, terrainSectorOffsetOf, terrainSectorVertexCount, terrainSectorVerticesPerAxis } from "../../../environment/model/terrainSectorLayout";
import { terrainIntensitySampleIndex, terrainVertexColour, truncatedTerrainIntensity } from "../../../environment/model/terrainVertexLighting";
import { resolvedStaticBase, type TerrainSectorStaticBases } from "./terrainSectorStaticBases";

export type Rgba8 = RgbaBytes;
export type TerrainVertexColour = { status: "resolved"; rgba: Rgba8 } | { status: "unresolved"; reason: string };
export type TerrainSectorColourStatus = { status: "resolved" } | { status: "unresolved"; reason: string; unresolvedVertexCount: number };

export interface TerrainVertexColourSource {
  vertexColourAt(sectorIndex: number, vertexIndex: number): TerrainVertexColour;
  sectorColourStatus(sectorIndex: number): TerrainSectorColourStatus;
  readonly revision: number;
}

export interface TerrainIntensityBlend {
  readonly previousMap: Uint8Array;
  readonly nextMap: Uint8Array;
  readonly weight: number;
}

export interface TerrainVertexColourStore {
  readonly source: TerrainVertexColourSource;
  readonly finalBgra: Uint8Array;
  rebuild(hourlyByIntensity: readonly BgraBytes[], blend: TerrainIntensityBlend): boolean;
  advanceRevision(): void;
  holdUnbuilt(reason: string): void;
  resolvedVertexCount(): number;
}

export const terrainVertexColourUnbuiltReason = "terrain-vertex-colour-unbuilt";
export const terrainSectorVertexTotal = terrainSectorCount * terrainSectorVertexCount;
export const terrainIntensityLevels = 256;
const colourChannels = 4;
const unsampledIntensity = -1;
const resolvedSector: TerrainSectorColourStatus = Object.freeze({ status: "resolved" });
const reasonSeparator = ", ";

function requireSectorVertex(sectorIndex: number, vertexIndex: number): void {
  if (!Number.isInteger(sectorIndex) || sectorIndex < 0 || sectorIndex >= terrainSectorCount) {
    throw new RangeError(`Terrain sector index ${sectorIndex} is outside 0..${terrainSectorCount - 1}.`);
  }
  if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= terrainSectorVertexCount) {
    throw new RangeError(`Terrain sector vertex index ${vertexIndex} is outside 0..${terrainSectorVertexCount - 1}.`);
  }
}

function sectorSampleIndices(): Int32Array {
  const samples = new Int32Array(terrainSectorVertexTotal);
  for (let sectorIndex = 0; sectorIndex < terrainSectorCount; sectorIndex += 1) {
    const [offsetX, offsetY] = terrainSectorOffsetOf(sectorIndex);
    for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
      samples[sectorIndex * terrainSectorVertexCount + vertexIndex] = terrainIntensitySampleIndex(offsetX + vertexIndex % terrainSectorVerticesPerAxis,
        offsetY + Math.floor(vertexIndex / terrainSectorVerticesPerAxis));
    }
  }
  return samples;
}

function unresolvedColour(reason: string): TerrainVertexColour {
  return Object.freeze({ status: "unresolved", reason });
}

function sectorStatusOf(colours: readonly TerrainVertexColour[], sectorIndex: number): TerrainSectorColourStatus {
  const reasons: string[] = [];
  let unresolvedVertexCount = 0;
  for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
    const colour = colours[sectorIndex * terrainSectorVertexCount + vertexIndex]!;
    if (colour.status === "resolved") continue;
    unresolvedVertexCount += 1;
    if (!reasons.includes(colour.reason)) reasons.push(colour.reason);
  }
  return unresolvedVertexCount === 0 ? resolvedSector : Object.freeze({ status: "unresolved", reason: reasons.join(reasonSeparator), unresolvedVertexCount });
}

function sameBytes(left: Uint8Array, start: number, right: BgraBytes): boolean {
  return left[start] === right[0] && left[start + 1] === right[1] && left[start + 2] === right[2] && left[start + 3] === right[3];
}

function staticResolvedVertexCount(staticBases: TerrainSectorStaticBases): number {
  let count = 0;
  for (const reasonIndex of staticBases.unresolvedReasonIndex) if (reasonIndex === resolvedStaticBase) count += 1;
  return count;
}

export function createTerrainVertexColourStore(staticBases: TerrainSectorStaticBases): TerrainVertexColourStore {
  const samples = sectorSampleIndices();
  const finalBgra = new Uint8Array(terrainSectorVertexTotal * colourChannels);
  const vertexIntensities = new Int16Array(terrainSectorVertexTotal).fill(unsampledIntensity);
  const hourlyBytes = new Uint8Array(terrainIntensityLevels * colourChannels);
  const hourlyEntryChanged = new Uint8Array(terrainIntensityLevels);
  const staticBaseScratch: [number, number, number, number] = [0, 0, 0, 0];
  const staticReasonColours = staticBases.unresolvedReasons.map(unresolvedColour);
  const colours = new Array<TerrainVertexColour>(terrainSectorVertexTotal);
  const sectorStatuses = new Array<TerrainSectorColourStatus>(terrainSectorCount);
  const pool = new Map<number, TerrainVertexColour>();
  let revision = 0, resolvedCount = 0, built = false, unbuiltReason = terrainVertexColourUnbuiltReason;
  const fillUnbuilt = (reason: string) => {
    unbuiltReason = reason;
    colours.fill(unresolvedColour(reason));
    sectorStatuses.fill(Object.freeze({ status: "unresolved", reason, unresolvedVertexCount: terrainSectorVertexCount }));
  };
  const latchHourlyBytes = (hourlyByIntensity: readonly BgraBytes[]) => {
    for (let intensity = 0; intensity < terrainIntensityLevels; intensity += 1) {
      const entry = hourlyByIntensity[intensity]!, start = intensity * colourChannels;
      hourlyEntryChanged[intensity] = sameBytes(hourlyBytes, start, entry) ? 0 : 1;
      hourlyBytes.set(entry, start);
    }
  };
  const pooledColour = (final: BgraBytes) => {
    const key = ((final[3] << 24) | (final[2] << 16) | (final[1] << 8) | final[0]) >>> 0;
    let colour = pool.get(key);
    if (colour === undefined) {
      colour = Object.freeze({ status: "resolved", rgba: Object.freeze([final[2], final[1], final[0], final[3]] as const) });
      pool.set(key, colour);
    }
    return colour;
  };
  fillUnbuilt(terrainVertexColourUnbuiltReason);
  const source: TerrainVertexColourSource = {
    vertexColourAt(sectorIndex, vertexIndex) {
      requireSectorVertex(sectorIndex, vertexIndex);
      return colours[sectorIndex * terrainSectorVertexCount + vertexIndex]!;
    },
    sectorColourStatus(sectorIndex) {
      requireSectorVertex(sectorIndex, 0);
      return sectorStatuses[sectorIndex]!;
    },
    get revision() { return revision; },
  };
  return {
    source, finalBgra,
    rebuild(hourlyByIntensity, blend) {
      latchHourlyBytes(hourlyByIntensity);
      pool.clear();
      let coloursChanged = !built;
      for (let vertex = 0; vertex < terrainSectorVertexTotal; vertex += 1) {
        const intensity = truncatedTerrainIntensity(blend.previousMap, blend.nextMap, samples[vertex]!, blend.weight);
        if (built && intensity === vertexIntensities[vertex] && hourlyEntryChanged[intensity] === 0) continue;
        vertexIntensities[vertex] = intensity;
        const start = vertex * colourChannels;
        for (let channel = 0; channel < colourChannels; channel += 1) staticBaseScratch[channel] = staticBases.bgra[start + channel]!;
        const final = terrainVertexColour(staticBaseScratch, hourlyByIntensity[intensity]!);
        if (built && sameBytes(finalBgra, start, final)) continue;
        finalBgra.set(final, start);
        coloursChanged = true;
        const reasonIndex = staticBases.unresolvedReasonIndex[vertex]!;
        colours[vertex] = reasonIndex === resolvedStaticBase ? pooledColour(final) : staticReasonColours[reasonIndex]!;
      }
      if (!built) {
        for (let sectorIndex = 0; sectorIndex < terrainSectorCount; sectorIndex += 1) sectorStatuses[sectorIndex] = sectorStatusOf(colours, sectorIndex);
        resolvedCount = staticResolvedVertexCount(staticBases);
        built = true;
      }
      return coloursChanged;
    },
    advanceRevision() { revision += 1; },
    holdUnbuilt(reason) {
      if (!built && reason !== unbuiltReason) fillUnbuilt(reason);
    },
    resolvedVertexCount: () => resolvedCount,
  };
}

export function terrainVertexColourGapSource(reason: string): TerrainVertexColourSource {
  const colour = unresolvedColour(reason);
  const sectorStatus: TerrainSectorColourStatus = Object.freeze({ status: "unresolved", reason, unresolvedVertexCount: terrainSectorVertexCount });
  return {
    vertexColourAt(sectorIndex, vertexIndex) {
      requireSectorVertex(sectorIndex, vertexIndex);
      return colour;
    },
    sectorColourStatus(sectorIndex) {
      requireSectorVertex(sectorIndex, 0);
      return sectorStatus;
    },
    revision: 0,
  };
}
