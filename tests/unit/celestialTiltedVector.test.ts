import { describe, expect, it } from "vitest";
import { celestialTiltedVector } from "../../src/environment/model/celestialTiltedVector";
import { sunAngles } from "../../src/environment/model/nativeSunMoonDirection";

describe("celestial tilted orbit vector of ANSun::Tick 0x105d7580, ANMoon::Tick 0x105d7b70 and ANMovableSunLight::Tick 0x105d8150", () => {
  it("multiplies sin theta by the radius in double before the phi factor", () => {
    const angles = sunAngles(12, 180);
    const sineThetaTimesRadius = Math.sin(angles.theta) * 350;
    expect(celestialTiltedVector({ angles, radius: 350, slopeDegrees: 0, slopeSignFlipped: false })).toEqual({
      x: Math.fround(Math.cos(angles.phi) * sineThetaTimesRadius), y: Math.fround(Math.sin(angles.phi) * sineThetaTimesRadius),
      z: Math.fround(Math.cos(angles.theta) * 350) });
  });

  it("mirrors the slope rotation when the sign global is set", () => {
    const input = { angles: sunAngles(12, 180), radius: 1, slopeDegrees: 30 };
    const unflipped = celestialTiltedVector({ ...input, slopeSignFlipped: false });
    const flipped = celestialTiltedVector({ ...input, slopeSignFlipped: true });
    expect(flipped.x).toBe(unflipped.x);
    expect(Math.sign(flipped.y)).toBe(-Math.sign(unflipped.y));
  });
});
