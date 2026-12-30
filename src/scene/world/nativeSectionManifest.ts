import type { NativeTileSectionViewFields, NativeTileSectionViewResource } from "./nativeTileSectionViewFields";

interface SurfaceSpawnCandidate {
  sourcePosition: [number, number, number]; gltfGroundPosition: [number, number, number];
  nativeSpawnVerified: false; collisionVerified: false;
}
interface NativeSectionModel {
  id: string; sourceObject: string; model: NativeTileSectionViewResource; archive: NativeTileSectionViewResource;
}
interface NativeSectionPlacement { id: string; modelId: string; sourceMesh: string; matrix: number[]; materialOverrides: unknown[]; }
interface NativeBspResource {
  id: string; sourceModel: string; sourceBrush: string; sourceMapSha256: string;
  model: NativeTileSectionViewResource; source: NativeTileSectionViewResource; supportPlacementIds: string[];
}
export interface NativeSectionManifest extends NativeTileSectionViewFields {
  schemaVersion: 1; kind: "native-map-section-runtime";
  resourceRoots: { terrain: "../map-section"; models: "../map-section-models" };
  terrain: NativeTileSectionViewResource & { materialStatus: string };
  models: NativeSectionModel[];
  placements: NativeSectionPlacement[];
  bsp?: NativeBspResource[];
  support: "section-products-ready-for-runtime-validation"; errors: []; gaps: string[];
  surfaceSpawnCandidate?: SurfaceSpawnCandidate;
}
