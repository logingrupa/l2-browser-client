import type { NativeTerrainPatch } from "./nativeTerrainPatch";

export interface NativeTileSectionViewResource { file: string; sha256: string; bytes: number; }
export interface NativeTileSectionViewModel {
  id: string; sourceObject: string; model: NativeTileSectionViewResource; archive: NativeTileSectionViewResource;
}
export interface NativeTileSectionViewPlacement { id: string; modelId: string; sourceMesh: string; matrix: number[]; materialOverrides: unknown[]; }
export interface NativeBspResource {
  id: string; sourceModel: string; sourceBrush: string; sourceMapSha256: string;
  model: NativeTileSectionViewResource; source: NativeTileSectionViewResource; supportPlacementIds: string[];
}
export interface UnsupportedRuntimeMaterial {
  modelId: string; sourceObject: string; runtimeStatus: string; graphManifest: string;
  runtimeGaps: string[]; placementIds: string[];
}
export interface NativeTileSectionViewFields {
  terrain: NativeTileSectionViewResource;
  models: NativeTileSectionViewModel[];
  placements: NativeTileSectionViewPlacement[];
  unsupportedRuntimeMaterials?: UnsupportedRuntimeMaterial[];
  bsp?: NativeBspResource[];
  terrainPatches?: NativeTerrainPatch[];
}
