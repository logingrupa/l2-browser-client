import { describe, expect, it } from "vitest";
import { readNativePawnClassMeshIdentity, readNativePlayerDrawScale, readNativePlayerSkeletalOwner } from "../../src/assets/native/nativePawnSkeletalOwner";
import type { AssetPackage, AssetPackageManifest } from "../../src/assets/package/readAssetPackage";

const fighterClassMeshEvidence = { class: "LineageWarrior.MFighter", bonePath: ["HeadBone"], bone: "Bip01_head", meshPath: ["Mesh"],
  mesh: { class: "SkeletalMesh", object: "Fighter.MFighter_m000_f" } };
const hairSubMeshEvidence = { ...fighterClassMeshEvidence, meshPath: ["SubMeshes", 4], mesh: { class: "SkeletalMesh", object: "Fighter.MFighter_m000_m00_ah" } };

function modelWithProvenance(provenance: unknown): AssetPackage {
  return { manifest: { id: "interlude:assembly:character-0" } as AssetPackageManifest,
    files: new Map([["provenance.json", new TextEncoder().encode(JSON.stringify(provenance))]]) };
}

function assemblyParts(...parts: unknown[]) {
  return { metadata: { parts } };
}

describe("native pawn skeletal owner", () => {
  it("reads the class Mesh default the converter verified for the face part as the pawn mesh identity", () => {
    const asset = modelWithProvenance(assemblyParts({ sourceObject: "Fighter.MFighter_m001_u" },
      { sourceObject: "Fighter.MFighter_m000_f", rigidAttachment: { sourceEvidence: fighterClassMeshEvidence, removedOwnSkeletonNodes: 0 } },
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
      { ...fighterClassMeshEvidence, mesh: { class: "StaticMesh", object: "Fighter.MFighter_m000_f" } } } }))))
      .toThrow("cites a class Mesh default that is no qualified SkeletalMesh");
    expect(() => readNativePawnClassMeshIdentity(modelWithProvenance(assemblyParts({ rigidAttachment: { sourceEvidence: fighterClassMeshEvidence } },
      { rigidAttachment: { sourceEvidence: { ...fighterClassMeshEvidence, mesh: { class: "SkeletalMesh", object: "Magic.MMagic_m000_f" } } } }))))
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
    expect(readNativePlayerSkeletalOwner(profileWithDrawScale({ value: 1 }), modelWithProvenance(assemblyParts({ rigidAttachment: { sourceEvidence: fighterClassMeshEvidence } }))))
      .toEqual({ meshIdentity: "Fighter.MFighter_m000_f", drawScale: 1 });
  });
});
