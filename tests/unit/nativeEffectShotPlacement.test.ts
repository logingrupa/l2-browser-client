import { describe, expect, it } from "vitest";
import { nativeSkillShotPlacement } from "../../src/effects/nativeEffectShotPlacement";

describe("native skill shot placement", () => {
  it("reproduces the pc1b Q7 fixture: Rotation(target - caster) is (0,16383,0) and the Location target - forward * 18 / 2", () => {
    const placement = nativeSkillShotPlacement({ x: 0, y: 0, z: 0 }, { x: 0, y: 100, z: 0 }, 18);
    expect(placement.rotation).toEqual({ pitch: 0, yaw: 16383, roll: 0 });
    expect(placement.location.x).toBeCloseTo(-0.0034514565, 9);
    expect(placement.location).toMatchObject({ y: 91, z: 0 });
  });

  it("refuses a skill shot without finite Locations or with a negative CollisionRadius", () => {
    expect(() => nativeSkillShotPlacement({ x: Number.NaN, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 18)).toThrow("finite Locations");
    expect(() => nativeSkillShotPlacement({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, -1)).toThrow("non-negative target CollisionRadius");
  });
});
