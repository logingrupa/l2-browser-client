import { describe, expect, it } from "vitest";
import { bearingRotation, vectorRotation } from "../../src/environment/model/lightmapRebuild/rotatorVector";
import { headingTowards } from "../../src/scene/world/movement/pawnHeadingTowards";

describe("bearing rotation", () => {
  it("reproduces the pc1b Q7 fixture: Rotation(target - caster) is (0,16383,0)", () => {
    expect(bearingRotation({ x: 0, y: 0, z: 0 }, { x: 0, y: 100, z: 0 })).toEqual({ pitch: 0, yaw: 16383, roll: 0 });
  });

  it("rotates the float32 difference of the two Locations", () => {
    const from = { x: 0.1, y: 16777217, z: 0 }, to = { x: 0.3, y: 0, z: 1e-9 };
    expect(bearingRotation(from, to)).toEqual(vectorRotation([Math.fround(to.x - from.x), Math.fround(to.y - from.y), Math.fround(to.z - from.z)]));
  });

  it("gives the pawn heading as the masked bearing yaw", () => {
    const from = { x: 10, y: 0, z: 0 }, to = { x: 10, y: -100, z: 5 };
    expect(headingTowards(from, to)).toBe(bearingRotation(from, to).yaw & 65535);
    expect(headingTowards(from, to)).toBeGreaterThan(32767);
  });
});
