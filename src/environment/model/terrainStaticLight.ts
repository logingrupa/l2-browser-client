import { HOURLY_LIGHTING_CONSTANTS } from "./hourlyLightingEngineConstants";
import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import { fColorFromPlane, saturatingAddBgra, type BgraBytes } from "./nativeColourBytes";
import { scalePlane, type NativePlane } from "./nativePlane";
import { staticMeshLightSampleIntensity, type StaticMeshLightSampler } from "./staticMeshOrdinaryLighting";
import { terrainSectorVertexCount } from "./terrainSectorLayout";

export interface TerrainStaticPointLight {
  readonly colour: NativePlane;
  readonly sampler: Extract<StaticMeshLightSampler, { effect: "point" }>;
}

export interface TerrainSectorLightMask {
  readonly light: TerrainStaticPointLight;
  readonly visibility: Uint8Array;
}

export interface TerrainSectorLitVertices {
  readonly litVertices: Uint16Array;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
}

const { terrainStaticLightScale } = HOURLY_LIGHTING_CONSTANTS;
const bitsPerMaskByte = 8;
const vectorComponents = 3;
const bgraChannels = 4;
const absentRow = -1;

export const terrainLightMaskByteCount = Math.ceil(terrainSectorVertexCount / bitsPerMaskByte);
export const terrainStaticLightInitialColour: BgraBytes = [0, 0, 0, 255];

export function terrainLightMaskCoversVertex(visibility: Uint8Array, vertexIndex: number): boolean {
  return (visibility[Math.floor(vertexIndex / bitsPerMaskByte)]! & (1 << (vertexIndex % bitsPerMaskByte))) !== 0;
}

export function terrainStaticLightContribution(colour: NativePlane, intensity: number): BgraBytes {
  return fColorFromPlane(scalePlane(scalePlane(colour, intensity), terrainStaticLightScale.value));
}

export function terrainVertexStaticBase(lights: readonly TerrainStaticPointLight[], position: NativeVector3, normal: NativeVector3): BgraBytes {
  const sample = { worldPosition: position, worldNormal: normal };
  return lights.reduce((colour, light) => saturatingAddBgra(colour,
    terrainStaticLightContribution(light.colour, staticMeshLightSampleIntensity(light.sampler, sample))), terrainStaticLightInitialColour);
}

function requireSectorLightMasks(masks: readonly TerrainSectorLightMask[]): void {
  masks.forEach((mask, index) => {
    if (mask.visibility.length !== terrainLightMaskByteCount) {
      throw new RangeError(`Terrain light mask ${index} holds ${mask.visibility.length} bytes, not ${terrainLightMaskByteCount}.`);
    }
  });
}

function litVertexRows(vertices: TerrainSectorLitVertices): Int16Array {
  const { litVertices, positions, normals } = vertices;
  if (positions.length !== litVertices.length * vectorComponents || normals.length !== litVertices.length * vectorComponents) {
    throw new RangeError(`Terrain lit vertices hold ${litVertices.length} rows but ${positions.length} position and ${normals.length} normal components.`);
  }
  const rows = new Int16Array(terrainSectorVertexCount).fill(absentRow);
  litVertices.forEach((vertexIndex, row) => {
    if (vertexIndex >= terrainSectorVertexCount || rows[vertexIndex] !== absentRow) {
      throw new RangeError(`Terrain lit vertex row ${row} names vertex ${vertexIndex}, outside 0..${terrainSectorVertexCount - 1} or repeated.`);
    }
    rows[vertexIndex] = row;
  });
  return rows;
}

function vectorAt(components: Float32Array, row: number): NativeVector3 {
  const start = row * vectorComponents;
  return [components[start]!, components[start + 1]!, components[start + 2]!];
}

export function terrainSectorStaticBaseBgra(masks: readonly TerrainSectorLightMask[], vertices: TerrainSectorLitVertices): Uint8Array {
  requireSectorLightMasks(masks);
  const rows = litVertexRows(vertices);
  const bases = new Uint8Array(terrainSectorVertexCount * bgraChannels);
  for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
    const coveringLights = masks.filter(mask => terrainLightMaskCoversVertex(mask.visibility, vertexIndex)).map(mask => mask.light);
    if (coveringLights.length === 0) {
      bases.set(terrainStaticLightInitialColour, vertexIndex * bgraChannels);
      continue;
    }
    const row = rows[vertexIndex]!;
    if (row === absentRow) throw new RangeError(`Terrain sector vertex ${vertexIndex} is covered by a light mask but has no lit vertex row.`);
    bases.set(terrainVertexStaticBase(coveringLights, vectorAt(vertices.positions, row), vectorAt(vertices.normals, row)), vertexIndex * bgraChannels);
  }
  return bases;
}
