import { rotatorAxes, rotatorSineFromTable, type RotatorUnits } from "../../shared/math/rotator";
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

export interface WeaponAttachBoneShift {
  readonly displacement: number;
  readonly extraPitch: 0 | 32768;
}

export interface WeaponAttachMatrixInputs {
  readonly boneCoords: SourceCoordinateFrame;
  readonly rootCoords: SourceCoordinateFrame;
  readonly scale: number;
  readonly meshOrigin: SourceVector;
  readonly boneShift: WeaponAttachBoneShift;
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

const orthoRotationUnitsPerHalfTurn = 32768;
const orthoRotationHalfTurnRadians = 3.141592653589793;
const collisionScaleReference = 207;
const rotatorUnitsPerQuarterTurn = 16384;

export const unitCoords: SourceCoordinateFrame = { origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0], zAxis: [0, 0, 1] };
export const unitXBoneShift: WeaponAttachBoneShift = { displacement: 0, extraPitch: 0 };

export const weaponAttachScaleFormula = "f32(f32(sqrt(f64(CollisionRadius) * f64(CollisionHeight))) / f32(sqrt(207.0))) while pawn+0x4ec is 0"
  + " (AttachedMeshRender, weapon-attach-bones.json initial-attachment-scale via verified-equipment.md Q7; EQ-1 q2 6a0d2f4d); the scalar replaces the"
  + " weapon mesh Scale through SetScale";
export const weaponAttachOriginGateFields = "attachment instance +0x80 and +0x84 both 0 on every live weapon and shield of EQ-2 q2 9904d5c3"
  + " (sword, bow, shield, book, dual and dual fist on render slots 10..13, eq1-q2 e1842c6d before it), live in the offline viewer with fixture packets"
  + " (manifest 300aa15e, no server session)";
export const weaponAttachTransformRule = "C = bone coords (instance +0xdc) * FRotator(extraPitch,0,0); slots 10..13 keep extraRotation zero, only the"
  + " dual-fist slot 11 adds FRotator(32768,0,0) (verified-equipment.md Q7, EQ-2 q7 d59432d0), applied to the stored axes and not the origin;"
  + " FCoords stores Origin, XAxis, YAxis, ZAxis and TransformVectorBy dots with each stored axis, so the unit offset (1,0,0).TransformVectorBy(C) ="
  + " (C.XAxis.x, C.YAxis.x, C.ZAxis.x) = C.Transpose().XAxis, the first column, not the stored XAxis row; the client multiplies it by the displacement"
  + " only when the displacement is not 0, so every slot except the dual fist moves the bone origin one full unit along the bone's local X, and the"
  + " dual fist moves it by -e_hand.x on slot 10 and +e_hand.x on slot 11; C.Origin += offset in mesh space before the pivot, stored as f32"
  + " (EQ-2 q2 9904d5c3 0x106c16aa..0x106c1720; OR1 q2 2dc5a515, Engine 4dd2f63c 0x106c16a4, 0x106c16c5, 0x106c16ec, 0x106c1706, 0x106c177e,"
  + " 0x106c17a4); translation = (P * root).Origin = f32((C.Origin - root.Origin) | root axes) and rotation = (P.Transpose() * root).OrthoRotation()"
  + " with P = GMath+0x18.ApplyPivot(C) and root = root instance coords +0x150 carrying the 1.03, so the offset lands 1.03 world units along the"
  + " attachment's own forward X; the runtime passes the Babylon joint world frame as C with unit root coords, its xAxis row being that first column"
  + " through the root; the 13 live final matrices of EQ-2 q2 replay through the live mesh-space bone coords and root coords with every axis and"
  + " origin word equal; output = ScaleMatrix(scale) * FRotationMatrix(rotation) * TranslationMatrix(translation), translation += (-meshOrigin /"
  + " pawn+0x27c) * output 3x3 when the gate fields are 0; RotOrigin is not read; OrthoRotation angle units = int32 truncation toward zero of"
  + " atan2(...) * 32768.0 / pi, fmul [0x101d5e60] = 32768.0 at 0x1014ddc1 (yaw), 0x1014de10 (pitch), 0x1014deb5 (roll) before fdiv [0x101d4558] = pi"
  + " at 0x1014ddc7, 0x1014de19, 0x1014debe, helper 0x1017b700 truncating on its SSE2 and x87 paths, no rounding and no mask, range -32768..32768 with"
  + " both ends reachable (FCoords::OrthoRotation Core 9462f87a 0x1014dd90, OR1 q1 16bf6316); FRotationMatrix (Engine 0x105263f0) reads the GMath sine"
  + " table at (angle >> 2) & 0x3fff and cosine at ((angle + 0x4000) >> 2) & 0x3fff, so the low 2 bits of each angle drop out (OR1 q1; rotator.ts"
  + " fx.sine-table, native dump gmath-sin-cw027f.bin 9893d14b); weapon-attach-bones.json displacement-zero-case and attachment-matrix via"
  + " verified-equipment.md Q7; EQ-1b q3 1df0ebb2: bone axes stay length 1, the root scale lives in root instance coords +0x150; live in the offline"
  + " viewer MFighter bone axes 1.0 and root axes 1.03, eq1-q3 c7147555";

export const weaponAttachTransformNamedGaps: readonly string[] = [
  "pawn-attach-scale-override-unserved",
  "pawn-collision-size-source-untraced",
  "pawn-draw-scale-unserved",
  "gmath-unit-coords-static-only",
  "attachment-bone-scale-non-uniform-untested",
  "weapon-attach-live-offline-viewer-fixture-packets",
  "weapon-mesh-texture-pairing-undecoded",
  "weapon-attach-live-render-unobserved",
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

function storedDot(vector: SourceVector, axis: SourceVector): number {
  return Math.fround(vector[0] * axis[0] + vector[1] * axis[1] + vector[2] * axis[2]);
}

function transformVectorBy(vector: SourceVector, coords: SourceCoordinateFrame): SourceVector {
  return [storedDot(vector, coords.xAxis), storedDot(vector, coords.yAxis), storedDot(vector, coords.zAxis)];
}

function transformPointBy(point: SourceVector, coords: SourceCoordinateFrame): SourceVector {
  const relative: SourceVector = [point[0] - coords.origin[0], point[1] - coords.origin[1], point[2] - coords.origin[2]];
  return transformVectorBy(relative, coords);
}

function storedAxisColumn(coords: SourceCoordinateFrame, column: 0 | 1 | 2): SourceVector {
  return [coords.xAxis[column], coords.yAxis[column], coords.zAxis[column]];
}

function boneCoordsTimesExtraPitch(boneCoords: SourceCoordinateFrame, extraPitch: WeaponAttachBoneShift["extraPitch"]): SourceCoordinateFrame {
  if (extraPitch === 0) return boneCoords;
  const sine = rotatorSineFromTable(extraPitch), cosine = rotatorSineFromTable(extraPitch + rotatorUnitsPerQuarterTurn);
  const pitchCoords: SourceCoordinateFrame = { origin: [0, 0, 0], xAxis: [cosine, 0, sine], yAxis: [0, 1, 0], zAxis: [-sine, 0, cosine] };
  return { origin: boneCoords.origin, xAxis: transformVectorBy(boneCoords.xAxis, pitchCoords), yAxis: transformVectorBy(boneCoords.yAxis, pitchCoords),
    zAxis: transformVectorBy(boneCoords.zAxis, pitchCoords) };
}

function boneOriginPlusShiftedUnitX(boneCoords: SourceCoordinateFrame, displacement: number): SourceVector {
  const unitX = storedAxisColumn(boneCoords, 0), storedDisplacement = Math.fround(displacement);
  const offset: SourceVector = storedDisplacement === 0 ? unitX
    : [Math.fround(unitX[0] * storedDisplacement), Math.fround(unitX[1] * storedDisplacement), Math.fround(unitX[2] * storedDisplacement)];
  const { origin } = boneCoords;
  return [Math.fround(origin[0] + offset[0]), Math.fround(origin[1] + offset[1]), Math.fround(origin[2] + offset[2])];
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

export function weaponAttachmentMatrix(inputs: WeaponAttachMatrixInputs): WeaponAttachMatrix {
  const { rootCoords, scale, meshOrigin, boneShift } = inputs;
  requirePositiveFinite(scale, "scale");
  const boneCoords = boneCoordsTimesExtraPitch(inputs.boneCoords, boneShift.extraPitch);
  const rotator = orthoRotation({ xAxis: transformVectorBy(storedAxisColumn(boneCoords, 0), rootCoords),
    yAxis: transformVectorBy(storedAxisColumn(boneCoords, 1), rootCoords), zAxis: transformVectorBy(storedAxisColumn(boneCoords, 2), rootCoords) });
  const [forward, right, up] = rotationMatrixAxes(rotator);
  const axes = [scaledAxis(forward, scale), scaledAxis(right, scale), scaledAxis(up, scale)] as const;
  const origin = transformPointBy(boneOriginPlusShiftedUnitX(boneCoords, boneShift.displacement), rootCoords);
  const correction = originCorrection(meshOrigin, axes);
  const translation: SourceVector = correction.status === "applied"
    ? [Math.fround(origin[0] + correction.vector[0]), Math.fround(origin[1] + correction.vector[1]), Math.fround(origin[2] + correction.vector[2])] : origin;
  return { rotator, scale, translation, axes, originCorrection: correction };
}
