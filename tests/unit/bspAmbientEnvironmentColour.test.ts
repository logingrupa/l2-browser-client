import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-sun-pass-rm33-fixtures.json?raw";
import {
  actorAmbientColour, actorAmbientSubLightBlendUnportedReason, bspAmbientColour, bspAmbientSubLightsUnportedReason, environmentColour, environmentColourTransitionReason, environmentSubLightCountUnstagedReason,
  environmentTransitionFieldWritersReason,
} from "../../src/environment/model/nativeEnvironmentColours";
import { untracedTransitionFields, type NativeEnvironmentBlend } from "../../src/environment/model/nativeEnvironmentManager";
import { LIGHTING_CONSTANTS } from "../../src/materials/ue2/model/constants/lightingConstants";
import { readDayNightLoadedTables } from "../support/dayNightFixtures";
import { installedSubLightCount } from "../support/worldTimeOfDayFixture";

interface BspAmbientRow {
  readonly scenario: string;
  readonly hour: number;
  readonly oldType: number;
  readonly targetType: number;
  readonly oldEndHour: number;
  readonly oldWeight: number;
  readonly targetWeight: number;
  readonly rgb: readonly [number, number, number];
  readonly textureFactorHex: string;
}

const { bspAmbientRows } = JSON.parse(fixturesText) as { readonly bspAmbientRows: readonly BspAmbientRow[] };
const tables = readDayNightLoadedTables();
const tracedBlend = (row: BspAmbientRow): NativeEnvironmentBlend => ({ oldType: row.oldType, targetType: row.targetType, weight: row.targetWeight,
  transitionFields: { status: "traced", oldTypeEndHour: row.oldEndHour, oldTypeWeight: row.oldWeight, targetTypeWeight: row.targetWeight } });
const settledRows = bspAmbientRows.filter(row => row.oldType === row.targetType);
const transitionRows = bspAmbientRows.filter(row => row.oldType !== row.targetType);
const textureFactor = (rgb: readonly number[]) =>
  `0x${[LIGHTING_CONSTANTS.bspAmbientWrapperAlpha.runtimeDefault, ...rgb].map(byte => byte.toString(16).padStart(2, "0")).join("")}`;

describe("GetBSPAmbientColor 0x10516d20 through GetEnvColor 0x10515a70 (RM-33)", () => {
  it("covers the requested hours of TimeEnv0..3, the interpolating TimeEnv0 hours and the four environment type scenarios", () => {
    expect([bspAmbientRows.filter(row => row.scenario.startsWith("requested-hour-")).length, bspAmbientRows.filter(row => row.scenario.startsWith("interpolating-")).length,
      transitionRows.length]).toEqual([16, 5, 3]);
    expect(new Set(bspAmbientRows.filter(row => row.scenario.startsWith("requested-hour-")).map(row => row.targetType))).toEqual(new Set([0, 1, 2, 3]));
  });

  it.each(settledRows.map(row => [row.scenario, row.hour, row] as const))("draws %s at hour %s with the native truncated colour and TFACTOR", (_, hour, row) => {
    const result = environmentColour(tables, { ...tracedBlend(row), transitionFields: untracedTransitionFields }, "BSPAmbient", hour);
    expect(result).toEqual({ status: "resolved", value: row.rgb });
    expect(textureFactor(row.rgb)).toBe(row.textureFactorHex);
  });

  it.each(transitionRows.map(row => [row.scenario, row] as const))("blends the %s transition base to old by +0x1d8 before +0x1d0, then to target by +0x1e0", (_, row) => {
    expect(environmentColour(tables, tracedBlend(row), "BSPAmbient", row.hour)).toEqual({ status: "resolved", value: row.rgb });
  });

  it("names the untraced field writers for a BSPAmbient transition the manager drives, and keeps the transition gap for SkyBoxColor", () => {
    const transition = transitionRows[0]!, untraced = { ...tracedBlend(transition), transitionFields: untracedTransitionFields };
    expect(environmentColour(tables, untraced, "BSPAmbient", transition.hour)).toEqual({ status: "unresolved", reason: environmentTransitionFieldWritersReason });
    expect(environmentColour(tables, tracedBlend(transition), "SkyBoxColor", transition.hour)).toEqual({ status: "unresolved", reason: environmentColourTransitionReason });
    expect(environmentTransitionFieldWritersReason).toBe("env-transition-field-writers-untraced");
  });

  it("takes the GetEnvColor result with the installed SubLightNum 0 and refuses SubLights or an unstaged count by name", () => {
    const row = settledRows[0]!, blend = tracedBlend(row);
    expect(bspAmbientColour(tables, blend, installedSubLightCount, row.hour)).toEqual({ status: "resolved", value: row.rgb });
    expect(installedSubLightCount).toEqual({ status: "staged", count: 0 });
    expect(bspAmbientColour(tables, blend, { status: "staged", count: 1 }, row.hour)).toEqual({ status: "unresolved", reason: bspAmbientSubLightsUnportedReason });
    expect(bspAmbientColour(tables, blend, { status: "unstaged" }, row.hour)).toEqual({ status: "unresolved", reason: environmentSubLightCountUnstagedReason });
  });

  it("gates the RM-49 [ActorAmbient] colour on the same SubLightNum, so sub-light blending stays named instead of drawing the table colour", () => {
    const row = settledRows[0]!, blend = { ...tracedBlend(row), transitionFields: untracedTransitionFields };
    expect(actorAmbientColour(tables, blend, installedSubLightCount, row.hour)).toEqual(environmentColour(tables, blend, "ActorAmbient", row.hour));
    expect(actorAmbientColour(tables, blend, { status: "staged", count: 2 }, row.hour)).toEqual({ status: "unresolved", reason: actorAmbientSubLightBlendUnportedReason });
    expect(actorAmbientColour(tables, blend, { status: "unstaged" }, row.hour)).toEqual({ status: "unresolved", reason: environmentSubLightCountUnstagedReason });
  });
});
