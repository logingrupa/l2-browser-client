import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readAssetPackage, sha256, type AssetPackage } from "../../src/assets/package/readAssetPackage";
import { nativeFlameModelId, nativeFlameSourceMesh } from "../../src/scene/world/nativeFlameGraphContract";
import { prepareNativeFlameGraph } from "../../src/scene/world/nativeMaterialGraph";
import { readServedTileFlameRoute, servedStoreCatalogAbsentReason, servedStoreCatalogPresent } from "../support/servedTileFlameRoute";

const preservedDxt5FlameArchiveSha256 = "3cb81f693ad730cc4496da88f0ca8bc6e6998f214b0237240f5bca0fddd8f10b";
const preservedDxt5FlameArchivePaths = [
  resolve("artifacts/native-parity/research/flame-runtime/texture-dxt5/archives", preservedDxt5FlameArchiveSha256, "asset.l2asset"),
  resolve("artifacts/native-parity/migration-dxt5/sections/map-20-20-section/map-section-models", preservedDxt5FlameArchiveSha256, "asset.l2asset"),
];
const preservedDxt5FlameArchivesPresent = preservedDxt5FlameArchivePaths.some(existsSync);
const preservedDxt5FlameArchiveAbsentReason = `needs a gitignored preserved DXT5 flame archive at ${preservedDxt5FlameArchivePaths.join(" or ")}`;

it("rejects unrelated asset identities without resources or side effects", async () => {
  const asset = { manifest: { id: "interlude:Other.Mesh", kind: "model", source: { object: "Other.Mesh" } }, files: new Map() } as unknown as AssetPackage;
  await expect(prepareNativeFlameGraph(asset)).rejects.toThrow("model source identity");
  expect(asset.files.size).toBe(0);
});

describe("preserved DXT5 flame archive", () => {
  beforeEach(context => { context.skip(!preservedDxt5FlameArchivesPresent, preservedDxt5FlameArchiveAbsentReason); });

  it("accepts both isolated and migration 250-entry products and checks 16-byte BC3 blocks against source bytes", async () => {
    for (const path of preservedDxt5FlameArchivePaths.filter(existsSync)) {
      const bytes = new Uint8Array(readFileSync(path)); expect(await sha256(bytes)).toBe(preservedDxt5FlameArchiveSha256);
      const asset = await readAssetPackage(bytes), plan = await prepareNativeFlameGraph(asset);
      expect(plan.resources.size).toBe(249); expect(plan.glow.mips).toHaveLength(7);
      expect(plan.glow.dds?.sha256).toBe("4552b21ffb4332984ee48e48cf4f924ba7e60ec0c3fcfea4d3bca9f18e39a547");
      expect(plan.glow.mips.reduce((sum, mip) => sum + mip.bytes, 0)).toBe(10944);
      expect(plan.glow.rawExport.sha256).toBe("461b829f8c02a25a467d7cdca18791b55e9a8273534ea58b783dca685f118c98");
      for (const mip of plan.glow.mips) expect(mip.bytes).toBe(Math.max(1, Math.ceil(mip.width / 4)) * Math.max(1, Math.ceil(mip.height / 4)) * 16);
      for (const frame of plan.animation.frames) for (const mip of frame.mips) expect(mip.bytes).toBe(Math.max(1, Math.ceil(mip.width / 4)) * Math.max(1, Math.ceil(mip.height / 4)) * 8);
    }
  });
});

describe("served tile flame archive", () => {
  beforeEach(context => { context.skip(!servedStoreCatalogPresent, servedStoreCatalogAbsentReason); });

  it("holds only the flame model and its provenance, so the preserved graph route refuses it", async () => {
    const route = await readServedTileFlameRoute();
    expect(route.archive).toBe(`/l2/${route.archiveSha256}/asset.l2asset`);
    expect(route.asset.manifest).toMatchObject({ schemaVersion: 2, id: nativeFlameModelId, kind: "model", source: { object: nativeFlameSourceMesh } });
    expect(route.asset.manifest.files.map(file => file.path)).toEqual(["model.glb", "provenance.json"]);
    expect(route.asset.files.has("native-materials/graph.json")).toBe(false);
    await expect(prepareNativeFlameGraph(route.asset)).rejects.toThrow("resource dependency differs: native-materials/graph.json");
  });
});
