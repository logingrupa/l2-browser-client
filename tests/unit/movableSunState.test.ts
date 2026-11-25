import { describe, expect, it } from "vitest";
import type { DayPart } from "../../src/environment/model/nativeEnvironmentManager";
import { movableSunState } from "../../src/scene/world/lighting/movableSunState";
import { resolveShadowLight, type RebuildLightEnvironment } from "../../src/scene/world/lighting/rebuildShadowLights";
import { staticMeshHourlyLightingFrame } from "../../src/scene/world/lighting/staticMeshHourlyLightingFrame";
import { hourlyEnvironmentAt } from "../support/hourlyLightingInputsFixture";
import { movableSunLightFields, rebuildEnvironmentAtHourSix, rebuildLightActor } from "../support/lightmapRebuildFixture";
import { float32Hex, readMovableSunFixtures } from "../support/movableSunFixtures";
import { readStaticMeshLightingFixtures } from "../support/staticMeshLightingFixtures";

const { setup, hours, liveHours } = readMovableSunFixtures();
const middayDayPart: DayPart = 1;

const environmentAt = (hour: number, dayPart: DayPart) => ({ hour, dayPart, celestialPhiDegrees: setup.celestialPhiDegrees, slopeSunAngle: setup.slopeSunAngle,
  frozen: { value: false, verified: false } });
const rotationTriple = ({ pitch, yaw, roll }: { readonly pitch: number; readonly yaw: number; readonly roll: number }) => [pitch, yaw, roll];

describe("movable sun state: ANMovableSunLight::Tick 0x105d8150 then Rotation.Vector() at dyn+0x14 (RM-32)", () => {
  it.each(hours.map(row => [row.hour, row] as const))("matches the native rotation and direction bits at hour %f", (_hour, row) => {
    const sun = movableSunState(environmentAt(row.hour, row.dayPart));
    expect(rotationTriple(sun.rotation)).toEqual(row.rotation);
    expect(float32Hex(sun.direction)).toBe(row.directionHex);
  });

  it.each(liveHours.map(row => [row.run, row] as const))("matches the %s RM-28 capture at its RM-32 inverted live hour", (_run, row) => {
    const sun = movableSunState(environmentAt(row.hour, middayDayPart));
    expect(rotationTriple(sun.rotation)).toEqual(row.rotation);
    expect(float32Hex(sun.direction)).toBe(row.directionHex);
  });

  it.each(readStaticMeshLightingFixtures().fixtures.map(fixture => [fixture.hour, fixture] as const))("matches the RM-10 rotation and direction at hour %f",
    (_hour, fixture) => {
      const sun = movableSunState(environmentAt(fixture.hour, middayDayPart));
      expect(rotationTriple(sun.rotation)).toEqual(fixture.rotation);
      expect(Array.from(sun.direction)).toEqual(fixture.direction);
    });
});

describe("one movable sun owner for the BSP sun lightmap and the static mesh hourly term", () => {
  it.each(liveHours.map(row => [row.run, row] as const))("gives both the RM-28 %s direction from the same environment", (_run, row) => {
    const environment: RebuildLightEnvironment = { ...rebuildEnvironmentAtHourSix, hour: row.hour, dayPart: middayDayPart };
    const frame = staticMeshHourlyLightingFrame(hourlyEnvironmentAt(row.hour), environment);
    if (frame.status !== "resolved") throw new Error(frame.reason);
    const { x, y, z } = frame.sun.lightDirection;
    expect(float32Hex([x, y, z])).toBe(row.directionHex);
    const shadowLight = resolveShadowLight(rebuildLightActor("Engine.NMovableSunLight", movableSunLightFields), 1, environment);
    if (shadowLight.status !== "resolved" || !shadowLight.value.applied || shadowLight.value.attenuation.branch !== "sun-direction") throw new Error("no sun light");
    expect(float32Hex(shadowLight.value.attenuation.direction)).toBe(row.directionHex);
  });
});
