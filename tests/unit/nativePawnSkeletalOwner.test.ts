import { describe, expect, it } from "vitest";
import { readNativePawnClassMeshIdentity, readNativePawnMeshOriginZ, readNativePlayerDrawScale, readNativePlayerSkeletalOwner } from "../../src/assets/native/nativePawnSkeletalOwner";
import type { AssetPackage, AssetPackageManifest } from "../../src/assets/package/readAssetPackage";
import { nativePawnModelWithProvenance, servedFighterClassMeshEvidence } from "../support/nativeActorCatalogFixtures";

const hairSubMeshEvidence = { ...servedFighterClassMeshEvidence, meshPath: ["SubMeshes", 4], mesh: { class: "SkeletalMesh", object: "Fighter.MFighter_m000_m00_ah" } };

function modelWithProvenance(provenance: unknown): AssetPackage {
  return nativePawnModelWithProvenance("interlude:assembly:character-0", provenance);
}

function assemblyParts(...parts: unknown[]) {
  return { metadata: { parts } };
}

describe("native pawn skeletal owner", () => {
  it("reads the class Mesh default the converter verified for the face part as the pawn mesh identity", () => {
    const asset = modelWithProvenance(assemblyParts({ sourceObject: "Fighter.MFighter_m001_u" },
      { sourceObject: "Fighter.MFighter_m000_f", rigidAttachment: { sourceEvidence: servedFighterClassMeshEvidence, removedOwnSkeletonNodes: 0 } },
      { sourceObject: "Fighter.MFighter_m000_m00_ah", rigidAttachment: { sourceEvidence: hairSubMeshEvidence } }));
    expect(readNativePawnClassMeshIdentity(asset)).toBe("Fighter.MFighter_m000_f");
  });

  it("answers no mesh identity for a model without provenance, parts or a class Mesh citation", () => {
    expect(readNativePawnClassMeshIdentity({ manifest: { id: "fixture" } as AssetPackageManifest, files: new Map() })).toBeNull();
    expect(readNativePawnClassMeshIdentity(modelWithProvenance({ metadata: {} }))).toBeNull();
    expect(readNativePawnClassMeshIdentity(modelWithProvenance(assemblyParts({ rigidAttachment: { sourceEvidence: hairSubMeshEvidence } })))).toBeNull();
  });

  it("refuses a class Mesh citation that is no qualified SkeletalMesh and two different class Mesh citations", () => {
    expect(() => readNativePawnClassMeshIdentity(modelWithProvenance(assemblyParts({ rigidAttachment: { sourceEvidence:
      { ...servedFighterClassMeshEvidence, mesh: { class: "StaticMesh", object: "Fighter.MFighter_m000_f" } } } }))))
      .toThrow("cites a class Mesh default that is no qualified SkeletalMesh");
    expect(() => readNativePawnClassMeshIdentity(modelWithProvenance(assemblyParts({ rigidAttachment: { sourceEvidence: servedFighterClassMeshEvidence } },
      { rigidAttachment: { sourceEvidence: { ...servedFighterClassMeshEvidence, mesh: { class: "SkeletalMesh", object: "Magic.MMagic_m000_f" } } } }))))
      .toThrow("cites more than one class Mesh default");
  });

  it("refuses a provenance file that is not UTF-8 JSON with the model named", () => {
    const asset: AssetPackage = { manifest: { id: "interlude:assembly:character-0" } as AssetPackageManifest, files: new Map([["provenance.json", new Uint8Array([0xff])]]) };
    expect(() => readNativePawnClassMeshIdentity(asset)).toThrow("Native actor model interlude:assembly:character-0 provenance.json is not UTF-8 JSON.");
  });

  it("reads the owner DrawScale from the served class chain and answers null when it is not a positive number", () => {
    const profileWithDrawScale = (drawScale: unknown) => ({ sourceEvidence: { classChain: { presentation: { drawScale } } } });
    expect(readNativePlayerDrawScale(profileWithDrawScale({ value: 1, class: "Engine.Actor" }))).toBe(1);
    expect(readNativePlayerDrawScale(profileWithDrawScale({ reason: "actor-default-unresolved:DrawScale", classChain: [] }))).toBeNull();
    expect(readNativePlayerDrawScale(profileWithDrawScale({ value: 0 }))).toBeNull();
    expect(readNativePlayerDrawScale({ sourceEvidence: {} })).toBeNull();
    expect(readNativePlayerSkeletalOwner(profileWithDrawScale({ value: 1 }), modelWithProvenance(assemblyParts({ rigidAttachment: { sourceEvidence: servedFighterClassMeshEvidence } }))))
      .toEqual({ meshIdentity: "Fighter.MFighter_m000_f", drawScale: 1, originZ: null });
  });

  it("reads the owner mesh Origin.Z from the served nativeMeshTransform of its class Mesh part, the mesh+0x98 term RW-23 reads (served MFighter 25.2)", () => {
    const servedFighterTransform = { MeshOrigin: [0, 0, 25.2], MeshScale: [1.03, 1.03, 1.03], RotOrigin: [49152, 0, 0] };
    const otherBodyPartTransform = { ...servedFighterTransform, MeshOrigin: [0, 0, 30] };
    const asset = modelWithProvenance(assemblyParts({ sourceObject: "Fighter.MFighter_m001_u", nativeMeshTransform: otherBodyPartTransform },
      { sourceObject: "Fighter.MFighter_m000_f", nativeMeshTransform: servedFighterTransform, rigidAttachment: { sourceEvidence: servedFighterClassMeshEvidence } }));
    expect(readNativePawnMeshOriginZ(asset, "fighter.mfighter_m000_f")).toBe(25.2);
    expect(readNativePlayerSkeletalOwner({ sourceEvidence: { classChain: { presentation: { drawScale: { value: 1 } } } } }, asset))
      .toEqual({ meshIdentity: "Fighter.MFighter_m000_f", drawScale: 1, originZ: 25.2 });
    expect(readNativePawnMeshOriginZ(asset, "Fighter.MFighter_m009_f")).toBeNull();
  });

  it("refuses a served MeshOrigin that is no finite 3-vector and two different MeshOrigins for one mesh", () => {
    expect(() => readNativePawnMeshOriginZ(modelWithProvenance(assemblyParts({ sourceObject: "Fighter.MFighter_m000_f", nativeMeshTransform: { MeshOrigin: [0, 0] } })),
      "Fighter.MFighter_m000_f")).toThrow("no finite 3-vector");
    expect(() => readNativePawnMeshOriginZ(modelWithProvenance(assemblyParts({ sourceObject: "Fighter.MFighter_m000_f", nativeMeshTransform: { MeshOrigin: [0, 0, 25.2] } },
      { sourceObject: "Fighter.MFighter_m000_f", nativeMeshTransform: { MeshOrigin: [0, 0, 18] } })), "Fighter.MFighter_m000_f")).toThrow("more than one MeshOrigin");
  });
});
