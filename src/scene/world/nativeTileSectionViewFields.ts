import type { NativeTerrainPatch } from "./nativeTerrainPatch";
import type { NativeTileChunkModel } from "./nativeTileChunkManifest";

export interface NativeTileSectionViewResource { file: string; sha256: string; bytes: number; }
export type NativeTileSectionViewModel = Omit<NativeTileChunkModel, "placements">;
export interface NativeTileBspRecord {
  readonly id: string; readonly tileId: string; readonly chunkId: string; readonly resource: string; readonly sha256: string;
}
export interface UnsupportedRuntimeMaterial {
  modelId: string; sourceObject: string; runtimeStatus: string; graphManifest: string;
  runtimeGaps: string[]; placementIds: string[];
}
export interface NativeTileSectionViewFields {
  terrain: NativeTileSectionViewResource;
  unsupportedRuntimeMaterials?: UnsupportedRuntimeMaterial[];
  terrainPatches?: NativeTerrainPatch[];
}
