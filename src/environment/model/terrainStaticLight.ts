import { HOURLY_LIGHTING_CONSTANTS } from "./hourlyLightingEngineConstants";
import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import { fColorFromPlane, saturatingAddBgra, type BgraBytes } from "./nativeColourBytes";
import { scalePlane, type NativePlane } from "./nativePlane";
import { lightSampleIntensity, type LightSampler, type LightVertexSample } from "./lightSampleIntensity";
import { terrainSectorVertexCount } from "./terrainSectorLayout";

export interface TerrainStaticLight {
  readonly colour: NativePlane;
  readonly sampler: LightSampler;
}

export interface TerrainSectorLightMask {
  readonly light: TerrainStaticLight;
  readonly visibility: Uint8Array;
}

export interface TerrainSectorLitVertices {
  readonly litVertices: Uint16Array;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
}

export interface TerrainSectorStaticBase {
  readonly bgra: Uint8Array;
  readonly verticesLitPastSerializedMask: readonly number[];
}

const { terrainStaticLightScale } = HOURLY_LIGHTING_CONSTANTS;
const bitsPerMaskByte = 8;
const vectorComponents = 3;
const bgraChannels = 4;
const absentRow = -1;

export const terrainLightMaskByteCount = Math.ceil(terrainSectorVertexCount / bitsPerMaskByte);
export const terrainStaticLightInitialColour: BgraBytes = [0, 0, 0, 255];

export function terrainLightMaskSerializesVertex(visibility: Uint8Array, vertexIndex: number): boolean {
  return vertexIndex < visibility.length * bitsPerMaskByte;
}

export function terrainLightMaskCoversVertex(visibility: Uint8Array, vertexIndex: number): boolean {
  return terrainLightMaskSerializesVertex(visibility, vertexIndex)
    && (visibility[Math.floor(vertexIndex / bitsPerMaskByte)]! & (1 << (vertexIndex % bitsPerMaskByte))) !== 0;
}

export function terrainLightMaskNeedsVertexRow(visibility: Uint8Array, vertexIndex: number): boolean {
  return !terrainLightMaskSerializesVertex(visibility, vertexIndex) || terrainLightMaskCoversVertex(visibility, vertexIndex);
}

export function terrainStaticLightContribution(colour: NativePlane, intensity: number): BgraBytes {
  return fColorFromPlane(scalePlane(scalePlane(colour, intensity), terrainStaticLightScale.value));
}

export function terrainVertexStaticBase(lights: readonly TerrainStaticLight[], position: NativeVector3, normal: NativeVector3): BgraBytes {
  const sample = { worldPosition: position, worldNormal: normal };
  return lights.reduce((colour, light) => saturatingAddBgra(colour,
    terrainStaticLightContribution(light.colour, lightSampleIntensity(light.sampler, sample))), terrainStaticLightInitialColour);
}

function requireSectorLightMasks(masks: readonly TerrainSectorLightMask[]): void {
  masks.forEach((mask, index) => {
    if (mask.visibility.length > terrainLightMaskByteCount) {
      throw new RangeError(`Terrain light mask ${index} holds ${mask.visibility.length} bytes, more than ${terrainLightMaskByteCount}.`);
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

function vertexSampleAt(vertices: TerrainSectorLitVertices, rows: Int16Array, vertexIndex: number): LightVertexSample {
  const row = rows[vertexIndex]!;
  if (row === absentRow) throw new RangeError(`Terrain sector vertex ${vertexIndex} needs a lit vertex row for its light masks but has none.`);
  return { worldPosition: vectorAt(vertices.positions, row), worldNormal: vectorAt(vertices.normals, row) };
}

export function terrainSectorStaticBase(masks: readonly TerrainSectorLightMask[], vertices: TerrainSectorLitVertices): TerrainSectorStaticBase {
  requireSectorLightMasks(masks);
  const rows = litVertexRows(vertices);
  const bgra = new Uint8Array(terrainSectorVertexCount * bgraChannels);
  const verticesLitPastSerializedMask: number[] = [];
  for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
    const coveringLights = masks.filter(mask => terrainLightMaskCoversVertex(mask.visibility, vertexIndex)).map(mask => mask.light);
    const lightsPastMask = masks.filter(mask => !terrainLightMaskSerializesVertex(mask.visibility, vertexIndex)).map(mask => mask.light);
    if (coveringLights.length === 0 && lightsPastMask.length === 0) {
      bgra.set(terrainStaticLightInitialColour, vertexIndex * bgraChannels);
      continue;
    }
    const sample = vertexSampleAt(vertices, rows, vertexIndex);
    if (lightsPastMask.some(light => lightSampleIntensity(light.sampler, sample) > 0)) verticesLitPastSerializedMask.push(vertexIndex);
    bgra.set(terrainVertexStaticBase(coveringLights, sample.worldPosition, sample.worldNormal), vertexIndex * bgraChannels);
  }
  return { bgra, verticesLitPastSerializedMask };
}
