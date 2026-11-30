import type { Scene } from "@babylonjs/core/scene";
import type { Node } from "@babylonjs/core/node";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { sourcePositionToWorld, worldPositionToSource } from "../../world/sourceFrame";
import { nativeFlameSourceMesh } from "./nativeMaterialGraph";

export type NativeFlamePosition = readonly [number, number, number];
export interface NativeFlameBillboardBinding {
  readonly placementId: string;
  readonly root: TransformNode;
  readonly sourceMesh: string;
  readonly sourceMatrix: readonly number[];
  readonly expectedSourceLocation?: NativeFlamePosition;
}
export interface NativeFlameBillboardEvaluation {
  readonly directionNative: NativeFlamePosition;
  readonly yawInteger: number;
  readonly billboardYaw: number;
  readonly sineIndex: number;
  readonly sinFloat32: number;
  readonly cosFloat32: number;
  readonly browserMatrix: readonly number[];
}
export interface NativeFlameBillboardInspection {
  status: "local-numeric-replay-native-parity-unverified";
  disposed: boolean;
  bindingCounts: { requested: number; active: number; released: number; held: number };
  placements: { placementId: string; active: boolean; childCount: number; held: boolean; reason: string | null; billboardYaw: number | null }[];
  numericalModel: string;
  targetPolicy: "explicit-caller-supplied-native-location";
  prePivot: "verified-zero" | "unverified-baked-in-placement-matrix";
  actorYawPolicy: "authored-zero-yaw" | "replace-actor-yaw-native-unverified";
  nativeCamera: "unverified";
  nativeLighting: "unverified";
  nativeParity: "unverified";
}
export interface NativeFlameBillboards {
  update(nativeViewportActorLocation: NativeFlamePosition): void;
  inspect(): NativeFlameBillboardInspection;
  dispose(): void;
}

const maximumFlameBillboardBindings = 4096;
const attachedPlacementRoots = new WeakSet<TransformNode>();
const numericalModelDescription = "Local replay: binary32 position differences; JavaScript Math.atan2 * 65535 / (2*PI), truncation toward zero, +16384, 14-bit sine lookup with binary32 stores. Authored actor yaw replacement (R_billboard * R_actor^T), baked tile PrePivot, native Core CRT/FP precision, viewport actor location and lighting remain unverified.";

function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Native flame billboards: ${message}`);
}
function validatePosition(value: NativeFlamePosition): void {
  requireValue(value.length === 3 && value.every(Number.isFinite), "position must contain three finite coordinates.");
}
export function nativeFlameNativeToBrowser(value: NativeFlamePosition): [number, number, number] {
  validatePosition(value);
  const world = sourcePositionToWorld({ x: value[0], y: value[1], z: value[2] });
  return [world.x, world.y, world.z];
}
export function nativeFlameBrowserToNative(value: NativeFlamePosition): [number, number, number] {
  validatePosition(value);
  const source = worldPositionToSource({ x: value[0], y: value[1], z: value[2] });
  const result: [number, number, number] = [source.x, source.y, source.z];
  validatePosition(result);
  return result;
}

export function nativeFlameSineTableFloat32(index: number): number {
  return Math.fround(Math.sin(((index & 16383) * 2 * Math.PI) / 16384));
}

export function evaluateNativeFlameBillboard(actorLocation: NativeFlamePosition, viewportActorLocation: NativeFlamePosition): NativeFlameBillboardEvaluation | null {
  validatePosition(actorLocation); validatePosition(viewportActorLocation);
  const directionNative = actorLocation.map((value, axis) => Math.fround(viewportActorLocation[axis]! - value)) as [number, number, number];
  requireValue(directionNative.every(Number.isFinite), "direction exceeds the finite binary32 model.");
  const [directionX, directionY] = directionNative;
  if (directionX === 0 && directionY === 0) return null;
  const yawInteger = Math.trunc(Math.atan2(directionY, directionX) * 65535 / (2 * Math.PI));
  const billboardYaw = yawInteger + 16384;
  const sineIndex = (billboardYaw >> 2) & 16383;
  const sinFloat32 = nativeFlameSineTableFloat32(sineIndex);
  const cosFloat32 = nativeFlameSineTableFloat32((billboardYaw + 16384) >> 2);
  return { directionNative, yawInteger, billboardYaw, sineIndex, sinFloat32, cosFloat32,
    browserMatrix: [cosFloat32, 0, sinFloat32, 0, 0, 1, 0, 0, -sinFloat32, 0, cosFloat32, 0, 0, 0, 0, 1] };
}

function sameMatrix(matrix: Matrix, source: readonly number[]): boolean {
  return matrix.asArray().every((value, index) => value === source[index]);
}

function matchConverterYawMatrix(matrix: readonly number[]): { readonly actorCos: number; readonly actorSin: number } | null {
  const scale = matrix[5]!;
  if (!(scale > 0 && matrix[1] === 0 && matrix[3] === 0 && matrix[4] === 0 && matrix[6] === 0 && matrix[7] === 0
    && matrix[9] === 0 && matrix[11] === 0 && matrix[15] === 1)) return null;
  if (Math.fround(matrix[0]!) !== Math.fround(matrix[10]!) || Math.fround(matrix[2]!) !== Math.fround(-matrix[8]!)) return null;
  let angle = Math.atan2(matrix[2]! / scale, matrix[0]! / scale);
  if (angle < 0) angle += 2 * Math.PI;
  const baseIndex = Math.round((angle * 16384) / (2 * Math.PI)) & 16383;
  for (const delta of [0, -1, 1]) {
    const index = (baseIndex + delta) & 16383;
    const cosFloat32 = nativeFlameSineTableFloat32(index + 4096);
    const sinFloat32 = nativeFlameSineTableFloat32(index);
    const matchesFloat64 = matrix[0] === cosFloat32 * scale && matrix[2] === sinFloat32 * scale
      && matrix[8] === -sinFloat32 * scale && matrix[10] === cosFloat32 * scale;
    const matchesFloat32 = Math.fround(matrix[0]!) === Math.fround(cosFloat32 * scale) && Math.fround(matrix[2]!) === Math.fround(sinFloat32 * scale)
      && Math.fround(matrix[8]!) === Math.fround(-sinFloat32 * scale) && Math.fround(matrix[10]!) === Math.fround(cosFloat32 * scale);
    if (matchesFloat64 || matchesFloat32) return { actorCos: cosFloat32, actorSin: sinFloat32 };
  }
  return null;
}

function validateSource(binding: NativeFlameBillboardBinding): { readonly actorCos: number; readonly actorSin: number; readonly prePivotVerified: boolean } {
  requireValue(binding.placementId.length > 0 && binding.sourceMesh === nativeFlameSourceMesh, "placement identity or source mesh is unsupported.");
  const matrix = binding.sourceMatrix;
  requireValue(matrix.length === 16 && matrix.every(Number.isFinite), "source matrix must contain sixteen finite components.");
  const matchedYaw = matchConverterYawMatrix(matrix);
  requireValue(matchedYaw !== null, "source matrix differs from positive uniform scale, converter yaw-only rotation and affine translation.");
  let prePivotVerified = false;
  if (binding.expectedSourceLocation !== undefined) {
    const expectedTranslation = nativeFlameNativeToBrowser(binding.expectedSourceLocation);
    const matchesTranslation = expectedTranslation.every((value, axis) => matrix[12 + axis] === value)
      || expectedTranslation.every((value, axis) => Math.fround(matrix[12 + axis]!) === Math.fround(value));
    requireValue(matchesTranslation, "source matrix translation differs from expected actor location (nonzero PrePivot is unsupported).");
    prePivotVerified = true;
  }
  const pivot = binding.root.getPivotMatrix();
  requireValue(!binding.root.isUsingPostMultiplyPivotMatrix() &&
    (sameMatrix(pivot, matrix) || sameMatrix(pivot, matrix.map(Math.fround))), "placement pretransform differs from its original source matrix.");
  return { ...matchedYaw, prePivotVerified };
}

function billboardWrapperMatrix(evaluation: NativeFlameBillboardEvaluation, actorCos: number, actorSin: number): readonly number[] {
  if (actorCos === 1 && actorSin === 0) return evaluation.browserMatrix;
  const cosComposed = Math.fround(evaluation.cosFloat32 * actorCos + evaluation.sinFloat32 * actorSin);
  const sinComposed = Math.fround(evaluation.sinFloat32 * actorCos - evaluation.cosFloat32 * actorSin);
  return [cosComposed, 0, sinComposed, 0, 0, 1, 0, 0, -sinComposed, 0, cosComposed, 0, 0, 0, 0, 1];
}

interface FlameBillboardRecord {
  placementId: string;
  root: TransformNode;
  originalPivotMatrix: number[];
  actorCos: number;
  actorSin: number;
  prePivotVerified: boolean;
  children: { node: TransformNode; originalParent: Node | null; released: boolean }[];
  wrapper: TransformNode | null;
  active: boolean;
  held: boolean;
  reason: string | null;
  billboardYaw: number | null;
}

export function createNativeFlameBillboards(scene: Scene, bindings: readonly NativeFlameBillboardBinding[], signal: AbortSignal): NativeFlameBillboards {
  signal.throwIfAborted();
  requireValue(!scene.isDisposed && scene.useRightHandedSystem, "requires a live right-handed native section scene.");
  requireValue(bindings.length <= maximumFlameBillboardBindings && new Set(bindings.map(value => value.root)).size === bindings.length && new Set(bindings.map(value => value.placementId)).size === bindings.length,
    "duplicate or excessive placement bindings.");
  const records: FlameBillboardRecord[] = bindings.map(binding => {
    const { root } = binding;
    requireValue(root.getScene() === scene && !root.isDisposed() && root.getClassName() === "TransformNode" && !attachedPlacementRoots.has(root), "placement root is unavailable or already owned.");
    const { actorCos, actorSin, prePivotVerified } = validateSource(binding);
    const children = root.getChildren(undefined, true);
    requireValue(children.length > 0 && children.every(child => child instanceof TransformNode), "placement requires original transform children.");
    requireValue(root.getDescendants().every(node => !(node instanceof TransformNode) || !node.isWorldMatrixFrozen), "frozen descendants cannot follow a reversible billboard wrapper.");
    requireValue([...root.computeWorldMatrix(true).asArray()].every(Number.isFinite), "placement world matrix must be finite.");
    return { placementId: binding.placementId, root, originalPivotMatrix: [...root.getPivotMatrix().asArray()], actorCos, actorSin, prePivotVerified,
      children: (children as TransformNode[]).map(node => ({ node, originalParent: node.parent, released: false })),
      wrapper: null, active: true, held: false, reason: null, billboardYaw: null };
  });
  let disposed = false;
  const release = (entry: FlameBillboardRecord, reason: string | null) => {
    entry.active = false; entry.held = false; entry.reason = reason;
    const wrapper = entry.wrapper;
    if (wrapper) {
      const latestParent = wrapper.parent && !wrapper.parent.isDisposed() ? wrapper.parent : null;
      for (const child of wrapper.getChildren(undefined, true)) {
        const saved = entry.children.find(value => value.node === child);
        const restore = saved && !saved.released && wrapper.parent === entry.root && !entry.root.isDisposed() ? saved.originalParent : latestParent;
        child.parent = restore && !restore.isDisposed() ? restore : null;
      }
      if (!wrapper.isDisposed()) wrapper.dispose(true, false);
      entry.wrapper = null;
    }
    attachedPlacementRoots.delete(entry.root);
  };
  try {
    for (const entry of records) {
      const wrapper = new TransformNode(`native-flame-billboard:${entry.placementId}`, scene);
      entry.wrapper = wrapper;
      wrapper.parent = entry.root;
      for (const child of entry.children) child.node.parent = wrapper;
      attachedPlacementRoots.add(entry.root);
    }
  } catch (error) {
    for (const entry of records) release(entry, "creation-failed");
    throw error;
  }
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose); scene.onDisposeObservable.remove(observer);
    for (const entry of records) if (entry.active || entry.wrapper) release(entry, entry.reason);
  };
  const observer = scene.onDisposeObservable.addOnce(dispose);
  signal.addEventListener("abort", dispose, { once: true });
  if (signal.aborted) dispose();
  const prePivot: NativeFlameBillboardInspection["prePivot"] = records.length > 0 && records.every(entry => entry.prePivotVerified)
    ? "verified-zero" : "unverified-baked-in-placement-matrix";
  const actorYawPolicy: NativeFlameBillboardInspection["actorYawPolicy"] = records.some(entry => entry.actorCos !== 1 || entry.actorSin !== 0)
    ? "replace-actor-yaw-native-unverified" : "authored-zero-yaw";
  return {
    update(target) {
      if (disposed) return;
      validatePosition(target);
      const pending = records.filter(entry => entry.active).map(entry => {
        if (entry.root.isDisposed() || !entry.wrapper || entry.wrapper.isDisposed() || entry.wrapper.parent !== entry.root ||
          entry.root.isUsingPostMultiplyPivotMatrix() || !sameMatrix(entry.root.getPivotMatrix(), entry.originalPivotMatrix)) return { entry, unavailable: true, evaluation: null };
        const world = entry.root.computeWorldMatrix(true).asArray();
        const actor = nativeFlameBrowserToNative([world[12]!, world[13]!, world[14]!]);
        return { entry, unavailable: false, evaluation: evaluateNativeFlameBillboard(actor, target) };
      });
      for (const { entry, unavailable, evaluation } of pending) {
        if (unavailable) { release(entry, "placement-or-wrapper-ownership-changed"); continue; }
        for (const child of entry.children) if (child.node.isDisposed() || child.node.parent !== entry.wrapper) child.released = true;
        if (entry.children.every(child => child.released)) { release(entry, "original-children-reparented-or-disposed"); continue; }
        if (entry.root.getDescendants().some(node => node instanceof TransformNode && node.isWorldMatrixFrozen)) {
          release(entry, "descendant-frozen-after-attachment"); continue;
        }
        entry.held = !evaluation;
        entry.reason = evaluation ? null : "zero-horizontal-direction-native-atan2-unverified";
        if (!evaluation) continue;
        entry.wrapper!.setPreTransformMatrix(Matrix.FromArray(billboardWrapperMatrix(evaluation, entry.actorCos, entry.actorSin)));
        entry.wrapper!.computeWorldMatrix(true);
        entry.billboardYaw = evaluation.billboardYaw;
      }
    },
    inspect() {
      return { status: "local-numeric-replay-native-parity-unverified", disposed,
        bindingCounts: { requested: records.length, active: records.filter(entry => entry.active).length,
          released: records.filter(entry => !entry.active).length, held: records.filter(entry => entry.held).length },
        placements: records.map(entry => ({ placementId: entry.placementId, active: entry.active,
          childCount: entry.children.filter(child => !child.released && !child.node.isDisposed() && child.node.parent === entry.wrapper).length,
          held: entry.held, reason: entry.reason, billboardYaw: entry.billboardYaw })),
        numericalModel: numericalModelDescription, targetPolicy: "explicit-caller-supplied-native-location",
        prePivot, actorYawPolicy, nativeCamera: "unverified", nativeLighting: "unverified", nativeParity: "unverified" };
    },
    dispose,
  };
}
