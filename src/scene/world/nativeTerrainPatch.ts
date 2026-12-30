interface Resource { file: string; sha256: string; bytes: number; }
export interface NativeTerrainPatch {
  id: string;
  sourceTerrain: string;
  sourceSector: string;
  sourceMapSha256: string;
  gridBounds: [number, number, number, number];
  model: Resource;
  source: Resource;
}
