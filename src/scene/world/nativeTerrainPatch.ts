import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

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

const hash = /^[a-f0-9]{64}$/;
const sector = "20_20.TerrainInfo0.TerrainSector247";
const mapHash = "1beddad24c10a35a1b2e9151727a85158e3e01992299a6671de876645eb1f1e4";
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function resource(value: unknown, file: string): value is Resource {
  return object(value) && value.file === file && typeof value.sha256 === "string" && hash.test(value.sha256) &&
    typeof value.bytes === "number" && Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= 32 * 1024 * 1024;
}

export function parseNativeTerrainPatches(input: unknown): NativeTerrainPatch[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length !== 1) throw Error("Native terrain patch scope is unsupported.");
  const patch: unknown = input[0];
  if (!object(patch) || patch.id !== `interlude:${sector}` || patch.sourceTerrain !== "20_20.TerrainInfo0" ||
    patch.sourceSector !== sector || patch.sourceMapSha256 !== mapHash || !equal(patch.gridBounds, [112, 240, 128, 255]) ||
    !resource(patch.model, "terrain247.glb") || !resource(patch.source, "terrain247.json")) {
    throw Error("Native terrain patch identity, source or resource is invalid.");
  }
  return input as NativeTerrainPatch[];
}

function patchKey(patch: NativeTerrainPatch) {
  return [patch.id, patch.sourceTerrain, patch.sourceSector, patch.sourceMapSha256, patch.gridBounds,
    patch.model.file, patch.model.sha256, patch.model.bytes, patch.source.file, patch.source.sha256, patch.source.bytes];
}

export function validateAuthoredTerrainPatches(meshes: readonly AbstractMesh[], input: unknown): void {
  const patches = parseNativeTerrainPatches(input);
  const marked = meshes.filter(mesh => object(mesh.metadata) && Object.hasOwn(mesh.metadata, "nativeTerrainPatch"));
  if (marked.length !== patches.length) throw Error("Authored terrain patch is missing or undeclared.");
  for (const patch of patches) {
    const matches = marked.filter(mesh => mesh.metadata.nativeTerrainPatch?.id === patch.id);
    if (matches.length !== 1 || matches[0]!.metadata?.worldTerrain !== true) throw Error("Authored terrain patch identity is missing or duplicated.");
    const saved = parseNativeTerrainPatches([matches[0]!.metadata.nativeTerrainPatch])[0]!;
    if (!equal(patchKey(saved), patchKey(patch))) throw Error("Authored terrain patch differs from its source manifest.");
  }
}
