import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { NativeBoneAnchor } from "../../src/assets/native/NativeActor";
import { createNativeWeaponAttachPose } from "../../src/assets/native/nativeWeaponAttachPose";
import { resolveWeaponAttachRenderSlots, weaponAttachRouteNamedGapsOfSlot, type WeaponAttachRenderSlotRoute } from "../../src/assets/native/nativeWeaponAttachSlot";
import { weaponAttachScale, weaponAttachTransformNamedGaps } from "../../src/assets/native/nativeWeaponAttachTransform";
import type { WeaponArchiveMeshTransform } from "../../src/assets/native/nativeWeaponArchiveMeshTransform";
import { sourceFromWorldMatrixColumns } from "../../src/world/sourceFrame";
import { servedBastardSwordMeshTransform, servedFFighterCollision, servedMFighterBakedParentMatrix, servedMFighterCollision,
  servedWeapongrpRowOfItem } from "../fixtures/weaponAttachFixture";

const releases: (() => void)[] = [];
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });

const sourceFromWorld = Matrix.FromArray(sourceFromWorldMatrixColumns);
const worldFromSource = sourceFromWorld.clone().invert();
const servedSwordTransform: WeaponArchiveMeshTransform = { meshOrigin: [0, 0, 0], meshScale: [1, 1, 1], rotOrigin: [0, 0, 0],
  bakedParentMatrix: servedBastardSwordMeshTransform.gltfParentMatrix };

async function swordRoute(): Promise<WeaponAttachRenderSlotRoute> {
  const [route] = (await resolveWeaponAttachRenderSlots({ "body-part:7": 7826 }, servedWeapongrpRowOfItem, "object-id")).slots;
  if (route?.status !== "routed") throw new Error("sword 7826 in R does not route to render slot 10");
  return route;
}

function rig() {
  const engine = new NullEngine(), scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const entity = new TransformNode("entity", scene);
  entity.position.set(3, 0.5, -2); entity.rotation.y = 0.7;
  const bakedParent = new TransformNode("NativeMeshOriginRotationScale", scene);
  bakedParent.parent = entity;
  Matrix.FromArray(servedMFighterBakedParentMatrix).decompose(bakedParent.scaling, bakedParent.rotationQuaternion = new Quaternion(), bakedParent.position);
  const joint = new TransformNode("Weapon_R_Bone", scene);
  joint.parent = bakedParent;
  joint.position.set(0.026915, 0.0121851, -0.00524385);
  joint.rotationQuaternion = new Quaternion(-0.526139, -0.501185, -0.476663, -0.494756).normalize();
  const anchorRoot = new TransformNode("anchor", scene);
  anchorRoot.parent = joint;
  const anchor: NativeBoneAnchor = { root: anchorRoot, isValid: () => !anchorRoot.isDisposed(), ownerLastDrawnFrameId: () => null, inspection: () => { throw new Error("unused"); },
    dispose: () => anchorRoot.dispose(true) };
  return { scene, entity, joint, anchorRoot, anchor };
}

function decomposedWorld(node: TransformNode) {
  node.computeWorldMatrix(true);
  const scaling = new Vector3(), rotation = new Quaternion(), position = new Vector3();
  node.getWorldMatrix().decompose(scaling, rotation, position);
  return { scaling, rotation, position };
}

function sourceAxesOf(world: Matrix) {
  const source = worldFromSource.multiply(world).multiply(sourceFromWorld), m = source.m;
  return { xAxis: new Vector3(m[0], m[1], m[2]), origin: new Vector3(m[12], m[13], m[14]) };
}

describe("native weapon attach pose", () => {
  it("sizes the weapon by the attach scale alone, keeps the 1.03 root scale in the position and cancels the identity weapon baked parent", async () => {
    const { joint, anchorRoot, anchor } = rig();
    const pose = createNativeWeaponAttachPose({ anchor, route: await swordRoute(), boneName: "Weapon_R_Bone",
      scale: weaponAttachScale(servedMFighterCollision), weaponMeshTransform: servedSwordTransform });
    releases.push(() => pose.dispose());
    const jointWorld = decomposedWorld(joint), weaponWorld = decomposedWorld(anchorRoot);
    for (const component of jointWorld.scaling.asArray()) expect(component).toBeCloseTo(1.03, 5);
    for (const component of weaponWorld.scaling.asArray()) expect(component).toBeCloseTo(1, 5);
    const bone = sourceAxesOf(joint.getWorldMatrix()), weapon = sourceAxesOf(anchorRoot.getWorldMatrix());
    const offset = weapon.origin.subtract(bone.origin);
    expect(offset.length()).toBeCloseTo(1.03, 4);
    expect(Vector3.Dot(offset.normalizeToNew(), bone.xAxis.normalizeToNew())).toBeCloseTo(1, 5);
    expect(Math.abs(Quaternion.Dot(weaponWorld.rotation, jointWorld.rotation))).toBeCloseTo(1, 5);
    const inspection = pose.inspection();
    expect(inspection).toMatchObject({ slot: 10, idMode: "object-id", field: "right-hand", itemId: 7826, boneProperty: "RightHandBone", boneName: "Weapon_R_Bone",
      scale: { value: 1, collisionRadius: 9, collisionHeight: 23 }, matrix: { originCorrection: { status: "applied", meshOrigin: [0, 0, 0] } } });
    expect(inspection.namedGaps).toEqual([...weaponAttachRouteNamedGapsOfSlot[10], ...weaponAttachTransformNamedGaps]);
  });

  it("gives the FFighter weapon world scale 0.95300 from its served collision", async () => {
    const { anchorRoot, anchor } = rig();
    const pose = createNativeWeaponAttachPose({ anchor, route: await swordRoute(), boneName: "Weapon_R_Bone",
      scale: weaponAttachScale(servedFFighterCollision), weaponMeshTransform: servedSwordTransform });
    releases.push(() => pose.dispose());
    for (const component of decomposedWorld(anchorRoot).scaling.asArray()) expect(component.toFixed(5)).toBe("0.95300");
  });

  it("cancels a weapon baked parent that carries a RotOrigin turn and an offset, so the baked parent and weapon root compose to the native output", async () => {
    const { anchorRoot, anchor } = rig();
    const bakedParent = Matrix.Compose(new Vector3(1, 1, 1), Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2), new Vector3(0.01, 0.02, -0.03));
    const pose = createNativeWeaponAttachPose({ anchor, route: await swordRoute(), boneName: "Weapon_R_Bone", scale: weaponAttachScale(servedMFighterCollision),
      weaponMeshTransform: { ...servedSwordTransform, bakedParentMatrix: Array.from(bakedParent.asArray()) } });
    releases.push(() => pose.dispose());
    anchorRoot.computeWorldMatrix(true);
    const nativeOutput = bakedParent.multiply(anchorRoot.getWorldMatrix());
    const matrix = pose.inspection().matrix!;
    const expected = sourceFromWorld.multiply(Matrix.FromValues(...matrix.axes[0], 0, ...matrix.axes[1], 0, ...matrix.axes[2], 0, ...matrix.translation, 1))
      .multiply(worldFromSource);
    nativeOutput.asArray().forEach((value, index) => expect(value).toBeCloseTo(expected.asArray()[index]!, 5));
  });

  it("follows the animated bone on every active mesh evaluation and stops after dispose", async () => {
    const { scene, joint, anchorRoot, anchor } = rig();
    new FreeCamera("camera", new Vector3(0, 1, -5), scene);
    const pose = createNativeWeaponAttachPose({ anchor, route: await swordRoute(), boneName: "Weapon_R_Bone",
      scale: weaponAttachScale(servedMFighterCollision), weaponMeshTransform: servedSwordTransform });
    const before = pose.inspection().matrix!.rotator;
    joint.rotationQuaternion = Quaternion.RotationAxis(Vector3.Right(), 0.4).multiply(joint.rotationQuaternion!);
    scene.render();
    const followed = pose.inspection().matrix!.rotator;
    expect(followed).not.toEqual(before);
    expect(Math.abs(Quaternion.Dot(decomposedWorld(anchorRoot).rotation, decomposedWorld(joint).rotation))).toBeCloseTo(1, 5);
    pose.dispose();
    joint.rotationQuaternion = Quaternion.RotationAxis(Vector3.Right(), -0.4).multiply(joint.rotationQuaternion);
    scene.render();
    expect(pose.inspection().matrix!.rotator).toEqual(followed);
  });
});
