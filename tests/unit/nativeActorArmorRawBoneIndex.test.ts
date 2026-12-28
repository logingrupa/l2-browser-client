import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { Scene } from "@babylonjs/core/scene";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { NativeActor } from "../../src/assets/native/NativeActor";
import { armorTextureExportTableUnservedReasonPrefix } from "../../src/assets/native/nativeArmorRenderSlots";
import { NativeEquippedArmorRenderSlots } from "../../src/assets/native/nativeEquippedArmorRenderSlots";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { armorRawBoneIndexFixturePath, servedArmorItem, servedArmorPackage, servedArmorRawBoneIndex, servedBodyPartSkin, servedBootsLookup,
  servedMFighterBodyPackage } from "../fixtures/armorRawBoneIndexFixture";
import { armorEquippedItemSource, maleFighterArmorProfile } from "../fixtures/nativeArmorVisualFixture";

const replacedPartOfItem: Readonly<Record<number, { readonly sourceObject: string; readonly skin: number }>> = {
  351: { sourceObject: "Fighter.MFighter_m001_u", skin: 0 }, 34: { sourceObject: "Fighter.MFighter_m001_l", skin: 1 },
  2446: { sourceObject: "Fighter.MFighter_m001_g", skin: 2 }, 1124: { sourceObject: "Fighter.MFighter_m001_b", skin: 3 } };
const verticesOffByNameOfItem: Readonly<Record<number, number>> = { 34: 0, 351: 0, 2446: 19, 1124: 0 };
const bodySkinZeroNames = servedBodyPartSkin(0).jointNames;

describe(`armor bound by raw bone index on the served ${armorRawBoneIndexFixturePath}`, () => {
  let engine: NullEngine, scene: Scene, body: AssetPackage, actor: NativeActor;
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    body = await servedMFighterBodyPackage();
    actor = await NativeActor.create(scene, body, unlistedActorMaterialPrograms, new AbortController().signal);
  });
  afterEach(() => { actor.dispose(); scene.dispose(); engine.dispose(); });

  const partMeshes = (sourceObject: string) => scene.meshes.filter(mesh => mesh.name === sourceObject.split(".").at(-1) && mesh.getTotalVertices() > 0);
  const partSkeleton = (sourceObject: string): Skeleton => partMeshes(sourceObject)[0]!.skeleton!;

  it("loads one skeleton per served body part, with the _l, _g and _b skins naming index 27 Bip01_L_Finger01 where skin 0 names Bip01_R_Finger01", () => {
    const skeletons = Object.values(replacedPartOfItem).map(part => partSkeleton(part.sourceObject));
    expect(new Set(skeletons).size).toBe(4);
    expect(scene.skeletons).toHaveLength(4);
    expect(bodySkinZeroNames[27]).toBe("Bip01_R_Finger01");
    expect([1, 2, 3].map(skin => servedBodyPartSkin(skin).jointNames[27])).toEqual(["Bip01_L_Finger01", "Bip01_L_Finger01", "Bip01_L_Finger01"]);
    expect(servedArmorItem(2446).jointNames[27]).toBe("Bip01_L_Finger01");
    expect(servedArmorItem(2446).nativeJoints.length / 4).toBe(212);
  });

  it.each([351, 34, 2446, 1124])("skins every vertex of item %i with body skin 0 bone i for its raw index i, never the skeleton of the part it replaces", async itemId => {
    const item = servedArmorItem(itemId), replaced = replacedPartOfItem[itemId]!;
    const bodySkinZeroSkeleton = partSkeleton("Fighter.MFighter_m001_u"), replacedPartSkeleton = partSkeleton(replaced.sourceObject);
    const bodySkeletons = [...scene.skeletons];
    expect(await actor.bindArmorPartByRawIndex(replaced.sourceObject, await servedArmorPackage(item))).toEqual({ status: "bound" });
    const armorMesh = partMeshes(item.sourceObject)[0]!;
    expect(armorMesh.skeleton).toBe(bodySkinZeroSkeleton);
    if (replaced.skin !== 0) expect(armorMesh.skeleton).not.toBe(replacedPartSkeleton);
    expect(scene.skeletons).toEqual(bodySkeletons);
    expect(partMeshes(replaced.sourceObject).every(mesh => mesh.skeleton === replacedPartSkeleton && !mesh.isEnabled())).toBe(true);
    const boundJoints = Array.from(armorMesh.getVerticesData(VertexBuffer.MatricesIndicesKind)!);
    expect(boundJoints).toEqual(item.nativeJoints);
    expect(Array.from(armorMesh.getVerticesData(VertexBuffer.MatricesWeightsKind)!)).toEqual(Array.from(new Float32Array(item.nativeWeights)));
    const boneNameOfIndex = new Map(bodySkinZeroSkeleton.bones.map(bone => [bone.getIndex(), bone.name]));
    let verticesOffByName = 0;
    for (let vertex = 0; vertex < boundJoints.length / 4; vertex++) {
      const influences = [0, 1, 2, 3].filter(component => item.nativeWeights[vertex * 4 + component]! > 0).map(component => boundJoints[vertex * 4 + component]!);
      for (const rawIndex of influences) expect(boneNameOfIndex.get(rawIndex)).toBe(bodySkinZeroNames[rawIndex]);
      if (influences.some(rawIndex => item.jointNames[rawIndex] !== bodySkinZeroNames[rawIndex])) verticesOffByName += 1;
    }
    expect(verticesOffByName).toBe(verticesOffByNameOfItem[itemId]);
  });

  it(`keeps the default ${replacedPartOfItem[1124]!.sourceObject} the served provenance names for slot 0 while item 1124 boots wait on the export table`, async () => {
    const { bootsCell } = servedArmorRawBoneIndex, boots = servedArmorItem(bootsCell.itemId);
    const source = armorEquippedItemSource(new Map([[bootsCell.itemId, servedBootsLookup()]]), new Map([[bootsCell.catalogId, await servedArmorPackage(boots)]]));
    const lifetime = new AbortController(), reportDiagnostic = vi.fn<(diagnostic: string) => void>(), onArmorPartBound = vi.fn();
    const slots = new NativeEquippedArmorRenderSlots(source, lifetime.signal, reportDiagnostic, onArmorPartBound);
    const bodySkeletons = [...scene.skeletons];
    slots.update(actor, { "body-part:12": bootsCell.itemId }, { asset: body, armorProfile: maleFighterArmorProfile });
    const gap = `item:${bootsCell.itemId} gap: ${armorTextureExportTableUnservedReasonPrefix}${bootsCell.itemId}:0`;
    await vi.waitFor(() => expect(slots.inspection()[0]!.gap).toBe(gap));
    expect(slots.inspection()[0]).toEqual({ slot: 0, status: "default", itemId: bootsCell.itemId, defaultSourceObject: replacedPartOfItem[1124]!.sourceObject,
      catalogId: bootsCell.catalogId, element: 0, armorSourceObject: boots.sourceObject, primaryTexture: bootsCell.armorMeshType.cells[0]!.primaryTexture,
      materialZeroObject: "MFighter.Boots.MFighter_m003_t40_b", gap, namedGaps: [] });
    expect(source.loads).toEqual([bootsCell.catalogId]);
    expect(partMeshes(replacedPartOfItem[1124]!.sourceObject).every(mesh => mesh.isEnabled())).toBe(true);
    expect(partMeshes(boots.sourceObject)).toHaveLength(0);
    expect(scene.skeletons).toEqual(bodySkeletons);
    expect(onArmorPartBound).not.toHaveBeenCalled();
    slots.dispose(); lifetime.abort();
  });
});
