import { describe, expect, it } from "vitest";
import {
  environmentColour, environmentLightPlane, environmentScale, environmentSubLightCountUnstagedReason, environmentTransitionColour, groupedSkyTableReason,
  skyBoxColour, skyLayerColour, skySubLightBlendUnportedReason, staticMeshAmbientColour, staticMeshAmbientSubLightBlendUnportedReason, terrainAmbientColour,
  terrainAmbientSubLightsUnportedReason, type SubLightCount,
} from "../../src/environment/model/nativeEnvironmentColours";
import { ENVIRONMENT_ENGINE_CONSTANTS } from "../../src/environment/model/nativeEnvironmentEngineConstants";
import { createNativeEnvironmentManager, type NativeEnvironmentBlend, type NativeEnvironmentManager } from "../../src/environment/model/nativeEnvironmentManager";
import {
  blackStartColourSections, hsvLightSections, scaleSections, skyLayerColourSections, type NativeEnvironmentTables, type NativeEnvironmentTypeTables,
  type SkyEnvironmentSection,
} from "../../src/environment/model/nativeEnvironmentTypeTables";
import { sampleTimeColour, type NativeTimeColourRow } from "../../src/environment/model/sampleNativeTimeTables";
import { readDayNightLoadedTables } from "../support/dayNightFixtures";
import { readEnvColorGettersDb31Fixtures } from "../support/envColorGettersDb31Fixtures";
import {
  isNestedBoundaryFixture, readEnvironmentTransitionDb10Fixtures, transitionFixtureBlend, type TransitionFixtureRow, type TransitionScenarioDefinition,
} from "../support/environmentTransitionDb10Fixtures";
import { installedSubLightCount, shippedEnvironmentSetup } from "../support/worldTimeOfDayFixture";

function typeTables(colourRows: readonly NativeTimeColourRow[]): NativeEnvironmentTypeTables {
  return {
    colour: Object.fromEntries([...blackStartColourSections, ...skyLayerColourSections].map(section => [section, colourRows])) as NativeEnvironmentTypeTables["colour"],
    hsv: Object.fromEntries(hsvLightSections.map(section => [section, []])) as unknown as NativeEnvironmentTypeTables["hsv"],
    scale: Object.fromEntries(scaleSections.map(section => [section, [{ time: 0, scale: 1 }, { time: 24, scale: 3 }]])) as unknown as NativeEnvironmentTypeTables["scale"],
  };
}

const constantRows = (red: number, green: number, blue: number): readonly NativeTimeColourRow[] =>
  [{ time: 0, red, green, blue }, { time: 24, red, green, blue }];
const tables: NativeEnvironmentTables = new Map([[0, typeTables(constantRows(100, 100, 100))], [1, typeTables(constantRows(0, 51, 200))]]);
const settled = (environmentType: number, weight: number): NativeEnvironmentBlend => ({ oldType: environmentType, targetType: environmentType, weight,
  oldWeight: 0, transitionPeak: 0 });
const transition: NativeEnvironmentBlend = { oldType: 0, targetType: 1, weight: 0.5, oldWeight: 1, transitionPeak: 12 };
const settledHours = { transitionStart: 0, transitionEnd: 0 };
const db10 = readEnvironmentTransitionDb10Fixtures();
const loadedTables = readDayNightLoadedTables();
const realClockStartSeconds = 100;
const stagedSubLight: SubLightCount = { status: "staged", count: 1 };
const unstagedSubLights: SubLightCount = { status: "unstaged" };

function colourOf(section: SkyEnvironmentSection, environmentTables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, hour: number) {
  return section === "SkyBoxColor" ? skyBoxColour(environmentTables, blend, installedSubLightCount, hour)
    : skyLayerColour(environmentTables, blend, installedSubLightCount, section, hour);
}

function runScenarioCallback(manager: NativeEnvironmentManager, definition: TransitionScenarioDefinition): void {
  const [first, second] = definition.arguments;
  if (definition.callback === "0x1048d540") manager.receiveRedSky(first!);
  else if (definition.callback === "0x1048b890") manager.receiveSsqInfo(first!, second!);
  else throw new Error(`Unknown DB-10 scenario callback ${definition.callback}.`);
}

function nativeStateOf(manager: NativeEnvironmentManager) {
  const snapshot = manager.snapshot();
  return { startHour: snapshot.transitionStart, endHour: snapshot.transitionEnd, peakHour: snapshot.transitionPeak, terminalWeight: snapshot.targetWeight,
    savedTerminalWeight: snapshot.oldWeight, weight: snapshot.weight, timeout: snapshot.remainingRevertSeconds, oldType: snapshot.oldType,
    targetType: snapshot.targetType, persistentOldType: snapshot.persistentOldType, persistentTargetType: snapshot.persistentTargetType, hour: snapshot.clock.hour };
}

const fixtureState = (row: TransitionFixtureRow) => ({ startHour: row.startHour, endHour: row.endHour, peakHour: row.peakHour, terminalWeight: row.terminalWeight,
  savedTerminalWeight: row.savedTerminalWeight, weight: row.weight, timeout: row.timeout, oldType: row.oldType, targetType: row.targetType,
  persistentOldType: row.persistentOldType, persistentTargetType: row.persistentTargetType, hour: row.hour });

function withoutTypes(environmentTables: NativeEnvironmentTables, absentTypes: readonly number[]): NativeEnvironmentTables {
  return new Map([...environmentTables].filter(([environmentType]) => !absentTypes.includes(environmentType)));
}

describe("GetEnvColor 0x10515a70 steady branches", () => {
  it("returns the default sample for a settled type 0, whatever the weight", () => {
    expect(environmentColour(tables, settled(0, 0.3), "SkyBoxColor", 12)).toEqual({ status: "resolved", value: [100, 100, 100] });
  });

  it("returns default + (target - default) * weight, truncated, for another settled type", () => {
    expect(environmentColour(tables, settled(1, 0.5), "SkyBoxColor", 12)).toEqual({ status: "resolved", value: [50, 75, 150] });
  });

  it("blends toward black for a settled type with no table", () => {
    expect(environmentColour(tables, settled(5, 1), "ActorAmbient", 12)).toEqual({ status: "resolved", value: [0, 0, 0] });
  });

  it("starts from black when the hour has no bracket", () => {
    expect(environmentColour(tables, settled(0, 1), "SunColor", 24)).toEqual({ status: "resolved", value: [0, 0, 0] });
  });
});

describe("GetEnvColor 0x10515a70 transition (DB-10)", () => {
  it("vendors the 80 native transition fixtures and the 5 boundary fixtures with their sources", () => {
    expect([db10.transition.fixtures.length, db10.boundary.fixtures.length]).toEqual([80, 5]);
    expect(db10.transition.source.sha256).toBe("404e667f7b907fa1c399719edfb3ba89708cb942ee03d5a8a5042cbabec98831");
    expect(db10.report.sha256).toBe("da75b32099e284222c5d3602ca483af0828b2b82211d9a64b85f44437c47624d");
    expect(db10.loadedSkyTables.source.sha256).toBe("e9e7ba149f12c2da5cf558774c9479b6f5edde1490d56de02b4fae6b4d849285");
  });

  it("loads the same timeenv sky rows the fixtures were built from", () => {
    for (const table of db10.loadedSkyTables.tables) {
      const rows = loadedTables.get(table.environmentType)?.colour[table.section] ?? [];
      expect(rows.map(row => [row.time, row.red, row.green, row.blue]), `${table.environmentType} ${table.section}`).toEqual(table.rows);
      expect(table.num).toBe(rows.length);
    }
    expect(db10.loadedSkyTables.tables).toHaveLength(4 * 5);
  });

  it.each(db10.transition.scenarios.definitions.map(definition => [definition.name, definition] as const))(
    "replays the %s scenario from a settled type 0 with terminal and saved weights 1 through ChangeEnv, UpdateNTime and the getters", (name, definition) => {
      let realSeconds = realClockStartSeconds;
      const manager = createNativeEnvironmentManager({ setup: { ...shippedEnvironmentSetup, startTimeHours: definition.startHour },
        loadedEnvironmentTypes: new Set(loadedTables.keys()), readRealSeconds: () => realSeconds });
      manager.receiveSsqInfo(0, 1);
      runScenarioCallback(manager, definition);
      const rows = db10.transition.fixtures.filter(row => row.scenario === name);
      let previousElapsed = 0;
      const replayed = definition.realElapsedSeconds.flatMap(elapsed => {
        realSeconds = realClockStartSeconds + elapsed;
        manager.tick(elapsed - previousElapsed);
        previousElapsed = elapsed;
        return rows.filter(row => row.realElapsedSeconds === elapsed).map(row => ({ elapsed, consumer: row.consumer, ...nativeStateOf(manager),
          value: colourOf(row.consumer, loadedTables, manager.blend(), manager.hour()) }));
      });
      expect(replayed).toEqual(rows.map(row => ({ elapsed: row.realElapsedSeconds, consumer: row.consumer, ...fixtureState(row),
        value: { status: "resolved", value: row.value } })));
    });

  it.each(db10.transition.fixtures.map((row, index) => [index, row.consumer, row] as const))(
    "samples the fixture %s %s base, target and old inputs from the loaded tables and blends them through the pure function", (_index, consumer, row) => {
      const sample = (environmentType: number) => sampleTimeColour(loadedTables.get(environmentType)!.colour[consumer], row.hour) ?? [0, 0, 0];
      expect([sample(0), sample(row.targetType), sample(row.oldType)]).toEqual([row.inputs.baseRgb, row.inputs.targetRgb, row.inputs.oldRgb]);
      expect(environmentTransitionColour(row.inputs.baseRgb, row.inputs.targetRgb, row.inputs.oldRgb, transitionFixtureBlend(row), row.hour)).toEqual(row.value);
    });

  it.each(db10.boundary.fixtures.map(fixture => [fixture.id, fixture] as const))("reproduces the %s boundary fixture from its inferred inputs", (_id, fixture) => {
    expect(fixture.inputs.status).toBe("inferred");
    if (isNestedBoundaryFixture(fixture)) {
      const blend = { oldType: fixture.inputs.oldType, targetType: fixture.inputs.targetType, weight: fixture.weight, oldWeight: fixture.savedTerminalWeight,
        transitionPeak: fixture.inputs.transitionPeak };
      expect(environmentTransitionColour(fixture.base, fixture.target, fixture.old, blend, fixture.hour)).toEqual(fixture.value);
      return;
    }
    const { hour, transitionPeak, oldWeight, weight, section, absentTypes } = fixture.inputs;
    const blend = { oldType: fixture.oldType, targetType: fixture.targetType, weight, oldWeight, transitionPeak };
    expect(environmentColour(withoutTypes(loadedTables, absentTypes), blend, section, hour)).toEqual({ status: "resolved", value: fixture.value });
  });

  it("takes the last branch when the hour or the peak compares as NaN", () => {
    const nested = db10.boundary.fixtures.find(isNestedBoundaryFixture)!;
    const afterPeak = db10.boundary.fixtures.find(fixture => fixture.id === "at-peak-discards-old")!;
    const blend = { oldType: 1, targetType: 3, weight: nested.weight, oldWeight: nested.savedTerminalWeight, transitionPeak: Number.NaN };
    expect(environmentTransitionColour(nested.base, nested.target, nested.old, blend, nested.hour)).toEqual(afterPeak.value);
    expect(environmentTransitionColour(nested.base, nested.target, nested.old, { ...blend, transitionPeak: 13 }, Number.NaN)).toEqual(afterPeak.value);
  });

  it("resolves every GetEnvColor colour getter during a transition", () => {
    const sections = ENVIRONMENT_ENGINE_CONSTANTS.getEnvColorScalarSections.value;
    expect(new Set(sections)).toEqual(new Set(blackStartColourSections));
    for (const section of sections) expect(environmentColour(tables, transition, section, 11), section).toEqual({ status: "resolved", value: [50, 75, 150] });
    const gap = { status: "unresolved", reason: "env-color-transition-unresolved" };
    expect(environmentLightPlane(tables, transition, "HSVActorLight", 11)).toEqual(gap);
  });
});

describe("grouped haze and cloud getters 0x1051c3c0 and 0x1051c9c0", () => {
  it("samples haze and cloud tables like the sky inside the table", () => {
    expect(skyLayerColour(tables, settled(1, 1), installedSubLightCount, "HazeringColor", 6)).toEqual({ status: "resolved", value: [0, 51, 200] });
    expect(skyLayerColour(tables, transition, installedSubLightCount, "CloudColor2", 11)).toEqual({ status: "resolved", value: [50, 75, 150] });
  });

  it("names the grouped table gap when the target, old or type 0 array is missing or has no row for the hour, with no black fallback", () => {
    const gap = { status: "unresolved", reason: groupedSkyTableReason };
    expect(groupedSkyTableReason).toBe("grouped-sky-table-unresolved");
    expect(skyLayerColour(tables, { ...transition, targetType: 9 }, installedSubLightCount, "HazeringColor", 12)).toEqual(gap);
    expect(skyLayerColour(tables, { ...transition, oldType: 9 }, installedSubLightCount, "CloudColor1", 12)).toEqual(gap);
    expect(skyLayerColour(withoutTypes(tables, [0]), settled(1, 1), installedSubLightCount, "CloudColor3", 12)).toEqual(gap);
    expect(skyLayerColour(tables, settled(0, 1), installedSubLightCount, "CloudColor1", 25)).toEqual(gap);
    expect(environmentColour(tables, { ...transition, targetType: 9 }, "SkyBoxColor", 13)).toEqual({ status: "resolved", value: [50, 50, 50] });
  });

  it("names the +0x1b0 sub-light blend of the sky box 0x105171c0, haze 0x1051c3c0, cloud 0x1051c9c0, static mesh 0x10516880 and terrain 0x10515f40 getters", () => {
    const gated = (subLightCount: SubLightCount) => [skyBoxColour(tables, transition, subLightCount, 11),
      skyLayerColour(tables, transition, subLightCount, "HazeringColor", 11), skyLayerColour(tables, transition, subLightCount, "CloudColor1", 11),
      staticMeshAmbientColour(tables, transition, subLightCount, 11), terrainAmbientColour(tables, transition, subLightCount, 11)];
    const resolvedColour = { status: "resolved", value: [50, 75, 150] };
    expect(installedSubLightCount).toEqual({ status: "staged", count: 0 });
    expect(gated(installedSubLightCount)).toEqual(Array(5).fill(resolvedColour));
    expect(gated(stagedSubLight).map(result => result.status === "unresolved" ? result.reason : null)).toEqual([skySubLightBlendUnportedReason,
      skySubLightBlendUnportedReason, skySubLightBlendUnportedReason, staticMeshAmbientSubLightBlendUnportedReason, terrainAmbientSubLightsUnportedReason]);
    expect(gated(unstagedSubLights)).toEqual(Array(5).fill({ status: "unresolved", reason: environmentSubLightCountUnstagedReason }));
    expect(skyLayerColour(tables, { ...transition, targetType: 9 }, stagedSubLight, "HazeringColor", 12))
      .toEqual({ status: "unresolved", reason: skySubLightBlendUnportedReason });
  });

  it("starts light planes at zero when no row brackets the hour", () => {
    expect(environmentLightPlane(tables, settled(0, 1), "HSVTerrainLight", 12)).toEqual({ status: "resolved", value: [0, 0, 0, 0] });
  });

  it("reads scale from the settled target table only", () => {
    expect(environmentScale(tables, settled(1, 0.1), settledHours, "MoonScale", 12)).toEqual({ status: "sampled", value: 2 });
    expect(environmentScale(tables, settled(9, 1), settledHours, "SunScale", 12)).toEqual({ status: "unwritten" });
  });
});

describe("GetSunScale 0x105156f0 and GetMoonScale 0x105158b0 during a transition", () => {
  const constantScale = (scale: number) => [{ time: 0, scale }, { time: 24, scale }];
  const rampTables: NativeEnvironmentTables = new Map([
    [0, { ...typeTables(constantRows(0, 0, 0)), scale: { SunScale: constantScale(2), MoonScale: constantScale(2) } }],
    [1, { ...typeTables(constantRows(0, 0, 0)), scale: { SunScale: constantScale(5), MoonScale: [{ time: 1, scale: 9 }, { time: 12, scale: 9 }] } }],
  ]);

  it("lerps the old type at the start towards the target type at the end by the passed hour", () => {
    expect(environmentScale(rampTables, transition, { transitionStart: 2, transitionEnd: 6 }, "SunScale", 3)).toEqual({ status: "sampled", value: 2.75 });
  });

  it("adds hoursPerDay to a span that wraps past midnight and keeps the numerator unwrapped", () => {
    expect(environmentScale(rampTables, transition, { transitionStart: 22, transitionEnd: 2 }, "SunScale", 0)).toEqual({ status: "sampled", value: -14.5 });
  });

  it("starts a missing type or an unwritten sample at 0.0", () => {
    expect(environmentScale(rampTables, { ...transition, oldType: 9 }, { transitionStart: 2, transitionEnd: 6 }, "SunScale", 4))
      .toEqual({ status: "sampled", value: 2.5 });
    expect(environmentScale(rampTables, transition, { transitionStart: 2, transitionEnd: 0.5 }, "MoonScale", 4))
      .toEqual({ status: "sampled", value: Math.fround((0 - 2) * ((4 - 2) / 22.5) + 2) });
  });

  it("keeps the read-past-table gap of either sample", () => {
    expect(environmentScale(rampTables, transition, { transitionStart: 2, transitionEnd: 12 }, "MoonScale", 4))
      .toEqual({ status: "unresolved", reason: "time-scale-read-past-table" });
  });
});

describe("GetSunColor 0x10517660, GetMoonColor 0x10517b00 and GetTerrainAmbient 0x10515f40 against the 9 DB-31 native fixtures", () => {
  const { fixtures } = readEnvColorGettersDb31Fixtures();

  it.each(fixtures.map(fixture => [fixture.section, fixture.case, fixture] as const))("%s %s", (section, _case, fixture) => {
    const blend = { oldType: fixture.oldType, targetType: fixture.targetType, weight: fixture.weight, oldWeight: fixture.oldWeight, transitionPeak: fixture.peak };
    expect(environmentColour(loadedTables, blend, section, fixture.hour)).toEqual({ status: "resolved", value: fixture.expectedRgba.slice(0, 3) });
  });
});
