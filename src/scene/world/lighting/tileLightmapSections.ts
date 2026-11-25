import type { NativeBspNodeRange, NativeBspSection } from "../nativeBspResources";
import { sunAffected, sunAffectUnresolved } from "./decodeHourlyLightingInputs";
import { lightmapTextureNone, type TileLightingModel, type TileLightmapNodeRange } from "./decodeTileLighting";
import type { LightmapTextureSourceLookup } from "./rebuiltLightmapStore";

export interface LightmapSectionChunk {
  readonly chunkId: string;
  readonly chunkOrdinal: number;
  readonly sections: readonly NativeBspSection[];
  readonly nodeRanges: readonly NativeBspNodeRange[];
  readonly primitiveVertexCount: (primitive: number) => number;
  readonly primitiveIndices: (primitive: number) => ArrayLike<number>;
}

export interface SectionNodeIndexRange {
  readonly node: number;
  readonly firstIndex: number;
  readonly indexCount: number;
  readonly sunAffected: boolean;
}

export type SectionSunAffect =
  | { readonly status: "placed"; readonly sunAffectedNodes: readonly number[]; readonly nodeCount: number; readonly nodeIndexRanges: readonly SectionNodeIndexRange[] }
  | { readonly status: "gap"; readonly reason: string };

export type LightmapSectionPlan =
  | { readonly kind: "unlit"; readonly chunkId: string; readonly primitive: number; readonly reason: "section-unlit" | "section-without-lightmap";
    readonly nativeRenderSection: number; readonly sunAffect: SectionSunAffect }
  | { readonly kind: "lightmapped"; readonly chunkId: string; readonly primitive: number; readonly lightmapTexture: number; readonly nativeRenderSection: number;
    readonly sunAffectedNodes: readonly number[]; readonly nodeCount: number; readonly nodeIndexRanges: readonly SectionNodeIndexRange[];
    readonly lightmapCoordinates: Float32Array }
  | { readonly kind: "gap"; readonly chunkId: string; readonly primitive: number; readonly reason: string };

const coordinateComponents = 2;
export const sectionSunAffectUnresolvedReason = "bsp-section-sun-affect-unresolved";
export const sortedSectionMixedSunAffectReason = "bsp-sorted-section-mixed-sun-affect";

interface PlacedRanges {
  readonly sunAffect: Extract<SectionSunAffect, { status: "placed" }>;
  readonly lightmapCoordinates: Float32Array;
}

function rangeKey(chunkOrdinal: number, node: number): string {
  return `${chunkOrdinal}:${node}`;
}

function rangeVertexSpan(range: TileLightmapNodeRange, indices: ArrayLike<number>): { readonly lowest: number; readonly highest: number } | string {
  let lowest = Infinity, highest = -Infinity;
  for (let index = range.firstIndex; index < range.firstIndex + range.indexCount; index++) {
    const vertex = indices[index];
    if (vertex === undefined) return `lighting-node-range-outside-indices:${range.node}`;
    lowest = Math.min(lowest, vertex); highest = Math.max(highest, vertex);
  }
  return { lowest, highest };
}

function placeRangeCoordinates(range: TileLightmapNodeRange, lowest: number, highest: number, coordinates: Float32Array, vertexCount: number): string | null {
  const coordinateCount = range.lightmapCoordinates.length / coordinateComponents;
  if (highest - lowest + 1 > coordinateCount || lowest + coordinateCount > vertexCount) return `lighting-node-coordinate-count-mismatch:${range.node}`;
  coordinates.set(range.lightmapCoordinates, lowest * coordinateComponents);
  return null;
}

function textureSourceGap(textureSource: LightmapTextureSourceLookup, texture: number): string | null {
  const source = textureSource(texture);
  switch (source.source) {
    case "gap": return source.reason;
    case "compressed": case "rebuilt": return null;
    case "rebuild-not-requested": case "rebuild-pending": throw new RangeError(`Lightmap texture ${texture} was planned while its rebuild is ${source.source}.`);
  }
}

function sectionLightmapTexture(section: NativeBspSection, model: TileLightingModel): number | null {
  if (section.unlit || section.lightmap === null || section.lightmap === lightmapTextureNone || section.lightmap >= model.textureCount) return null;
  return section.lightmap;
}

export function sectionLightmapTextures(model: TileLightingModel, sections: readonly NativeBspSection[]): number[] {
  const textures = sections.map(section => sectionLightmapTexture(section, model)).filter((texture): texture is number => texture !== null);
  return [...new Set(textures)];
}

function placeSectionRanges(chunk: LightmapSectionChunk, primitive: number, rangeIndexByNode: ReadonlyMap<string, number>, model: TileLightingModel,
  lightmapTexture: number | null): PlacedRanges | string {
  const nodeRangeSunAffect = model.hourly.nodeRangeSunAffect;
  if (nodeRangeSunAffect.status === "unstaged") return nodeRangeSunAffect.reason;
  const vertexCount = chunk.primitiveVertexCount(primitive), indices = chunk.primitiveIndices(primitive);
  const coordinates = new Float32Array(lightmapTexture === null ? 0 : vertexCount * coordinateComponents);
  const sunAffectedNodes: number[] = [], nodeIndexRanges: SectionNodeIndexRange[] = [];
  for (const glbRange of chunk.nodeRanges.filter(range => range.primitive === primitive)) {
    const rangeIndex = rangeIndexByNode.get(rangeKey(chunk.chunkOrdinal, glbRange.node));
    if (rangeIndex === undefined) return `lighting-node-range-unlisted:${glbRange.node}`;
    const range = model.nodeRanges[rangeIndex]!, sunAffect = nodeRangeSunAffect.value[rangeIndex]!;
    if (range.primitive !== primitive || range.firstIndex !== glbRange.firstIndex || range.indexCount !== glbRange.indexCount) {
      return `lighting-node-range-unmapped:${glbRange.node}`;
    }
    if (lightmapTexture !== null && range.texture !== lightmapTexture) return `lighting-node-texture-mismatch:${glbRange.node}`;
    if (sunAffect === sunAffectUnresolved) return sectionSunAffectUnresolvedReason;
    const span = rangeVertexSpan(range, indices);
    if (typeof span === "string") return span;
    if (lightmapTexture !== null) {
      const placed = placeRangeCoordinates(range, span.lowest, span.highest, coordinates, vertexCount);
      if (placed !== null) return placed;
    }
    if (sunAffect === sunAffected) sunAffectedNodes.push(range.node);
    nodeIndexRanges.push({ node: range.node, firstIndex: range.firstIndex, indexCount: range.indexCount, sunAffected: sunAffect === sunAffected });
  }
  return { sunAffect: { status: "placed", sunAffectedNodes, nodeCount: nodeIndexRanges.length, nodeIndexRanges }, lightmapCoordinates: coordinates };
}

function planSection(chunk: LightmapSectionChunk, primitive: number, rangeIndexByNode: ReadonlyMap<string, number>, model: TileLightingModel,
  textureSource: LightmapTextureSourceLookup): LightmapSectionPlan {
  const section = chunk.sections[primitive]!, chunkId = chunk.chunkId, { nativeRenderSection } = section;
  const unlitReason = section.unlit ? "section-unlit" : section.lightmap === null || section.lightmap === lightmapTextureNone ? "section-without-lightmap" : null;
  if (unlitReason !== null) {
    const placed = placeSectionRanges(chunk, primitive, rangeIndexByNode, model, null);
    return { kind: "unlit", chunkId, primitive, reason: unlitReason, nativeRenderSection,
      sunAffect: typeof placed === "string" ? { status: "gap", reason: placed } : placed.sunAffect };
  }
  const lightmap = section.lightmap!;
  if (lightmap >= model.textureCount) return { kind: "gap", chunkId, primitive, reason: `lighting-section-texture-invalid:${lightmap}` };
  if (model.hourly.nodeRangeSunAffect.status === "unstaged") return { kind: "gap", chunkId, primitive, reason: model.hourly.nodeRangeSunAffect.reason };
  const pagesGap = textureSourceGap(textureSource, lightmap);
  if (pagesGap !== null) return { kind: "gap", chunkId, primitive, reason: pagesGap };
  const placed = placeSectionRanges(chunk, primitive, rangeIndexByNode, model, lightmap);
  if (typeof placed === "string") return { kind: "gap", chunkId, primitive, reason: placed };
  const { sunAffectedNodes, nodeCount, nodeIndexRanges } = placed.sunAffect;
  if (section.translucent && sunAffectedNodes.length > 0 && sunAffectedNodes.length < nodeCount) {
    return { kind: "gap", chunkId, primitive, reason: sortedSectionMixedSunAffectReason };
  }
  return { kind: "lightmapped", chunkId, primitive, lightmapTexture: lightmap, nativeRenderSection, sunAffectedNodes, nodeCount,
    nodeIndexRanges, lightmapCoordinates: placed.lightmapCoordinates };
}

export function planLightmapSections(model: TileLightingModel, chunks: readonly LightmapSectionChunk[], textureSource: LightmapTextureSourceLookup): LightmapSectionPlan[] {
  const rangeIndexByNode = new Map(model.nodeRanges.map((range, rangeIndex) => [rangeKey(range.chunk, range.node), rangeIndex]));
  return chunks.flatMap(chunk => chunk.sections.map((_, primitive) => planSection(chunk, primitive, rangeIndexByNode, model, textureSource)));
}
