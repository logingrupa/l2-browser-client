import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ResetMatrixFunctions } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";
import { readAssetPackage, validatePackageModel } from "../../src/assets/package/readAssetPackage";
import { restoreWorldPrecision } from "../../src/assets/package/restoreWorldPrecision";
import { assetFixture, fixtureGlb, storedPackage } from "../fixtures/assetPackageFixture";

describe("local asset package integrity", () => {
  it.each(["model", "audio", "texture"] as const)("reads a verified %s package without changing its content", async kind => {
    const fixture = await assetFixture(kind), result = await readAssetPackage(fixture.bytes);
    expect(result.manifest).toEqual(fixture.readManifest);
    expect(result.files.get(fixture.entries[1]!.name)).toEqual(fixture.entries[1]!.bytes);
  });
  it("rejects corrupt ZIP payloads before loading", async () => {
    const { bytes } = await assetFixture(); bytes[45] = bytes[45]! ^ 1;
    await expect(readAssetPackage(bytes)).rejects.toThrow("ZIP integrity");
  });
  it("rejects changed payloads even if their ZIP CRC was recomputed", async () => {
    const fixture = await assetFixture(); fixture.entries[1]!.bytes[25] = fixture.entries[1]!.bytes[25]! ^ 1;
    await expect(readAssetPackage(storedPackage(fixture.entries))).rejects.toThrow("SHA-256");
  });
  it.each(["../model.glb", "/model.glb", "folder//model.glb", "C:/model.glb", "folder/./model.glb"])("rejects unsafe archive path %s", async name => {
    const fixture = await assetFixture(); fixture.entries[1]!.name = name;
    await expect(readAssetPackage(storedPackage(fixture.entries))).rejects.toThrow("unsafe");
  });
  it("rejects duplicate case aliases and unlisted files", async () => {
    const fixture = await assetFixture();
    await expect(readAssetPackage(storedPackage([...fixture.entries, { name: "MODEL.GLB", bytes: new Uint8Array() }]))).rejects.toThrow("duplicate");
    await expect(readAssetPackage(storedPackage([...fixture.entries, { name: "extra.txt", bytes: new Uint8Array() }]))).rejects.toThrow("absent from");
  });
  it("rejects compressed/encrypted ZIP formats and changed local headers", async () => {
    const fixture = await assetFixture();
    const mutate = (field: number, value: number) => { const bytes = fixture.bytes.slice(), view = new DataView(bytes.buffer), directory = view.getUint32(bytes.length - 6, true); view.setUint16(directory + field, value, true); return bytes; };
    await expect(readAssetPackage(mutate(10, 8))).rejects.toThrow("ZIP_STORED");
    await expect(readAssetPackage(mutate(8, 1))).rejects.toThrow("unencrypted");
    const changed = fixture.bytes.slice(); changed[30] = 98;
    await expect(readAssetPackage(changed)).rejects.toThrow("does not match");
  });
  it("rejects unsupported editions and missing model unit evidence", async () => {
    const fixture = await assetFixture();
    const wrongEdition = await assetFixture("model", { source: { ...fixture.manifest.source, edition: "classic" as "interlude" } });
    await expect(readAssetPackage(wrongEdition.bytes)).rejects.toThrow("Interlude");
    const wrongUnit = await assetFixture("model", { model: { ...fixture.manifest.model!, unit: "centimetre" as "metre" } });
    await expect(readAssetPackage(wrongUnit.bytes)).rejects.toThrow("metre unit");
  });
  it("rejects external GLB resources while retaining embedded native animation data", () => {
    expect(() => validatePackageModel(fixtureGlb())).not.toThrow();
    expect(() => validatePackageModel(fixtureGlb({ images: [{ uri: "https://example.com/texture.png" }] }))).toThrow("external content");
    expect(() => validatePackageModel(new Uint8Array(50))).toThrow("glTF 2");
  });

  it("reads each clip's native duration with its native frame count and refuses one without the other", () => {
    const clip = (extras: Record<string, unknown>) => fixtureGlb({ animations: [{ name: "Wait_Native", extras,
      samplers: [{ input: 2, output: 3, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] }] });
    expect(validatePackageModel(clip({ nativeDurationSeconds: 101 / 30, nativeFrames: 101 })).animations)
      .toEqual([{ name: "Wait_Native", nativeDurationSeconds: 101 / 30, nativeFrameCount: 101 }]);
    expect(validatePackageModel(fixtureGlb()).animations).toEqual([{ name: "Wait_Native", nativeDurationSeconds: null, nativeFrameCount: null }]);
    expect(() => validatePackageModel(clip({ nativeDurationSeconds: 2 }))).toThrow("both its native duration and its native frame count");
    expect(() => validatePackageModel(clip({ nativeFrames: 4 }))).toThrow("both its native duration and its native frame count");
    for (const nativeFrames of [0, 2.5, -1, "4"]) expect(() => validatePackageModel(clip({ nativeDurationSeconds: 2, nativeFrames }))).toThrow("native clip frame count");
  });
});

describe("inspector disposal precision", () => {
  it("restores floating-origin GPU matrix hooks for a surviving world after the Babylon 9.27.1 global reset on another engine's close, and again after a repeated restore", () => {
    ResetMatrixFunctions();
    const baseline = Effect.prototype.setMatrix;
    const worldEngine = new NullEngine(), world = new Scene(worldEngine, { useFloatingOrigin: true });
    const inspectorEngine = new NullEngine(), inspector = new Scene(inspectorEngine, { useFloatingOrigin: true });
    try {
      expect(world.floatingOriginMode).toBe(true);
      expect(Effect.prototype.setMatrix).not.toBe(baseline);
      inspector.dispose(); inspectorEngine.dispose();
      expect(Effect.prototype.setMatrix).toBe(baseline);
      restoreWorldPrecision();
      expect(Effect.prototype.setMatrix).not.toBe(baseline);
      expect(world.isDisposed).toBe(false);
      restoreWorldPrecision();
      expect(Effect.prototype.setMatrix).not.toBe(baseline);
    } finally { inspector.dispose(); inspectorEngine.dispose(); world.dispose(); worldEngine.dispose(); }
  });
});
