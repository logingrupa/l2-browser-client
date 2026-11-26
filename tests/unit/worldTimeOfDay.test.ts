import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { inspectWorldTimeOfDay, provideWorldTimeOfDay, worldTimeOfDayFor } from "../../src/scene/world/worldTimeOfDay";
import { readDayNightFixtureRows } from "../support/dayNightFixtures";
import { celestialBodyOfActor, readCelestialBillboardsDb30Fixtures } from "../support/celestialBillboardsDb30Fixtures";
import { redSkyTransitionRow } from "../support/environmentTransitionDb10Fixtures";
import { float32Hex } from "../support/movableSunFixtures";
import { provideDayNightTimeOfDay, shippedEnvironmentFogRanges, shippedEnvironmentSetup } from "../support/worldTimeOfDayFixture";

const scenes: Scene[] = [];
afterEach(() => { for (const scene of scenes.splice(0)) { const engine = scene.getEngine(); scene.dispose(); engine.dispose(); } });

function newScene(): Scene {
  const scene = new Scene(new NullEngine());
  scenes.push(scene);
  return scene;
}

function fixtureColour(consumer: string, hour: number): readonly number[] {
  const row = readDayNightFixtureRows().find(candidate => candidate.consumer === consumer && candidate.hour === hour && candidate.environmentType === 0);
  if (row === undefined || !Array.isArray(row.value)) throw new Error(`No type 0 ${consumer} fixture at hour ${hour}.`);
  return row.value;
}

describe("world time of day", () => {
  it("starts the one manager at the Env.int StartTime and advances it from real seconds on each frame", () => {
    const scene = newScene();
    let realSeconds = 100;
    const timeOfDay = provideDayNightTimeOfDay(scene, () => realSeconds);
    expect(timeOfDay.sample()).toEqual({ hour: 12, hourSource: "start-time", oldType: 0, targetType: 0, weight: 0 });
    realSeconds += 600;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(timeOfDay.sample().hour).toBe(13);
    expect(timeOfDay.sample().weight).toBe(0);
    expect(worldTimeOfDayFor(scene)).toBe(timeOfDay);
    timeOfDay.dispose();
    realSeconds += 600;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(timeOfDay.sample().hour).toBe(13);
  });

  it.each([0, 6, 12, 18])("gives the sky, haze and cloud bindings the DB-4 type 0 colours at server hour %s", hour => {
    const scene = newScene();
    const timeOfDay = provideDayNightTimeOfDay(scene, () => 0, { ...shippedEnvironmentSetup, isClock: false });
    timeOfDay.manager.receiveServerTime(hour * 60);
    expect(timeOfDay.skyEnvironmentColours().map(entry => [entry.objectName, entry.colour])).toEqual([
      ["SkybackgroundColor", { status: "resolved", value: fixtureColour("SkyBoxColor", hour) }],
      ["HazeRing_Final", { status: "resolved", value: fixtureColour("HazeringColor", hour) }],
      ["Cloud_Final", { status: "resolved", value: fixtureColour("CloudColor1", hour) }],
      ["StarField_Final01", { status: "resolved", value: fixtureColour("CloudColor2", hour) }],
      ["StarField_Final02", { status: "resolved", value: fixtureColour("CloudColor3", hour) }],
    ]);
    expect(timeOfDay.hazeColour()).toEqual({ status: "resolved", value: fixtureColour("HazeringColor", hour) });
    expect(timeOfDay.fogRanges).toEqual(shippedEnvironmentFogRanges);
  });

  it("samples the haze colour once per change of hour or blend and returns the same result on an unchanged frame", () => {
    const scene = newScene();
    let realSeconds = 0;
    const timeOfDay = provideDayNightTimeOfDay(scene, () => realSeconds);
    const blend = timeOfDay.manager.blend(), haze = timeOfDay.hazeColour();
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(timeOfDay.manager.blend()).toBe(blend);
    expect(timeOfDay.hazeColour()).toBe(haze);
    realSeconds += 600;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const settledHaze = timeOfDay.hazeColour();
    expect(settledHaze).not.toBe(haze);
    timeOfDay.manager.receiveRedSky(30);
    expect(timeOfDay.manager.blend()).not.toBe(blend);
    expect(timeOfDay.hazeColour()).not.toBe(settledHaze);
    expect(timeOfDay.hazeColour()).toEqual(settledHaze);
  });

  it("gives the sky, haze and cloud bindings the DB-10 red sky colours on the first frame of the transition", () => {
    const scene = newScene();
    const timeOfDay = provideDayNightTimeOfDay(scene, () => 0);
    timeOfDay.manager.receiveRedSky(30);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(timeOfDay.skyEnvironmentColours().map(entry => entry.colour))
      .toEqual(timeOfDay.skyBindings.map(binding => ({ status: "resolved", value: redSkyTransitionRow(0, binding.section).value })));
    const inspection = inspectWorldTimeOfDay(timeOfDay);
    expect(inspection).toMatchObject({ status: "running", snapshot: { oldType: 0, targetType: 3, frozen: false } });
  });

  it.each([0, 6, 12, 18])("inspects the loaded EnvTypes and the DB-4 sun and moon theta and moon scale at server hour %s", hour => {
    const scene = newScene();
    const timeOfDay = provideDayNightTimeOfDay(scene, () => 0, { ...shippedEnvironmentSetup, isClock: false });
    timeOfDay.manager.receiveServerTime(hour * 60);
    const fixtureValue = (consumer: string) => readDayNightFixtureRows().find(row => row.consumer === consumer && row.hour === hour && row.environmentType === 0)!.value;
    const inspection = inspectWorldTimeOfDay(timeOfDay);
    if (inspection.status !== "running") throw new Error("The time of day is not running.");
    expect(inspection.environmentTypes).toEqual([0, 1, 2, 3]);
    expect(inspection.celestial.sunTheta).toBe((fixtureValue("SunAngles") as readonly number[])[0]);
    expect(inspection.celestial.moonTheta).toBe((fixtureValue("MoonAngles") as readonly number[])[0]);
    expect(inspection.celestial.moonScale).toEqual(hour === 0 ? { status: "sampled", value: fixtureValue("MoonScale") }
      : { status: "unresolved", reason: "time-scale-read-past-table" });
  });

  it.each(readCelestialBillboardsDb30Fixtures().fixtures.filter(fixture => fixture.envTypesAt1e4_1e5.every(type => type === 0) && fixture.hour % 1 === 0)
    .map(fixture => [fixture.actor, fixture.hour, fixture] as const))("ticks the staged %s at hour %s to the DB-30 centre and DrawScale", (actor, hour, fixture) => {
    const scene = newScene();
    const timeOfDay = provideDayNightTimeOfDay(scene, () => 0, { ...shippedEnvironmentSetup, startTimeHours: hour });
    timeOfDay.manager.tick(0);
    const { sharedSkyZone, actorInputs } = readCelestialBillboardsDb30Fixtures(), body = celestialBodyOfActor(actor);
    const [tick] = timeOfDay.celestial({ skyZoneLocation: { x: sharedSkyZone.location[0], y: sharedSkyZone.location[1], z: sharedSkyZone.location[2] },
      actors: [{ body, radius: fixture.radius, scaleProperty: body === "sun" ? actorInputs.sunScale : actorInputs.moonScale }] }).ticks;
    expect(float32Hex([tick!.actorLocation.x, tick!.actorLocation.y, tick!.actorLocation.z])).toEqual(float32Hex(fixture.actorCenter));
    expect(tick!.drawScale).toEqual({ status: "resolved", value: fixture.tickDrawScale });
    expect(inspectWorldTimeOfDay(timeOfDay)).toMatchObject({ celestial: { ticks: [] } });
  });

  it("reports a scene without a provided time of day as a visible gap and refuses a second provider", () => {
    const scene = newScene();
    expect(worldTimeOfDayFor(scene)).toEqual({ status: "gap", reason: "environment-time-of-day-unprovided", detail: expect.any(String) });
    const gap = { status: "gap", reason: "environment-time-tables-unstaged", detail: "not staged" } as const;
    const withdraw = provideWorldTimeOfDay(scene, gap);
    expect(worldTimeOfDayFor(scene)).toBe(gap);
    expect(inspectWorldTimeOfDay(gap)).toBe(gap);
    expect(() => provideWorldTimeOfDay(scene, gap)).toThrow(/already has a world time of day provider/);
    withdraw();
    expect(worldTimeOfDayFor(scene).status).toBe("gap");
    expect(worldTimeOfDayFor(scene)).not.toBe(gap);
  });
});
