import { describe, expect, it } from "vitest";
import { parseNativeSection } from "../../src/scene/world/nativeSectionManifest";
import { validateSectionGlb } from "../../src/scene/world/nativeWorldGeometry";

function glb(document: object) {
  const text = new TextEncoder().encode(JSON.stringify(document));
  const size = (text.byteLength+3)&~3, bytes = new Uint8Array(20+size), view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, bytes.length, true);
  view.setUint32(12, size, true); view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(32, 20); bytes.set(text, 20); return bytes;
}
const matrix = (x: number, y: number, z: number) => [0, 0, 2, 0, 0, 3, 0, 0, -4, 0, 0, 0, x, y, z, 1];

function authoredSectionManifest() {
  const archiveHash = "a".repeat(64);
  return {
    schemaVersion: 1, kind: "native-map-section-runtime", support: "section-products-ready-for-runtime-validation", errors: [], gaps: ["Native terrain blending unverified."],
    resourceRoots: { terrain: "../map-section", models: "../map-section-models" },
    terrain: { file: "terrain.glb", sha256: "c".repeat(64), bytes: 100, materialStatus: "neutral-inspection-material" },
    models: [{ id: "interlude:Package.Mesh", sourceObject: "Package.Mesh", model: { file: `${archiveHash}/model.glb`, sha256: "d".repeat(64), bytes: 100 },
      archive: { file: `${archiveHash}/asset.l2asset`, sha256: archiveHash, bytes: 500 } }],
    placements: [{ id: "actor0", modelId: "interlude:Package.Mesh", sourceMesh: "Package.Mesh", matrix: matrix(213, -30, 791), materialOverrides: [] as unknown[] },
      { id: "actor1", modelId: "interlude:Package.Mesh", sourceMesh: "Package.Mesh", matrix: matrix(215, -31, 797), materialOverrides: [] as unknown[] }],
    surfaceSpawnCandidate: { sourcePosition: [21300, 79100, -3000], gltfGroundPosition: [213, -30, 791], nativeSpawnVerified: false, collisionVerified: false },
  };
}

describe("authored native section manifest", () => {
  it("admits the qualified room fragments alongside the existing floor and rejects mixed identities", () => {
    const manifest = authoredSectionManifest();
    manifest.placements[0]!.id = "interlude:20_20.StaticMeshActor940";
    manifest.placements[1]!.id = "interlude:20_20.StaticMeshActor1913";
    const bsp = ["original", "walls", "floor", "ceiling"].map(part => ({
      id: part === "original" ? "interlude:20_20.Model798.Brush397" : `interlude:20_20.Model798.Brush610.${part}`,
      sourceModel: "20_20.Model798", sourceBrush: part === "original" ? "20_20.Brush397" : "20_20.Brush610",
      sourceMapSha256: "1beddad24c10a35a1b2e9151727a85158e3e01992299a6671de876645eb1f1e4",
      model: { file: part === "original" ? "bsp-floor.glb" : `bsp-command-${part}.glb`, sha256: "a".repeat(64), bytes: 100 },
      source: { file: part === "original" ? "bsp-floor.json" : `bsp-command-${part}.json`, sha256: "b".repeat(64), bytes: 100 },
      supportPlacementIds: [manifest.placements[part === "original" ? 0 : 1]!.id],
    }));
    expect(parseNativeSection({ ...manifest, bsp }).bsp).toHaveLength(4);
    for (const change of [
      (rows: typeof bsp) => { rows[1]!.id = rows[0]!.id; },
      (rows: typeof bsp) => { rows[1]!.model.file = "bsp-command-floor.glb"; },
      (rows: typeof bsp) => { rows[1]!.sourceBrush = "20_20.Brush397"; },
      (rows: typeof bsp) => { rows[1]!.supportPlacementIds = [manifest.placements[0]!.id]; },
      (rows: typeof bsp) => { rows[1]!.id = "__proto__"; },
    ]) {
      const rows = structuredClone(bsp); change(rows);
      expect(() => parseNativeSection({ ...manifest, bsp: rows })).toThrow(/BSP/);
    }
  });

  it("rejects cross-root paths, duplicate models, missing references and unimplemented overrides", () => {
    const manifest = authoredSectionManifest();
    expect(parseNativeSection(manifest).placements).toHaveLength(2);
    const variants = [
      () => { const value = structuredClone(manifest); value.resourceRoots.models = "../../elsewhere"; return value; },
      () => { const value = structuredClone(manifest); value.models.push(value.models[0]!); return value; },
      () => { const value = structuredClone(manifest); value.placements[0]!.modelId = "interlude:missing"; return value; },
      () => { const value = structuredClone(manifest); value.placements[0]!.matrix[15] = 0; return value; },
      () => ({ ...manifest, placements: [{ ...manifest.placements[0], materialOverrides: ["native override"] }] }),
      () => ({ ...manifest, surfaceSpawnCandidate: { ...manifest.surfaceSpawnCandidate, gltfGroundPosition: [21300, -3000, 79100] } }),
      () => ({ ...manifest, surfaceSpawnCandidate: { ...manifest.surfaceSpawnCandidate, nativeSpawnVerified: true } }),
    ];
    for (const make of variants) expect(() => parseNativeSection(make())).toThrow();
    expect(() => validateSectionGlb(glb({ asset: { version: "2.0" }, images: [{ uri: "https://elsewhere/texture.png" }] }))).toThrow("unpinned external dependency");
  });
});
