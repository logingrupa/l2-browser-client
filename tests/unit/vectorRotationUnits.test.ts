import { describe, expect, it } from "vitest";
import { rotateAngleAxis, sineTableCosine, VECTOR_ROTATION_CONSTANTS, vectorRotationUnits } from "../../src/shared/math/rotator";

describe("Core FVector::Rotation 0x1014d5c0", () => {
  it("scales atan2 by 65535 / 2pi and truncates", () => {
    expect([VECTOR_ROTATION_CONSTANTS.unitsPerTurn.value, VECTOR_ROTATION_CONSTANTS.radiansPerTurn.value]).toEqual([65535, 2 * Math.PI]);
    expect(vectorRotationUnits({ x: -1, y: 0, z: 0 })).toEqual({ pitch: 0, yaw: 32767, roll: 0 });
    expect(vectorRotationUnits({ x: 0, y: -1, z: 1 })).toEqual({ pitch: 8191, yaw: -16383, roll: 0 });
  });

  it("gives integer zero, not negative zero, for a yaw under one unit", () => {
    expect(Object.is(vectorRotationUnits({ x: 1, y: -1e-6, z: 0 }).yaw, 0)).toBe(true);
  });
});

describe("Core FVector::RotateAngleAxis through the sine table", () => {
  it("turns +Y a quarter turn about X onto +Z with the table cosine left in Y", () => {
    expect(rotateAngleAxis({ x: 0, y: 1, z: 0 }, 0x4000, { x: 1, y: 0, z: 0 })).toEqual({ x: 0, y: sineTableCosine(0x4000), z: 1 });
  });
});
