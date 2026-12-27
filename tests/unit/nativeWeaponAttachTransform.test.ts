import { describe, expect, it } from "vitest";
import { orthoRotation, rotationMatrixAxes, unitCoords, unitXBoneShift, weaponAttachmentMatrix, weaponAttachScale, weaponAttachTransformNamedGaps,
  weaponAttachTransformRule, type SourceCoordinateFrame, type SourceVector, type WeaponAttachMatrix } from "../../src/assets/native/nativeWeaponAttachTransform";
import { orthoRotationOr1Q2LiveMFighterSwordBone, servedFFighterCollision, servedMFighterCollision } from "../fixtures/weaponAttachFixture";

const rotatorUnitsPerHalfTurn = 32768;
const offsetFromTruncationBoundaryUnits = 0.37;
const rotatorUnitsPerSineTableEntry = 4;
const eq1bScaleCaseRotators = [[-1052, 12466, -16393], [-338, -11003, -17284]] as const;
const deterministicRotators = [
  ...eq1bScaleCaseRotators,
  ...[-12000, -1052, 0, 338, 9000].flatMap(pitch => [-30000, -11003, 0, 12466, 30000].flatMap(yaw => [-17284, 0, 5000].map(roll => [pitch, yaw, roll] as const))),
] as const;

function radiansOf(units: number): number {
  return (units + offsetFromTruncationBoundaryUnits) * Math.PI / rotatorUnitsPerHalfTurn;
}

function boneFrame([pitch, yaw, roll]: readonly [number, number, number], rootScale: number, origin: SourceVector = [10, -20, 30]): SourceCoordinateFrame {
  const sp = Math.sin(radiansOf(pitch)), cp = Math.cos(radiansOf(pitch)), sy = Math.sin(radiansOf(yaw)), cy = Math.cos(radiansOf(yaw));
  const sr = Math.sin(radiansOf(roll)), cr = Math.cos(radiansOf(roll));
  const stored = (x: number, y: number, z: number): SourceVector => [Math.fround(rootScale * x), Math.fround(rootScale * y), Math.fround(rootScale * z)];
  return {
    origin,
    xAxis: stored(cp * cy, cp * sy, sp),
    yAxis: stored(sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp),
    zAxis: stored(-(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp),
  };
}

const length = (vector: SourceVector) => Math.hypot(vector[0], vector[1], vector[2]);

function transposedAxes(frame: SourceCoordinateFrame): SourceCoordinateFrame {
  const { xAxis, yAxis, zAxis } = frame;
  return { origin: frame.origin, xAxis: [xAxis[0], yAxis[0], zAxis[0]], yAxis: [xAxis[1], yAxis[1], zAxis[1]], zAxis: [xAxis[2], yAxis[2], zAxis[2]] };
}

function matrixOfJointWorldFrame(jointWorldFrame: SourceCoordinateFrame, scale: number, meshOrigin: SourceVector): WeaponAttachMatrix {
  return weaponAttachmentMatrix({ boneCoords: transposedAxes(jointWorldFrame), rootCoords: unitCoords, scale, meshOrigin, boneShift: unitXBoneShift });
}

function scaledYawRootFittedToComposedXAxis(transposedXAxis: SourceVector, composedXAxis: SourceVector, rootScale: number): (vector: SourceVector) => SourceVector {
  const [transposedX, transposedY] = transposedXAxis, [composedX, composedY] = [composedXAxis[0] / rootScale, composedXAxis[1] / rootScale];
  const transposedSquaredLength = transposedX * transposedX + transposedY * transposedY;
  const cosine = (transposedX * composedX + transposedY * composedY) / transposedSquaredLength;
  const sine = (transposedY * composedX - transposedX * composedY) / transposedSquaredLength;
  return vector => [rootScale * (vector[0] * cosine + vector[1] * sine), rootScale * (vector[1] * cosine - vector[0] * sine), rootScale * vector[2]];
}

const dot = (first: SourceVector, second: SourceVector) => first[0] * second[0] + first[1] * second[1] + first[2] * second[2];

const orthoRotationOr1Q1Edges = [
  { input: "X = (-1, +0, 0)", xAxis: [-1, 0, 0], yAxis: [0, -1, 0], zAxis: [0, 0, 1], rotator: { pitch: 0, yaw: 32768, roll: 0 } },
  { input: "X = (-1, -0, 0)", xAxis: [-1, -0, 0], yAxis: [0, -1, 0], zAxis: [0, 0, 1], rotator: { pitch: 0, yaw: -32768, roll: 0 } },
  { input: "X = (1, -1e-4, 0)", xAxis: [1, -1e-4, 0], yAxis: [1e-4, 1, 0], zAxis: [0, 0, 1], rotator: { pitch: 0, yaw: -1, roll: 0 } },
  { input: "X = (0, 0, 1)", xAxis: [0, 0, 1], yAxis: [0, 1, 0], zAxis: [-1, 0, 0], rotator: { pitch: 16384, yaw: 0, roll: 0 } },
] as const;

describe("weapon attach scale from the served collision cylinder", () => {
  it("gives world scale 1 for MFighter 9/23 and 0.95300 for FFighter 8/23.5 through f32(sqrt(r*h))/f32(sqrt(207))", () => {
    expect(weaponAttachScale(servedMFighterCollision)).toMatchObject({ value: 1, collisionRadius: 9, collisionHeight: 23 });
    const female = weaponAttachScale(servedFFighterCollision);
    expect(female.value).toBe(0.953001856803894);
    expect(female.value.toFixed(5)).toBe("0.95300");
    expect(female.formula).toContain("f32(sqrt(207.0))");
    expect(female.formula).toContain("pawn+0x4ec is 0");
  });

  it("refuses a collision dimension that is not finite and positive", () => {
    expect(() => weaponAttachScale({ collisionRadius: 0, collisionHeight: 23 })).toThrow("collision radius");
    expect(() => weaponAttachScale({ collisionRadius: 9, collisionHeight: Number.NaN })).toThrow("collision height");
  });
});

describe("OrthoRotation of the composed bone axes", () => {
  it.each(deterministicRotators)("gives the same integer rotator at root scale 1, 1.03 and 1.2 for pitch %i yaw %i roll %i", (pitch, yaw, roll) => {
    const atUnitScale = orthoRotation(boneFrame([pitch, yaw, roll], 1));
    expect(orthoRotation(boneFrame([pitch, yaw, roll], 1.03))).toEqual(atUnitScale);
    expect(orthoRotation(boneFrame([pitch, yaw, roll], 1.2))).toEqual(atUnitScale);
    for (const component of [atUnitScale.pitch, atUnitScale.yaw, atUnitScale.roll]) expect(Number.isInteger(component)).toBe(true);
    expect(Math.abs(atUnitScale.pitch - pitch)).toBeLessThanOrEqual(1);
    expect(Math.abs(atUnitScale.yaw - yaw)).toBeLessThanOrEqual(1);
    expect(Math.abs(atUnitScale.roll - roll)).toBeLessThanOrEqual(rotatorUnitsPerSineTableEntry);
  });

  it.each(orthoRotationOr1Q1Edges)("gives OR1 q1 edge $input as pitch/yaw/roll $rotator.pitch/$rotator.yaw/$rotator.roll", ({ xAxis, yAxis, zAxis, rotator }) => {
    const { pitch, yaw, roll } = orthoRotation({ xAxis, yAxis, zAxis });
    expect([pitch, yaw, roll + 0]).toEqual([rotator.pitch, rotator.yaw, rotator.roll]);
  });

  it("truncates atan2 * 32768.0 / pi toward zero instead of rounding to nearest or flooring", () => {
    const yawOfUnits = (units: number) => orthoRotation({ xAxis: [Math.cos(units * Math.PI / rotatorUnitsPerHalfTurn), Math.sin(units * Math.PI / rotatorUnitsPerHalfTurn), 0],
      yAxis: [0, 1, 0], zAxis: [0, 0, 1] }).yaw;
    expect(yawOfUnits(1.9)).toBe(1);
    expect(yawOfUnits(-1.9)).toBe(-1);
    expect(yawOfUnits(-0.6) + 0).toBe(0);
  });

  it("drops the low 2 bits of each angle through the (angle >> 2) & 0x3fff sine table index", () => {
    const { rotator } = orthoRotationOr1Q2LiveMFighterSwordBone;
    const lowBitsSet = { pitch: rotator.pitch + 3, yaw: rotator.yaw + 3, roll: rotator.roll + 3 };
    expect(rotationMatrixAxes(lowBitsSet)).toEqual(rotationMatrixAxes(rotator));
    expect(rotationMatrixAxes({ ...rotator, yaw: rotator.yaw + 4 })).not.toEqual(rotationMatrixAxes(rotator));
  });

  it("rebuilds the rotation matrix rows from the GMath sine table as float32 elements", () => {
    const axes = rotationMatrixAxes({ pitch: 0, yaw: 16384, roll: 0 });
    const expectedQuarterTurnYawAxes = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]];
    axes.forEach((axis, axisIndex) => axis.forEach((component, componentIndex) => {
      expect(component).toBeCloseTo(expectedQuarterTurnYawAxes[axisIndex]![componentIndex]!, 6);
      expect(component).toBe(Math.fround(component));
    }));
  });
});

describe("weapon attachment matrix", () => {
  it("drops the root scale from the rotation, sizes the axes by the attach scale alone and keeps the root scale in the position", () => {
    for (const rootScale of [1, 1.03, 1.2]) {
      const bone = boneFrame(eq1bScaleCaseRotators[0], rootScale);
      const matrix = matrixOfJointWorldFrame(bone, weaponAttachScale(servedMFighterCollision).value, [0, 0, 0]);
      for (const axis of matrix.axes) expect(length(axis)).toBeCloseTo(1, 6);
      const offset: SourceVector = [matrix.translation[0] - bone.origin[0], matrix.translation[1] - bone.origin[1], matrix.translation[2] - bone.origin[2]];
      expect(length(offset)).toBeCloseTo(rootScale, 5);
      expect(offset[0] / length(offset)).toBeCloseTo(bone.xAxis[0] / length(bone.xAxis), 5);
    }
    const female = matrixOfJointWorldFrame(boneFrame(eq1bScaleCaseRotators[1], 1.03), weaponAttachScale(servedFFighterCollision).value, [0, 0, 0]);
    for (const axis of female.axes) expect(length(axis)).toBeCloseTo(0.953001856803894, 6);
  });

  it("offsets by the OR1 q2 first column of the live MFighter sword bone coords at unit root coords", () => {
    const { boneCoords, offsetMeshSpace } = orthoRotationOr1Q2LiveMFighterSwordBone;
    const matrix = weaponAttachmentMatrix({ boneCoords, rootCoords: unitCoords, scale: 1, meshOrigin: [0, 0, 0], boneShift: unitXBoneShift });
    const offset = matrix.translation.map((component, index) => component - boneCoords.origin[index]!);
    offset.forEach((component, index) => expect(component).toBeCloseTo(offsetMeshSpace[index]!, 5));
  });

  it.each(orthoRotationOr1Q2LiveMFighterSwordBone.rootScaleCases)(
    "lands the live MFighter sword bone offset $rootScale world units along the forward X its OR1 q2 rotator 2812/20008/16204 reads at root scale $rootScale",
    ({ rootScale, composedXAxis, forwardDotWorldOffset }) => {
      const { boneCoords, attachmentForwardRow, rotator } = orthoRotationOr1Q2LiveMFighterSwordBone;
      const transposed = transposedAxes(boneCoords);
      const throughRoot = scaledYawRootFittedToComposedXAxis(transposed.xAxis, composedXAxis, rootScale);
      const jointWorldFrame = { origin: throughRoot(boneCoords.origin), xAxis: throughRoot(transposed.xAxis), yAxis: throughRoot(transposed.yAxis),
        zAxis: throughRoot(transposed.zAxis) };
      jointWorldFrame.xAxis.forEach((component, index) => expect(component).toBeCloseTo(composedXAxis[index]!, 6));
      const matrix = matrixOfJointWorldFrame(jointWorldFrame, 1, [0, 0, 0]);
      expect(matrix.rotator).toEqual(rotator);
      const [forward] = matrix.axes;
      forward.forEach((component, index) => expect(component).toBeCloseTo(attachmentForwardRow[index]!, 6));
      const worldOffset: SourceVector = [matrix.translation[0] - jointWorldFrame.origin[0], matrix.translation[1] - jointWorldFrame.origin[1],
        matrix.translation[2] - jointWorldFrame.origin[2]];
      expect(length(worldOffset)).toBeCloseTo(rootScale, 5);
      expect(dot(worldOffset, forward) / (length(worldOffset) * length(forward))).toBeCloseTo(forwardDotWorldOffset, 5);
    });

  it("applies the mesh-origin correction because the attachment gate fields are 0, which adds nothing for a zero weapon mesh origin", () => {
    const bone = boneFrame(eq1bScaleCaseRotators[0], 1.03);
    const matrix = matrixOfJointWorldFrame(bone, 1, [0, 0, 0]);
    expect(matrix.originCorrection).toMatchObject({ status: "applied", meshOrigin: [0, 0, 0] });
    if (matrix.originCorrection.status !== "applied") throw new Error("The origin correction did not run.");
    expect(matrix.originCorrection.vector.every(component => component === 0)).toBe(true);
    expect(matrix.originCorrection.gateFields).toContain("EQ-2 q2 9904d5c3");
    expect(matrix.translation).toEqual([Math.fround(bone.origin[0] + bone.xAxis[0]), Math.fround(bone.origin[1] + bone.xAxis[1]),
      Math.fround(bone.origin[2] + bone.xAxis[2])]);
  });

  it("names the unserved pawn DrawScale for a weapon whose mesh origin is not zero and leaves the translation uncorrected", () => {
    const matrix = matrixOfJointWorldFrame(boneFrame(eq1bScaleCaseRotators[0], 1.03), 1, [0, 0, 4]);
    expect(matrix.originCorrection).toMatchObject({ status: "gap", reason: "weapon-attach-origin-correction-draw-scale-unserved", meshOrigin: [0, 0, 4] });
  });

  it("names every unserved transform input", () => {
    expect(weaponAttachTransformNamedGaps).toEqual(["pawn-attach-scale-override-unserved", "pawn-collision-size-source-untraced", "pawn-draw-scale-unserved",
      "gmath-unit-coords-static-only", "attachment-bone-scale-non-uniform-untested", "weapon-attach-live-offline-viewer-fixture-packets",
      "weapon-mesh-texture-pairing-undecoded", "weapon-attach-live-render-unobserved"]);
  });

  it("cites OR1 q1 for the OrthoRotation constants and truncation and OR1 q2 for the first-column unit offset", () => {
    expect(weaponAttachTransformRule).toContain("fmul [0x101d5e60] = 32768.0 at 0x1014ddc1 (yaw), 0x1014de10 (pitch), 0x1014deb5 (roll) before fdiv [0x101d4558] = pi");
    expect(weaponAttachTransformRule).toContain("OR1 q1 16bf6316");
    expect(weaponAttachTransformRule).toContain("= C.Transpose().XAxis, the first column, not the stored XAxis row");
    expect(weaponAttachTransformRule).toContain("OR1 q2 2dc5a515");
    expect(weaponAttachTransformRule).not.toContain("direct Core.dll byte read");
  });

  it("keeps extraRotation zero on slots 10..13 and names the dual-fist slot 11 turn as the only exception", () => {
    expect(weaponAttachTransformRule).toContain("slots 10..13 keep extraRotation zero, only the dual-fist slot 11 adds FRotator(32768,0,0)");
    expect(weaponAttachTransformRule).not.toContain("which slot 10 leaves zero");
  });
});
