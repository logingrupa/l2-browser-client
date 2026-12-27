import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Node } from "@babylonjs/core/node";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { sourceFromWorldMatrixColumns } from "../../world/sourceFrame";
import type { NativeBoneAnchor } from "./NativeActor";
import type { WeaponArchiveMeshTransform } from "./nativeWeaponArchiveMeshTransform";
import { unitCoords, unitXBoneShift, weaponAttachmentMatrix, weaponAttachTransformNamedGaps, weaponAttachTransformRule, type SourceCoordinateFrame,
  type WeaponAttachMatrix, type WeaponAttachScale } from "./nativeWeaponAttachTransform";
import type { WeaponAttachRenderSlotRoute } from "./nativeWeaponAttachSlot";

export interface NativeWeaponAttachInspection {
  readonly slot: WeaponAttachRenderSlotRoute["slot"];
  readonly idMode: WeaponAttachRenderSlotRoute["idMode"];
  readonly field: WeaponAttachRenderSlotRoute["field"];
  readonly equipmentSlot: WeaponAttachRenderSlotRoute["equipmentSlot"];
  readonly itemId: number;
  readonly handness: number;
  readonly boneProperty: WeaponAttachRenderSlotRoute["boneProperty"];
  readonly boneName: string;
  readonly meshElement: WeaponAttachRenderSlotRoute["meshElement"];
  readonly rule: string;
  readonly transformRule: string;
  readonly scale: WeaponAttachScale;
  readonly weaponMeshTransform: WeaponArchiveMeshTransform;
  readonly matrix: WeaponAttachMatrix | null;
  readonly namedGaps: readonly string[];
}

export interface NativeWeaponAttachPose {
  follow(): void;
  inspection(): NativeWeaponAttachInspection;
  dispose(): void;
}

const sourceFromWorld = Matrix.FromArray(sourceFromWorldMatrixColumns);
const worldFromSource = sourceFromWorld.clone().invert();

function computeWorldMatricesFromTopAncestor(node: Node): void {
  const chain: Node[] = [];
  for (let current: Node | null = node; current; current = current.parent) chain.unshift(current);
  for (const member of chain) member.computeWorldMatrix(true);
}

function boneCoordsOfJointSourceMatrix(jointSourceMatrix: Matrix): SourceCoordinateFrame {
  const m = jointSourceMatrix.m;
  return { xAxis: [m[0]!, m[4]!, m[8]!], yAxis: [m[1]!, m[5]!, m[9]!], zAxis: [m[2]!, m[6]!, m[10]!], origin: [m[12]!, m[13]!, m[14]!] };
}

function sourceMatrixOf(matrix: WeaponAttachMatrix): Matrix {
  const [forward, right, up] = matrix.axes, translation = matrix.translation;
  return Matrix.FromValues(forward[0], forward[1], forward[2], 0, right[0], right[1], right[2], 0, up[0], up[1], up[2], 0,
    translation[0], translation[1], translation[2], 1);
}

export interface NativeWeaponAttachPoseInputs {
  readonly anchor: NativeBoneAnchor;
  readonly route: WeaponAttachRenderSlotRoute;
  readonly boneName: string;
  readonly scale: WeaponAttachScale;
  readonly weaponMeshTransform: WeaponArchiveMeshTransform;
}

export function createNativeWeaponAttachPose(inputs: NativeWeaponAttachPoseInputs): NativeWeaponAttachPose {
  const { anchor, route, weaponMeshTransform } = inputs;
  const linkedJoint = anchor.root.parent;
  if (!(linkedJoint instanceof TransformNode)) throw new Error("The weapon attach anchor has no linked joint node.");
  const scene: Scene = anchor.root.getScene();
  const cancelledWeaponBakedParent = Matrix.FromArray(weaponMeshTransform.bakedParentMatrix).invert();
  const scaling = new Vector3(), rotation = new Quaternion(), position = new Vector3();
  let matrix: WeaponAttachMatrix | null = null, observer: Observer<Scene> | null = null;
  const follow = () => {
    if (!anchor.isValid()) return;
    computeWorldMatricesFromTopAncestor(linkedJoint);
    const jointWorld = linkedJoint.getWorldMatrix();
    const boneSource = worldFromSource.multiply(jointWorld).multiply(sourceFromWorld);
    matrix = weaponAttachmentMatrix({ boneCoords: boneCoordsOfJointSourceMatrix(boneSource), rootCoords: unitCoords, scale: inputs.scale.value,
      meshOrigin: weaponMeshTransform.meshOrigin, boneShift: unitXBoneShift });
    const weaponRootWorld = cancelledWeaponBakedParent.multiply(sourceFromWorld).multiply(sourceMatrixOf(matrix)).multiply(worldFromSource);
    weaponRootWorld.multiply(jointWorld.clone().invert()).decompose(scaling, rotation, position);
    anchor.root.scaling.copyFrom(scaling);
    anchor.root.rotationQuaternion = (anchor.root.rotationQuaternion ?? new Quaternion()).copyFrom(rotation);
    anchor.root.position.copyFrom(position);
  };
  observer = scene.onBeforeActiveMeshesEvaluationObservable.add(follow);
  follow();
  return {
    follow,
    inspection: () => ({ slot: route.slot, idMode: route.idMode, field: route.field, equipmentSlot: route.equipmentSlot, itemId: route.itemId, handness: route.handness,
      boneProperty: route.boneProperty, boneName: inputs.boneName, meshElement: route.meshElement, rule: route.rule, transformRule: weaponAttachTransformRule,
      scale: inputs.scale, weaponMeshTransform, matrix, namedGaps: [...route.namedGaps, ...weaponAttachTransformNamedGaps] }),
    dispose() { if (observer) scene.onBeforeActiveMeshesEvaluationObservable.remove(observer); observer = null; },
  };
}
