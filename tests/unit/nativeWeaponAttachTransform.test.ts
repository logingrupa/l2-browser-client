import { describe, expect, it } from "vitest";
import { orthoRotation, rotationMatrixAxes, weaponAttachmentMatrix, weaponAttachScale, weaponAttachTransformNamedGaps, weaponAttachTransformRule,
  type SourceCoordinateFrame, type SourceVector } from "../../src/assets/native/nativeWeaponAttachTransform";
import { servedFFighterCollision, servedMFighterCollision } from "../fixtures/weaponAttachFixture";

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
      const matrix = weaponAttachmentMatrix(bone, weaponAttachScale(servedMFighterCollision).value, [0, 0, 0]);
      for (const axis of matrix.axes) expect(length(axis)).toBeCloseTo(1, 6);
      const offset: SourceVector = [matrix.translation[0] - bone.origin[0], matrix.translation[1] - bone.origin[1], matrix.translation[2] - bone.origin[2]];
      expect(length(offset)).toBeCloseTo(rootScale, 5);
      expect(offset[0] / length(offset)).toBeCloseTo(bone.xAxis[0] / length(bone.xAxis), 5);
    }
    const female = weaponAttachmentMatrix(boneFrame(eq1bScaleCaseRotators[1], 1.03), weaponAttachScale(servedFFighterCollision).value, [0, 0, 0]);
    for (const axis of female.axes) expect(length(axis)).toBeCloseTo(0.953001856803894, 6);
  });

  it("applies the mesh-origin correction because the attachment gate fields are 0, which adds nothing for a zero weapon mesh origin", () => {
    const bone = boneFrame(eq1bScaleCaseRotators[0], 1.03);
    const matrix = weaponAttachmentMatrix(bone, 1, [0, 0, 0]);
    expect(matrix.originCorrection).toMatchObject({ status: "applied", meshOrigin: [0, 0, 0] });
    if (matrix.originCorrection.status !== "applied") throw new Error("The origin correction did not run.");
    expect(matrix.originCorrection.vector.every(component => component === 0)).toBe(true);
    expect(matrix.originCorrection.gateFields).toContain("eq1-q2 e1842c6d");
    expect(matrix.translation).toEqual([Math.fround(bone.origin[0] + bone.xAxis[0]), Math.fround(bone.origin[1] + bone.xAxis[1]),
      Math.fround(bone.origin[2] + bone.xAxis[2])]);
  });

  it("names the unserved pawn DrawScale for a weapon whose mesh origin is not zero and leaves the translation uncorrected", () => {
    const matrix = weaponAttachmentMatrix(boneFrame(eq1bScaleCaseRotators[0], 1.03), 1, [0, 0, 4]);
    expect(matrix.originCorrection).toMatchObject({ status: "gap", reason: "weapon-attach-origin-correction-draw-scale-unserved", meshOrigin: [0, 0, 4] });
  });

  it("names every unserved transform input", () => {
    expect(weaponAttachTransformNamedGaps).toEqual(["pawn-attach-scale-override-unserved", "pawn-collision-size-writer-untraced", "pawn-draw-scale-unserved",
      "gmath-unit-coords-static-only", "attachment-bone-scale-non-uniform-untested", "orthorotation-rotator-emulator-only",
      "weapon-mesh-texture-pairing-undecoded", "weapon-attach-live-render-unobserved", "weapon-attach-unit-x-coords-convention-inferred",
      "orthorotation-half-turn-constant-byte-read-unconfirmed"]);
  });

  it("states where the OrthoRotation half-turn constants come from and keeps the 32768.0 byte read pending REA confirmation", () => {
    expect(weaponAttachTransformRule).toContain("0x101d4558 = pi (verified-sky-texrotator.md)");
    expect(weaponAttachTransformRule).toContain("0x101d5e60 = 32768.0 from a direct Core.dll byte read (file offset 876128, bytes 000000000000e040) pending REA confirmation");
  });
});
