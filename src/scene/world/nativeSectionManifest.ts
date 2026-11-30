import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { nativeBspResources } from "./nativeBspResources";
import { parseNativeTerrainPatches, type NativeTerrainPatch } from "./nativeTerrainPatch";

interface NativeSectionResource { file: string; sha256: string; bytes: number; }
interface NativeSectionModel { id: string; sourceObject: string; model: NativeSectionResource; archive: NativeSectionResource; }
interface NativeSectionPlacement { id: string; modelId: string; sourceMesh: string; matrix: number[]; materialOverrides: unknown[]; }
export interface NativeBspResource {
  id: string; sourceModel: string; sourceBrush: string; sourceMapSha256: string;
  model: NativeSectionResource; source: NativeSectionResource; supportPlacementIds: string[];
}
export interface UnsupportedRuntimeMaterial {
  modelId: string; sourceObject: string; runtimeStatus: string; graphManifest: string;
  runtimeGaps: string[]; placementIds: string[];
}
interface SurfaceSpawnCandidate {
  sourcePosition: [number, number, number]; gltfGroundPosition: [number, number, number];
  nativeSpawnVerified: false; collisionVerified: false;
}
export interface NativeSectionManifest {
  schemaVersion: 1; kind: "native-map-section-runtime";
  resourceRoots: { terrain: "../map-section"; models: "../map-section-models" };
  terrain: NativeSectionResource & { materialStatus: string }; models: NativeSectionModel[]; placements: NativeSectionPlacement[];
  support: "section-products-ready-for-runtime-validation"; errors: []; gaps: string[];
  surfaceSpawnCandidate?: SurfaceSpawnCandidate;
  unsupportedRuntimeMaterials?: UnsupportedRuntimeMaterial[];
  bsp?: NativeBspResource[];
  terrainPatches?: NativeTerrainPatch[];
}

const sha256Pattern = /^[a-f0-9]{64}$/;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isFiniteNumberArray = (value: unknown, length: number): value is number[] => Array.isArray(value) && value.length === length && value.every(item => typeof item === "number" && Number.isFinite(item));
function isPinnedSectionResource(value: unknown, filePattern: RegExp): value is NativeSectionResource {
  return isRecord(value) && typeof value.file === "string" && filePattern.test(value.file) &&
    typeof value.sha256 === "string" && sha256Pattern.test(value.sha256) && typeof value.bytes === "number" &&
    Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= 128 * 1024 * 1024;
}

export function parseNativeSection(input: unknown): NativeSectionManifest {
  if (!isRecord(input) || input.schemaVersion !== 1 || input.kind !== "native-map-section-runtime" ||
    input.support !== "section-products-ready-for-runtime-validation" || !Array.isArray(input.errors) || input.errors.length ||
    !isRecord(input.resourceRoots) || input.resourceRoots.terrain !== "../map-section" || input.resourceRoots.models !== "../map-section-models" ||
    !isPinnedSectionResource(input.terrain, /^terrain\.glb$/) || !("materialStatus" in input.terrain) || typeof input.terrain.materialStatus !== "string" ||
    !Array.isArray(input.models) || input.models.length < 1 || input.models.length > 128 ||
    !Array.isArray(input.placements) || input.placements.length < 1 || input.placements.length > 4096 ||
    !Array.isArray(input.gaps) || !input.gaps.every(item => typeof item === "string")) throw new Error("Native section manifest is invalid or incomplete.");
  const models = new Set<string>(), placements = new Set<string>();
  parseNativeTerrainPatches(input.terrainPatches);
  for (const model of input.models as unknown[]) {
    if (!isRecord(model) || typeof model.id !== "string" || typeof model.sourceObject !== "string" || !model.sourceObject ||
      model.id !== `interlude:${model.sourceObject}` || models.has(model.id) ||
      !isPinnedSectionResource(model.model, /^[a-f0-9]{64}\/model\.glb$/) || !isPinnedSectionResource(model.archive, /^[a-f0-9]{64}\/asset\.l2asset$/) ||
      model.archive.file !== `${model.archive.sha256}/asset.l2asset` || model.model.file !== `${model.archive.sha256}/model.glb`) {
      throw new Error("Native section model identity/path is invalid.");
    }
    models.add(model.id);
  }
  for (const placement of input.placements as unknown[]) {
    if (!isRecord(placement) || typeof placement.id !== "string" || !placement.id || placements.has(placement.id) ||
      typeof placement.modelId !== "string" || !models.has(placement.modelId) || typeof placement.sourceMesh !== "string" || !placement.sourceMesh ||
      !isFiniteNumberArray(placement.matrix, 16) || placement.matrix[3] !== 0 || placement.matrix[7] !== 0 || placement.matrix[11] !== 0 || placement.matrix[15] !== 1 ||
      Math.abs(Matrix.FromArray(placement.matrix).determinant()) < 1e-12 ||
      !Array.isArray(placement.materialOverrides) || placement.materialOverrides.length) throw new Error("Native section placement is invalid or has unsupported material overrides.");
    placements.add(placement.id);
  }
  if (models.size !== new Set(input.placements.map((item: NativeSectionPlacement) => item.modelId)).size) throw new Error("Native section contains unplaced models.");
  if (input.bsp !== undefined) {
    if (!Array.isArray(input.bsp) || !input.bsp.length || input.bsp.length > 4) throw new Error("Native BSP scope is unsupported.");
    const ids = new Set<string>();
    for (const bsp of input.bsp) {
      const qualifiedBspScope = isRecord(bsp) && typeof bsp.id === "string" && Object.hasOwn(nativeBspResources, bsp.id) ? nativeBspResources[bsp.id] : undefined;
      if (!isRecord(bsp) || !qualifiedBspScope || typeof bsp.id !== "string" || ids.has(bsp.id) || bsp.sourceModel !== "20_20.Model798" ||
        bsp.sourceBrush !== qualifiedBspScope.brush || bsp.sourceMapSha256 !== "1beddad24c10a35a1b2e9151727a85158e3e01992299a6671de876645eb1f1e4" ||
        !isPinnedSectionResource(bsp.model, /^bsp-(?:floor|command-(?:walls|floor|ceiling))\.glb$/) || bsp.model.file !== `${qualifiedBspScope.stem}.glb` ||
        !isPinnedSectionResource(bsp.source, /^bsp-(?:floor|command-(?:walls|floor|ceiling))\.json$/) || bsp.source.file !== `${qualifiedBspScope.stem}.json` ||
        !Array.isArray(bsp.supportPlacementIds) || bsp.supportPlacementIds.length !== 1 ||
        bsp.supportPlacementIds[0] !== qualifiedBspScope.placement || !placements.has(bsp.supportPlacementIds[0])) {
        throw new Error("Native BSP identity, resources or support scope is invalid.");
      }
      ids.add(bsp.id);
    }
  }
  if (input.surfaceSpawnCandidate !== undefined) {
    const candidate = input.surfaceSpawnCandidate;
    if (!isRecord(candidate) || !isFiniteNumberArray(candidate.sourcePosition, 3) || !isFiniteNumberArray(candidate.gltfGroundPosition, 3) ||
      candidate.nativeSpawnVerified !== false || candidate.collisionVerified !== false) {
      throw new Error("Native section surface candidate has invalid coordinates or unsupported verification claims.");
    }
    const source = candidate.sourcePosition, converted = candidate.gltfGroundPosition;
    if ([0, 2, 1].some((axis, index) => Math.abs(source[axis]! * .01 - converted[index]!) > .00001)) {
      throw new Error("Native section surface candidate has invalid coordinates or unsupported verification claims.");
    }
  }
  if (input.unsupportedRuntimeMaterials !== undefined) {
    if (!Array.isArray(input.unsupportedRuntimeMaterials)) throw new Error("Native material gap coverage is invalid.");
    const sourcePlacements = input.placements as NativeSectionPlacement[];
    const reported = new Set<string>();
    for (const gap of input.unsupportedRuntimeMaterials as unknown[]) {
      if (!isRecord(gap) || typeof gap.modelId !== "string" || !models.has(gap.modelId) || reported.has(gap.modelId) ||
        gap.modelId !== `interlude:${gap.sourceObject}` || typeof gap.runtimeStatus !== "string" ||
        gap.graphManifest !== "native-materials/graph.json" || !Array.isArray(gap.runtimeGaps) ||
        !gap.runtimeGaps.every(value => typeof value === "string") || !Array.isArray(gap.placementIds) ||
        gap.placementIds.length !== new Set(gap.placementIds).size ||
        gap.placementIds.length !== sourcePlacements.filter(placementRecord => placementRecord.modelId === gap.modelId).length ||
        !gap.placementIds.every(id => sourcePlacements.some(placementRecord => placementRecord.id === id && placementRecord.modelId === gap.modelId))) {
        throw new Error("Native material gap coverage differs from source placements.");
      }
      reported.add(gap.modelId);
    }
  }
  return input as unknown as NativeSectionManifest;
}
