import { describe, expect, it } from "vitest";
import { celestialTiltedVector } from "../../src/environment/model/celestialTiltedVector";
import { moonAngles, sunAngles } from "../../src/environment/model/nativeSunMoonDirection";
import { float32NormalizeVector } from "../../src/shared/math/vector3";
import { celestialFixturesOf, readEnvironmentTransitionDb10Fixtures } from "../support/environmentTransitionDb10Fixtures";
import { float32Hex } from "../support/movableSunFixtures";

const radiansPerSunHour = 0.17453292519943295;
const radiansPerMoonHour = 0.5235987755982988;
const quarterTurn = 1.5707963267948966;
const belowHorizon = -3.1415927410125732;

describe("GetSunModifierInfo 0x10514420", () => {
  it.each([[5, Math.fround((5 - 6) * radiansPerSunHour - quarterTurn)], [23.5, Math.fround((23.5 - 6) * radiansPerSunHour - quarterTurn)],
    [0.5, Math.fround((0.5 + 24 - 6) * radiansPerSunHour - quarterTurn)], [1, belowHorizon], [4.5, belowHorizon], [24, belowHorizon]])(
    "gives theta at hour %s", (hour, theta) => {
      expect(sunAngles(hour, 180).theta).toBe(theta);
    });

  it("derives phi from the manager degrees and leaves the third output 0", () => {
    expect(sunAngles(12, 180)).toEqual({ theta: Math.fround(6 * radiansPerSunHour - quarterTurn), phi: Math.fround(Math.PI), zeroedThirdOutput: 0 });
  });
});

describe("GetMoonModifierInfo 0x105144e0", () => {
  it("uses the formula at exactly hour 23", () => {
    expect(moonAngles(23, 180).theta).toBe(Math.fround(23 * radiansPerMoonHour - quarterTurn));
  });

  it.each([7, 12, 22.5])("is below the horizon at hour %s", hour => {
    expect(moonAngles(hour, 180).theta).toBe(belowHorizon);
  });

  it.each([0, 6.5, 23.5])("uses h * pi / 6 - pi / 2 at hour %s", hour => {
    expect(moonAngles(hour, 180).theta).toBe(Math.fround(Math.fround(hour) * radiansPerMoonHour - quarterTurn));
  });
});

const celestialInputs = readEnvironmentTransitionDb10Fixtures().celestial.inputs;

describe("GetMoonModifierInfo 0x105144e0 against the 5 DB-10 native boundary fixtures", () => {
  it.each(celestialFixturesOf("GetMoonModifierInfo").map(fixture => [fixture.hour, fixture] as const))("gives theta and phi word for word at hour %s", (_hour, fixture) => {
    const angles = moonAngles(fixture.hour, celestialInputs.phiDegrees);
    expect(float32Hex([angles.theta, angles.phi])).toBe(float32Hex([fixture.thetaRadians, fixture.phiRadians]));
  });
});

describe("direction helper 0x10514560 against the 8 DB-10 GetSunLightDirection fixtures", () => {
  const sunHoursFromDb4Helper = { start: 6, end: 24 };

  it.each(celestialFixturesOf("GetSunLightDirection").map(fixture => [fixture.hour, fixture.slopeFlipGlobal, fixture] as const))(
    "is the outward unit tilted vector of the body the helper picks at hour %s with slope flip %s", (hour, slopeFlipGlobal, fixture) => {
      const angles = sunHoursFromDb4Helper.start <= hour && hour < sunHoursFromDb4Helper.end
        ? sunAngles(hour, celestialInputs.phiDegrees) : moonAngles(hour, celestialInputs.phiDegrees);
      const direction = float32NormalizeVector(celestialTiltedVector({ angles, radius: 1, slopeDegrees: celestialInputs.slopeDegrees,
        slopeSignFlipped: slopeFlipGlobal === 1 }));
      expect(float32Hex([direction.x, direction.y, direction.z])).toBe(float32Hex(fixture.direction));
    });
});
