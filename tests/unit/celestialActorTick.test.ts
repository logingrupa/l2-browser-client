import { describe, expect, it } from "vitest";
import { celestialActorTick, type CelestialActorTickInput } from "../../src/environment/model/celestialActorTick";
import { environmentScale } from "../../src/environment/model/nativeEnvironmentColours";
import type { NativeEnvironmentBlend } from "../../src/environment/model/nativeEnvironmentManager";
import type { TimeScaleSample } from "../../src/environment/model/sampleNativeTimeTables";
import type { Vector3 } from "../../src/shared/math/vector3";
import { celestialBodyOfActor, readCelestialBillboardsDb30Fixtures, type CelestialBillboardFixture } from "../support/celestialBillboardsDb30Fixtures";
import { readDayNightLoadedTables } from "../support/dayNightFixtures";
import { celestialFixturesOf, readEnvironmentTransitionDb10Fixtures } from "../support/environmentTransitionDb10Fixtures";
import { float32Hex } from "../support/movableSunFixtures";

type NumberTriple = readonly [number, number, number];

const celestialInputs = readEnvironmentTransitionDb10Fixtures().celestial.inputs;
const billboards = readCelestialBillboardsDb30Fixtures();
const tables = readDayNightLoadedTables();
const nativeScaleFixedToOne = (): TimeScaleSample => ({ status: "sampled", value: 1 });

function vectorOf([x, y, z]: NumberTriple): Vector3 {
  return { x, y, z };
}

function componentsOf({ x, y, z }: Vector3): NumberTriple {
  return [x, y, z];
}

function fixtureBlend({ activeEnvironmentTypes: [oldType, targetType] }: CelestialBillboardFixture): NativeEnvironmentBlend {
  return { oldType, targetType, weight: 1, oldWeight: 0, transitionPeak: 0 };
}

function billboardTickInput(fixture: CelestialBillboardFixture): CelestialActorTickInput {
  const body = celestialBodyOfActor(fixture.actor);
  const { actorInputs, sharedSkyZone } = billboards;
  return { body, managerHour: fixture.hour, dayPart: fixture.dayPart, phiDegrees: actorInputs.phiDegrees, slopeDegrees: actorInputs.slopeDegrees,
    slopeSignFlipped: actorInputs.slopeSignFlipped, radius: fixture.radius, skyZoneLocation: vectorOf(sharedSkyZone.location),
    scaleProperty: body === "sun" ? actorInputs.sunScale : actorInputs.moonScale,
    scaleAtHour: sampleHour => environmentScale(tables, fixtureBlend(fixture), { transitionStart: fixture.transitionHours[0], transitionEnd: fixture.transitionHours[1] },
      body === "sun" ? "SunScale" : "MoonScale", sampleHour) };
}

function syntheticScaleInput(body: "sun" | "moon", dayPart: 0 | 3, samples: ReadonlyMap<number, TimeScaleSample>): CelestialActorTickInput {
  return { body, managerHour: 0.5, dayPart, phiDegrees: celestialInputs.phiDegrees, slopeDegrees: celestialInputs.slopeDegrees, slopeSignFlipped: false,
    radius: 1, skyZoneLocation: { x: 0, y: 0, z: 0 }, scaleProperty: 1, scaleAtHour: sampleHour => samples.get(sampleHour) ?? { status: "unwritten" } };
}

const readPastTable: TimeScaleSample = { status: "unresolved", reason: "time-scale-read-past-table" };
const sampled = (value: number): TimeScaleSample => ({ status: "sampled", value });

describe("ANSun::Tick 0x105d7580 and ANMoon::Tick 0x105d7b70 against the 16 DB-10 native fixtures", () => {
  const tickFixtures = [...celestialFixturesOf("NSun"), ...celestialFixturesOf("NMoon")];

  it("replays 8 sun and 8 moon rows over both slope sign globals", () => {
    expect(tickFixtures.length).toBe(16);
    expect(new Set(tickFixtures.map(fixture => fixture.slopeFlipGlobal))).toEqual(new Set([0, 1]));
  });

  it.each(tickFixtures.map(fixture => [fixture.consumer, fixture.hour, fixture.slopeFlipGlobal, fixture] as const))(
    "%s at hour %s with slope flip %s writes Location, Rotation and the manager direction word for word", (consumer, _hour, slopeFlipGlobal, fixture) => {
      const result = celestialActorTick({ body: consumer === "NSun" ? "sun" : "moon", managerHour: fixture.hour, dayPart: fixture.dayPart,
        phiDegrees: celestialInputs.phiDegrees, slopeDegrees: celestialInputs.slopeDegrees, slopeSignFlipped: slopeFlipGlobal === 1, radius: fixture.radius,
        skyZoneLocation: vectorOf(fixture.skyZoneLocation), scaleProperty: 1, scaleAtHour: nativeScaleFixedToOne });
      expect(float32Hex(componentsOf(result.actorLocation))).toEqual(float32Hex(fixture.location));
      expect(float32Hex(componentsOf(result.managerDirection))).toEqual(float32Hex(fixture.managerDirection));
      expect([result.rotation.pitch, result.rotation.yaw, result.rotation.roll]).toEqual(fixture.rotationPitchYawRoll);
    });
});

describe("shared sky tick centre and DrawScale against DB-30 and DB-32", () => {
  it("centres on skylevel.SkyZoneInfo0 at the DB-32 words", () => {
    const { sharedSkyZone } = billboards;
    expect(sharedSkyZone.zoneName).toBe("skylevel.SkyZoneInfo0");
    expect(sharedSkyZone.locationWords).toEqual(["0x43a25780", "0x48811e6b", "0x46bfb010"]);
    expect([...new Uint32Array(Float32Array.from(sharedSkyZone.location).buffer)]).toEqual(sharedSkyZone.locationWords.map(Number));
  });

  it.each(billboards.fixtures.map(fixture => [fixture.actor, fixture.hour, fixture] as const))("%s at hour %s ticks to the DB-30 billboard centre", (_actor, _hour, fixture) => {
    expect(float32Hex(componentsOf(celestialActorTick(billboardTickInput(fixture)).actorLocation))).toEqual(float32Hex(fixture.actorCenter));
  });

  it.each(billboards.fixtures.map(fixture => [fixture.actor, fixture.hour, fixture] as const))("%s at hour %s gives the DB-30 tickDrawScale", (_actor, _hour, fixture) => {
    expect(celestialActorTick(billboardTickInput(fixture)).drawScale).toEqual({ status: "resolved", value: fixture.tickDrawScale });
  });
});

describe("scale getter local of the celestial Tick", () => {
  it("keeps the fld1 local when no sample writes it", () => {
    expect(celestialActorTick(syntheticScaleInput("moon", 3, new Map())).drawScale).toEqual({ status: "resolved", value: 1 });
  });

  it("lets the day part 3 sun sample at 6 overwrite an unresolved hour sample", () => {
    const samples = new Map([[0.5, readPastTable], [6, sampled(2)]]);
    expect(celestialActorTick(syntheticScaleInput("sun", 3, samples)).drawScale).toEqual({ status: "resolved", value: 16 });
  });

  it("keeps an unresolved hour sample when the moon sample at 0 writes nothing", () => {
    expect(celestialActorTick(syntheticScaleInput("moon", 0, new Map([[0.5, readPastTable]]))).drawScale).toEqual(readPastTable);
  });

  it("lets the moon sample at 0 overwrite the hour sample outside day part 3", () => {
    const samples = new Map([[0.5, sampled(3)], [0, sampled(4.5)]]);
    expect(celestialActorTick(syntheticScaleInput("moon", 0, samples)).drawScale).toEqual({ status: "resolved", value: 4.5 });
  });
});
