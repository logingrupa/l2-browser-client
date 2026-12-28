import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { Scene } from "@babylonjs/core/scene";
import { NativeActor } from "../../src/assets/native/NativeActor";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { armorRawBoneIndexFixturePath, servedArmorPackage, servedArmorRawBoneIndex, servedMFighterBodyPackage, type ServedArmorRawBoneIndexItem }
  from "../fixtures/armorRawBoneIndexFixture";

const defaultPartOfItem: Readonly<Record<number, string>> = { 34: "Fighter.MFighter_m001_l", 351: "Fighter.MFighter_m001_u", 2446: "Fighter.MFighter_m001_g" };
const verticesOffByNameOfItem: Readonly<Record<number, number>> = { 34: 0, 351: 0, 2446: 19 };

function servedItem(itemId: number): ServedArmorRawBoneIndexItem {
  const item = servedArmorRawBoneIndex.items.find(candidate => candidate.itemId === itemId);
  if (!item) throw new Error(`${armorRawBoneIndexFixturePath} has no item ${itemId}`);
  return item;
}

describe(`armor bound by raw bone index on the served ${armorRawBoneIndexFixturePath}`, () => {
  let engine: NullEngine, scene: Scene, actor: NativeActor;
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    actor = await NativeActor.create(scene, await servedMFighterBodyPackage(), unlistedActorMaterialPrograms, new AbortController().signal);
  });
  afterEach(() => { actor.dispose(); scene.dispose(); engine.dispose(); });

  it.each([34, 351, 2446])("skins every vertex of item %i with body skin 0 bone i for its raw index i, never the bone of the same name", async itemId => {
    const item = servedItem(itemId), bodyNames = servedArmorRawBoneIndex.body.jointNames;
    const bodySkeleton = scene.meshes.find(mesh => mesh.name === "MFighter_m001_u" && mesh.getTotalVertices() > 0)!.skeleton!;
    expect(await actor.bindArmorPartByRawIndex(defaultPartOfItem[itemId]!, await servedArmorPackage(item))).toEqual({ status: "bound" });
    const armorName = item.sourceObject.split(".").at(-1)!;
    const armorMesh = scene.meshes.find(mesh => mesh.name === armorName && mesh.getTotalVertices() > 0)!;
    expect(armorMesh.skeleton).toBe(bodySkeleton);
    expect(scene.skeletons).toEqual([bodySkeleton]);
    const boundJoints = Array.from(armorMesh.getVerticesData(VertexBuffer.MatricesIndicesKind)!);
    expect(boundJoints).toEqual(item.nativeJoints);
    expect(Array.from(armorMesh.getVerticesData(VertexBuffer.MatricesWeightsKind)!)).toEqual(Array.from(new Float32Array(item.nativeWeights)));
    const boneNameOfIndex = new Map(bodySkeleton.bones.map(bone => [bone.getIndex(), bone.name]));
    let verticesOffByName = 0;
    for (let vertex = 0; vertex < boundJoints.length / 4; vertex++) {
      const influences = [0, 1, 2, 3].filter(component => item.nativeWeights[vertex * 4 + component]! > 0).map(component => boundJoints[vertex * 4 + component]!);
      for (const rawIndex of influences) expect(boneNameOfIndex.get(rawIndex)).toBe(bodyNames[rawIndex]);
      if (influences.some(rawIndex => item.jointNames[rawIndex] !== bodyNames[rawIndex])) verticesOffByName += 1;
    }
    expect(verticesOffByName).toBe(verticesOffByNameOfItem[itemId]);
    expect(scene.meshes.filter(mesh => mesh.name === defaultPartOfItem[itemId]!.split(".").at(-1)).every(mesh => !mesh.isEnabled())).toBe(true);
  });

  it("names index 27 Bip01_R_Finger01 in the body and Bip01_L_Finger01 in item 2446, so a bind by name would move its vertices to the other hand", () => {
    expect(servedArmorRawBoneIndex.body.jointNames[27]).toBe("Bip01_R_Finger01");
    expect(servedItem(2446).jointNames[27]).toBe("Bip01_L_Finger01");
    expect(servedItem(2446).nativeJoints.length / 4).toBe(212);
  });
});
