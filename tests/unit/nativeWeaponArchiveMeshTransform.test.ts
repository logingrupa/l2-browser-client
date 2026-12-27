import { describe, expect, it } from "vitest";
import { readWeaponArchiveMeshTransform } from "../../src/assets/native/nativeWeaponArchiveMeshTransform";
import { nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { servedBastardSwordMeshTransform } from "../fixtures/weaponAttachFixture";

const weaponWithTransform = (nativeMeshTransform?: Record<string, unknown>) => nativeVisualFixture({ skinned: true, parts: ["Sword"], material: "sword",
  ...nativeMeshTransform ? { provenanceMetadata: { nativeMeshTransform } } : {} });

describe("weapon archive baked parent identity", () => {
  it("reads the served bastard sword MeshOrigin, MeshScale, RotOrigin and baked parent matrix from provenance", async () => {
    expect(readWeaponArchiveMeshTransform(await weaponWithTransform(servedBastardSwordMeshTransform))).toEqual({ status: "read", transform: {
      meshOrigin: [0, 0, 0], meshScale: [1, 1, 1], rotOrigin: [0, 0, 0],
      bakedParentMatrix: JSON.parse(JSON.stringify(servedBastardSwordMeshTransform.gltfParentMatrix)) as number[] } });
  });

  it.each([
    ["no native mesh transform", undefined, "weapon-archive-mesh-transform-missing:fixture:sword"],
    ["a matrix of the wrong length", { ...servedBastardSwordMeshTransform, gltfParentMatrix: [1, 0, 0] }, "weapon-archive-mesh-transform-invalid:fixture:sword"],
    ["a non-uniform MeshScale", { ...servedBastardSwordMeshTransform, MeshScale: [1, 1.2, 1] }, "weapon-archive-mesh-scale-non-uniform:fixture:sword"],
    ["a zero MeshScale", { ...servedBastardSwordMeshTransform, MeshScale: [0, 0, 0] }, "weapon-archive-mesh-scale-not-positive:fixture:sword"],
  ])("names a gap for an archive with %s", async (_label, transform, reason) => {
    expect(readWeaponArchiveMeshTransform(await weaponWithTransform(transform))).toEqual({ status: "gap", reason });
  });
});
