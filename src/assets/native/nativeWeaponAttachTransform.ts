import { rotatorAxes, type RotatorUnits } from "../../shared/math/rotator";
import { truncateToInt32 } from "../../shared/math/x87IntegerConversion";

export type SourceVector = readonly [number, number, number];

export interface SourceCoordinateFrame {
  readonly origin: SourceVector;
  readonly xAxis: SourceVector;
  readonly yAxis: SourceVector;
  readonly zAxis: SourceVector;
}

export interface WeaponAttachScaleInputs {
  readonly collisionRadius: number;
  readonly collisionHeight: number;
}

export interface WeaponAttachScale extends WeaponAttachScaleInputs {
  readonly value: number;
  readonly formula: string;
}

export type WeaponAttachOriginCorrection =
  | { readonly status: "applied"; readonly gateFields: string; readonly meshOrigin: SourceVector; readonly vector: SourceVector }
  | { readonly status: "gap"; readonly gateFields: string; readonly meshOrigin: SourceVector; readonly reason: string };

export interface WeaponAttachMatrix {
  readonly rotator: RotatorUnits;
  readonly scale: number;
  readonly translation: SourceVector;
  readonly axes: readonly [SourceVector, SourceVector, SourceVector];
  readonly originCorrection: WeaponAttachOriginCorrection;
}

export const orthoRotationUnitsPerHalfTurn = 32768;
export const orthoRotationHalfTurnRadians = 3.141592653589793;
export const orthoRotationConstantsSource = "FCoords::OrthoRotation Core.dll 9462f87a 0x1014dd90 (EQ-1 q3 5f8f6931 replay): appAtan2 * [0x101d5e60] / [0x101d4558], _ftol2;"
  + " 0x101d5e60 = 32768.0 (file offset 876128, bytes 000000000000e040) and 0x101d4558 = pi (file offset 869720, bytes 182d4454fb210940),"
  + " read from E:/Lineage2-client/system/Core.dll whose SHA-256 9462f87a equals the reference lock";
const collisionScaleReference = 207;

export const weaponAttachScaleFormula = "f32(f32(sqrt(f64(CollisionRadius) * f64(CollisionHeight))) / f32(sqrt(207.0))) while pawn+0x4ec is 0"
  + " (AttachedMeshRender, weapon-attach-bones.json initial-attachment-scale via verified-equipment.md Q7; EQ-1 q2 6a0d2f4d); the scalar replaces the"
  + " weapon mesh Scale through SetScale";
export const weaponAttachOriginGateFields = "attachment instance +0x80 and +0x84 both 0 on sword, bow and shield, live in the offline viewer"
  + " (eq1-q2 e1842c6d, manifest 49fbf800, fixture-supplied User record, no server session)";
export const weaponAttachTransformRule = "C = bone coords with Origin += (1,0,0).TransformVectorBy(C); translation = (P * rootInstanceCoords).Origin and"
  + " rotation = (P.Transpose() * rootInstanceCoords).OrthoRotation() with P = GMath+0x18.ApplyPivot(C); output = ScaleMatrix(scale) *"
  + " FRotationMatrix(rotation) * TranslationMatrix(translation), translation += (-meshOrigin / pawn+0x27c) * output 3x3 when the gate fields are 0;"
  + " RotOrigin is not read (weapon-attach-bones.json displacement-zero-case and attachment-matrix via verified-equipment.md Q7; EQ-1 q3 5f8f6931;"
  + " EQ-1b q3 1df0ebb2: bone axes stay length 1, the root scale lives in root instance coords +0x150; live in the offline viewer MFighter bone"
  + " axes 1.0 and root axes 1.03, eq1-q3 c7147555)";

export const weaponAttachTransformNamedGaps: readonly string[] = [
  "pawn-attach-scale-override-unserved",
  "pawn-collision-size-writer-untraced",
  "pawn-draw-scale-unserved",
  "gmath-unit-coords-static-only",
  "attachment-bone-scale-non-uniform-untested",
  "orthorotation-rotator-emulator-only",
  "weapon-mesh-texture-pairing-undecoded",
  "weapon-attach-live-render-unobserved",
  "weapon-attach-unit-x-coords-convention-inferred",
];

const originCorrectionDrawScaleUnservedReason = "weapon-attach-origin-correction-draw-scale-unserved";

function requirePositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`Weapon attach ${label} must be finite and positive.`);
}

export function weaponAttachScale(inputs: WeaponAttachScaleInputs): WeaponAttachScale {
  requirePositiveFinite(inputs.collisionRadius, "collision radius");
  requirePositiveFinite(inputs.collisionHeight, "collision height");
  const radius = Math.fround(inputs.collisionRadius), height = Math.fround(inputs.collisionHeight);
  const value = Math.fround(Math.fround(Math.sqrt(radius * height)) / Math.fround(Math.sqrt(collisionScaleReference)));
  return { value, formula: weaponAttachScaleFormula, collisionRadius: inputs.collisionRadius, collisionHeight: inputs.collisionHeight };
}

function orthoRotationAngleUnits(radians: number): number {
  return truncateToInt32(radians * orthoRotationUnitsPerHalfTurn / orthoRotationHalfTurnRadians);
}

function productSum(first: SourceVector, second: SourceVector): number {
  return Math.fround((first[1] * second[1] + first[0] * second[0]) + first[2] * second[2]);
}

export function orthoRotation(frame: Pick<SourceCoordinateFrame, "xAxis" | "yAxis" | "zAxis">): RotatorUnits {
  const [xx, xy, xz] = frame.xAxis;
  const yaw = orthoRotationAngleUnits(Math.atan2(xy, xx));
  const pitch = orthoRotationAngleUnits(Math.atan2(xz, Math.sqrt(Math.fround(xx * xx) + Math.fround(xy * xy))));
  const { right } = rotatorAxes({ pitch, yaw, roll: 0 });
  const unrolledYAxis: SourceVector = [Math.fround(right.x), Math.fround(right.y), Math.fround(right.z)];
  const roll = orthoRotationAngleUnits(Math.atan2(productSum(frame.zAxis, unrolledYAxis), productSum(frame.yAxis, unrolledYAxis)));
  return { pitch, yaw, roll };
}

export function rotationMatrixAxes(rotator: RotatorUnits): readonly [SourceVector, SourceVector, SourceVector] {
  const { forward, right, up } = rotatorAxes(rotator);
  const stored = (axis: { x: number; y: number; z: number }): SourceVector => [Math.fround(axis.x), Math.fround(axis.y), Math.fround(axis.z)];
  return [stored(forward), stored(right), stored(up)];
}

function attachmentOrigin(bone: SourceCoordinateFrame): SourceVector {
  return [Math.fround(bone.origin[0] + bone.xAxis[0]), Math.fround(bone.origin[1] + bone.xAxis[1]), Math.fround(bone.origin[2] + bone.xAxis[2])];
}

function scaledAxis(axis: SourceVector, scale: number): SourceVector {
  return [Math.fround(scale * axis[0]), Math.fround(scale * axis[1]), Math.fround(scale * axis[2])];
}

function rowVectorTimesAxes(vector: SourceVector, axes: readonly [SourceVector, SourceVector, SourceVector]): SourceVector {
  const [forward, right, up] = axes;
  const column = (index: 0 | 1 | 2) => Math.fround((vector[0] * forward[index] + vector[1] * right[index]) + vector[2] * up[index]);
  return [column(0), column(1), column(2)];
}

const negatedZeroMeshOriginOverAnyDrawScale: SourceVector = [-0, -0, -0];

export function weaponAttachOriginCorrectionGap(meshOrigin: SourceVector): string | null {
  return meshOrigin.some(component => component !== 0) ? originCorrectionDrawScaleUnservedReason : null;
}

function originCorrection(meshOrigin: SourceVector, axes: readonly [SourceVector, SourceVector, SourceVector]): WeaponAttachOriginCorrection {
  const gap = weaponAttachOriginCorrectionGap(meshOrigin);
  if (gap !== null) return { status: "gap", gateFields: weaponAttachOriginGateFields, meshOrigin, reason: gap };
  return { status: "applied", gateFields: weaponAttachOriginGateFields, meshOrigin, vector: rowVectorTimesAxes(negatedZeroMeshOriginOverAnyDrawScale, axes) };
}

export function weaponAttachmentMatrix(bone: SourceCoordinateFrame, scale: number, meshOrigin: SourceVector): WeaponAttachMatrix {
  requirePositiveFinite(scale, "scale");
  const rotator = orthoRotation(bone);
  const [forward, right, up] = rotationMatrixAxes(rotator);
  const axes = [scaledAxis(forward, scale), scaledAxis(right, scale), scaledAxis(up, scale)] as const;
  const origin = attachmentOrigin(bone), correction = originCorrection(meshOrigin, axes);
  const translation: SourceVector = correction.status === "applied"
    ? [Math.fround(origin[0] + correction.vector[0]), Math.fround(origin[1] + correction.vector[1]), Math.fround(origin[2] + correction.vector[2])] : origin;
  return { rotator, scale, translation, axes, originCorrection: correction };
}
