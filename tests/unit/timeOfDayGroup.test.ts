import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DevSheet } from "../../src/ui/devSheet/DevSheet";
import { attachTimeOfDayGroup, changeEnvironmentCallText, float32Text, timeOfDayLightingHint, timeOfDayVariables, type TimeOfDayGroupContext } from "../../src/runtime/attachTimeOfDayGroup";
import { terrainDrawnComposition } from "../../src/environment/model/nativeDrawLightingStates";
import { hourlyLightingVariables } from "../../src/runtime/hourlyLightingVariables";
import { ENVIRONMENT_ENGINE_CONSTANTS } from "../../src/environment/model/nativeEnvironmentEngineConstants";
import { redSkyChangeRequest, ssqInfoChangeRequest } from "../../src/environment/model/nativeEnvironmentManager";
import type { SkyEnvironmentColourInspection } from "../../src/scene/world/skyEnvironmentColours";
import type { CelestialBillboardInspection, NativeCelestialInspection } from "../../src/scene/world/nativeCelestialBillboards";
import type { RunningWorldTimeOfDay, WorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import type { WorldCommand } from "../../src/world/worldTypes";
import { readDayNightFixtureRows } from "../support/dayNightFixtures";
import { redSkyTransitionRow } from "../support/environmentTransitionDb10Fixtures";
import { provideDayNightTimeOfDay, shippedEnvironmentSetup, shippedSkyBindings } from "../support/worldTimeOfDayFixture";
import { fire, installMiniDom, type FakeElement, type MiniDom } from "./support/miniDom";
import { createSandboxSection } from "./support/sandboxCommandSheetFakes";

const requiredVariableNames = [
  "env.hour", "env.hourSource", "env.timeRatio", "env.isClock", "env.frozen", "env.dayPart", "env.oldType", "env.targetType", "env.persistentType",
  "env.weight", "env.oldWeight", "env.start", "env.peak", "env.end", "env.timeout", "env.lightingDirty",
  "env.sky.SkybackgroundColor", "env.sky.HazeRing_Final", "env.sky.Cloud_Final", "env.sky.StarField_Final01", "env.sky.StarField_Final02",
  "sun.theta", "moon.theta", "moonScale",
];
const celestialVariableNames = ["sun.location", "moon.location", "sun.rotation", "sun.drawScale", "moon.drawScale", "env.sunVector", "env.moonVector",
  "sun.billboard", "moon.billboards", "sunLensFlare.sky", "sunLensFlare.root"];

let dom: MiniDom;
const sheets: DevSheet[] = [];
const scenes: Scene[] = [];

beforeEach(() => { dom = installMiniDom(); });
afterEach(() => {
  for (const sheet of sheets.splice(0)) sheet.dispose();
  for (const scene of scenes.splice(0)) { const engine = scene.getEngine(); scene.dispose(); engine.dispose(); }
  dom.restore();
});

function newScene(): Scene {
  const scene = new Scene(new NullEngine());
  scenes.push(scene);
  return scene;
}

function stoppedTimeOfDay(): RunningWorldTimeOfDay {
  return provideDayNightTimeOfDay(newScene(), () => 0, { ...shippedEnvironmentSetup, isClock: false });
}

function fixtureColour(consumer: string, hour: number): readonly number[] {
  const row = readDayNightFixtureRows().find(candidate => candidate.consumer === consumer && candidate.hour === hour && candidate.environmentType === 0);
  if (row === undefined || !Array.isArray(row.value)) throw new Error(`No type 0 ${consumer} fixture at hour ${hour}.`);
  return row.value;
}

function attachGroup(timeOfDay: WorldTimeOfDay, overrides: Partial<TimeOfDayGroupContext> = {}) {
  const { sheet, section } = createSandboxSection(dom);
  sheets.push(sheet);
  const dispatched: WorldCommand[] = [];
  const context: TimeOfDayGroupContext = { timeOfDay, adapter: { dispatch: vi.fn((command: WorldCommand) => { dispatched.push(command); }) },
    skyEnvironmentColours: null, skyAbsentReason: "sky-not-staged", celestial: null, tileLighting: () => ({ gap: "world-section-absent" }), ...overrides };
  attachTimeOfDayGroup(section, context);
  const panel = section.element as unknown as FakeElement;
  const byTestId = (testId: string) => panel.querySelector(`[data-testid="${testId}"]`);
  const submit = (testId: string, values: Record<string, string>) => {
    const form = byTestId(testId)!;
    for (const [name, value] of Object.entries(values)) byTestId(`${testId}-${name}`)!.value = value;
    fire(form, "submit");
  };
  return { context, dispatched, panel, byTestId, submit };
}

function variable(timeOfDay: RunningWorldTimeOfDay, context: TimeOfDayGroupContext, name: string) {
  const found = timeOfDayVariables(timeOfDay, context).find(entry => entry.name === name);
  if (found === undefined) throw new Error(`No variable ${name}.`);
  return { value: found.value(), status: found.status, source: found.source ?? "" };
}

describe("time of day developer sheet group", () => {
  it("names the terrain and static mesh final colours by their fixed-function compositions and the actor colour by the RM-49 skinning shader drawn unlit", () => {
    const { panel } = attachGroup(stoppedTimeOfDay());
    const sheet = sheets[sheets.length - 1]!;
    sheet.open();
    (panel.querySelector('[data-testid="time-of-day-status"]')!.parentElement!.querySelector(".dev-info")!).click();
    const description = (sheet.cards.element as unknown as FakeElement).querySelector(".dev-hovercard-description")!.textContent;
    expect(description).toBe(timeOfDayLightingHint);
    expect(description).toContain(`The terrain final colour is measured-fixed-function (${terrainDrawnComposition.path})`);
    expect(description).toContain("the static mesh final colour is inferred-d3d9 (fixed-function path)");
    expect(description).toContain("actors use the RM-49 skinning shader and draw unlit under actor-lighting-profile-fields-unstaged.");
    expect(description).not.toMatch(/GL2Shader|d3d-programmable-composition/);
  });

  it("shows a visible gap and no controls when the time tables are not staged", () => {
    const { byTestId, panel } = attachGroup({ status: "gap", reason: "environment-time-tables-unstaged", detail: "/l2/environments/e10827c4 is an older export." });
    expect(byTestId("time-of-day-status")!.textContent).toBe("Time of day unavailable: environment-time-tables-unstaged. /l2/environments/e10827c4 is an older export.");
    expect(byTestId("time-of-day-status")!.dataset.tone).toBe("warning");
    for (const control of ["time-of-day-clock", "time-of-day-server-time", "time-of-day-ssq-type", "time-of-day-ssq-info", "time-of-day-red-sky"]) {
      expect(byTestId(control)).toBeNull();
    }
    expect(panel.querySelector('[data-group="time-of-day"]')).not.toBeNull();
  });

  it("lists every env, sun and moon variable with a source and a status", () => {
    const timeOfDay = stoppedTimeOfDay();
    const { context } = attachGroup(timeOfDay);
    const variables = timeOfDayVariables(timeOfDay, context);
    expect(variables.map(entry => entry.name)).toEqual([...requiredVariableNames, ...celestialVariableNames]);
    for (const entry of variables.slice(0, requiredVariableNames.length)) expect(entry.source).toMatch(/DB-4 day-night-cycle\.json fe5de165/);
    for (const entry of variables.slice(requiredVariableNames.length)) {
      expect(entry.source).toMatch(/DB-10 .*c98ba97a|DB-30 .*69f6e03a|DB-33 .*0b5ab93d/);
      expect({ value: entry.value(), status: entry.status }).toEqual({ value: "sky-not-staged", status: "unverified" });
    }
    expect(variable(timeOfDay, context, "env.hour")).toMatchObject({ value: "12", status: "native" });
    expect(variable(timeOfDay, context, "env.hourSource")).toMatchObject({ value: "start-time", status: "native" });
    expect(variable(timeOfDay, context, "env.hourSource").source).toMatch(/^Env\.int StartTime until the serverGameMinutes world entry or a set-server-time sandbox command/);
    expect(variable(timeOfDay, context, "env.timeRatio")).toMatchObject({ value: "6", status: "native" });
    expect(variable(timeOfDay, context, "env.isClock")).toMatchObject({ value: "0", status: "native" });
    expect(variable(timeOfDay, context, "env.lightingDirty").value).toBe("false");
    expect(variable(timeOfDay, context, "env.frozen")).toMatchObject({ value: "0", status: "native" });
    expect(variable(timeOfDay, context, "env.frozen").source).toContain("FinishLoadMap clears [0x10c51050] at 0x10594766");
    expect(variable(timeOfDay, context, "env.peak").source).toContain("UL2NEnvManager +0x1d0");
    expect(variable(timeOfDay, context, "env.oldWeight").source).toContain("UL2NEnvManager +0x1d8");
    expect(variable(timeOfDay, context, "env.weight").source).toContain("UL2NEnvManager +0x1e0");
    expect(variable(timeOfDay, context, "env.dayPart").value).toBe("0");
    expect(variable(timeOfDay, context, "env.targetType").value).toBe("EnvType 0");
    expect(variable(timeOfDay, context, "moonScale")).toMatchObject({ value: "time-scale-read-past-table", status: "unverified" });
  });

  it("follows the manager after a server time and shows the sun and moon angles of that hour", () => {
    const scene = newScene();
    const timeOfDay = provideDayNightTimeOfDay(scene, () => 0);
    const { context } = attachGroup(timeOfDay);
    timeOfDay.manager.receiveServerTime(0);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(variable(timeOfDay, context, "env.hour").value).toBe("0");
    expect(variable(timeOfDay, context, "env.hourSource").value).toBe("server-time");
    expect(variable(timeOfDay, context, "env.dayPart").value).toBe("3");
    expect(variable(timeOfDay, context, "sun.theta").value).toBe(String(Math.fround((0 + 24 - 6) * Math.PI / 18 - Math.PI / 2)));
    expect(variable(timeOfDay, context, "moon.theta").value).toBe(String(Math.fround(-Math.PI / 2)));
  });

  it("shows the celestial ticks, billboards, manager vectors and the held lens flare from the sky inspection", () => {
    const timeOfDay = stoppedTimeOfDay();
    const billboard = (actor: string, body: "sun" | "moon", overrides: Partial<CelestialBillboardInspection>): CelestialBillboardInspection => ({ actor, body,
      skin: `${actor}.Skin`, environmentType: body === "moon" ? 0 : null, materialStatus: "compiled", location: { x: -25.31640625, y: 264435.34375, z: 24536.03125 },
      rotation: [0, 32768, 0], managerDirection: { x: 1, y: 0, z: 0 }, drawScale: 16, gate: "drawn", diffuseArgb: 0xff000000, colourModifierArgb: null,
      sunColourSampleHour: null, queueRank: 4, reasons: [], ...overrides });
    const inspection: NativeCelestialInspection = { orderBasis: "level order", managerDirectionReasons: ["celestial-tile-local-tick-unstaged"],
      billboards: [billboard("skylevel.NSun0", "sun", {}), billboard("skylevel.NMoon0", "moon", { diffuseArgb: 0xffffffff, colourModifierArgb: 0xffffffff, queueRank: 5 }),
        billboard("skylevel.NMoon3", "moon", { gate: "hour-or-environment-type", queueRank: null, managerDirection: { x: 0, y: 1, z: 0 } })],
      sunLensFlare: [{ pass: "sky", verdict: "trace-unresolved", canvasPoint: [400.5, 300.5], elements: [], reasons: ["sun-lens-flare-trace-unresolved"] },
        { pass: "root", verdict: "slots-unresolved", canvasPoint: null, elements: [], reasons: ["sun-lens-flare-tile-sky-zone-unresolved"] }] };
    const { context } = attachGroup(timeOfDay, { celestial: () => inspection });
    expect(variable(timeOfDay, context, "sun.location")).toMatchObject({ value: "skylevel.NSun0 -25.316406, 264435.34, 24536.031", status: "native" });
    expect(variable(timeOfDay, context, "sun.billboard").value).toBe("skylevel.NSun0 drawn · ARGB 0xff000000 · sample hour none · rank 4");
    expect(variable(timeOfDay, context, "moon.billboards").value).toBe("skylevel.NMoon0 type 0 drawn · A 255 · rank 5 | skylevel.NMoon3 type 0 "
      + "hour-or-environment-type · A none · unranked; order level order");
    expect(variable(timeOfDay, context, "env.moonVector")).toMatchObject({ value: "0, 1, 0 (last shared writer skylevel.NMoon3; celestial-tile-local-tick-unstaged)",
      status: "unverified" });
    expect(variable(timeOfDay, context, "sunLensFlare.sky")).toMatchObject({ value: "trace-unresolved · canvas 400.5, 300.5 · 0 elements · sun-lens-flare-trace-unresolved",
      status: "unverified" });
    expect(variable(timeOfDay, context, "sunLensFlare.root").value).toBe("slots-unresolved · no canvas point · 0 elements · sun-lens-flare-tile-sky-zone-unresolved");
    expect(variable(timeOfDay, context, "sunLensFlare.root").source).toContain("DB-33 zone gate 0x10657c74");
    expect(variable(timeOfDay, context, "sunLensFlare.sky").source).not.toContain("DB-33 zone gate 0x10657c74");
    const unstaged = attachGroup(timeOfDay, { celestial: () => null });
    expect(variable(timeOfDay, unstaged.context, "sun.location")).toMatchObject({ value: "celestial-actors-unstaged", status: "unverified" });
  });

  it("reports an unwritten sky colour with the reason and the model colour, and a written one as native", () => {
    const timeOfDay = stoppedTimeOfDay();
    const unstaged = attachGroup(timeOfDay);
    expect(variable(timeOfDay, unstaged.context, "env.sky.SkybackgroundColor"))
      .toMatchObject({ value: `not written (sky-not-staged); model ${fixtureColour("SkyBoxColor", 12).join(", ")}`, status: "unverified" });
    const writtenSky: SkyEnvironmentColourInspection[] = shippedSkyBindings.map((binding, index) => ({ ...binding,
      materialNode: index === 0 ? `SkyBox.${binding.objectName}` : null, tableRgb: index === 0 ? [66, 124, 176] : null, localFogInfoCount: 0,
      writtenRgb: index === 0 ? [66, 124, 176] : null,
      materialColourSource: index === 0 ? "environment-write" : "authored-colour", reason: index === 0 ? null : "sky-environment-material-absent" }));
    const staged = attachGroup(timeOfDay, { skyEnvironmentColours: () => writtenSky });
    expect(variable(timeOfDay, staged.context, "env.sky.SkybackgroundColor")).toMatchObject({ value: "66, 124, 176", status: "native" });
    const locallyFogged = writtenSky.map((entry, index) => index === 0 ? { ...entry, localFogInfoCount: 3, writtenRgb: [132, 146, 131] as const } : entry);
    const fogged = attachGroup(timeOfDay, { skyEnvironmentColours: () => locallyFogged });
    expect(variable(timeOfDay, fogged.context, "env.sky.SkybackgroundColor"))
      .toMatchObject({ value: "132, 146, 131 (table 66, 124, 176, 3 local L2FogInfo)", status: "native" });
    expect(variable(timeOfDay, staged.context, "env.sky.HazeRing_Final"))
      .toMatchObject({ value: `not written (sky-environment-material-absent); model ${fixtureColour("HazeringColor", 12).join(", ")}`, status: "unverified" });
  });

  it("shows a sky skipped before its first write as the authored colour with the reason and the red sky model colour", () => {
    const timeOfDay = stoppedTimeOfDay();
    const skippedBeforeFirstWrite: SkyEnvironmentColourInspection[] = shippedSkyBindings.map(binding => ({ ...binding,
      materialNode: `SkyBox.${binding.objectName}`, tableRgb: null, localFogInfoCount: 0, writtenRgb: null, materialColourSource: "last-write-kept",
      reason: "fog-info-reference-pawn-absent" }));
    const { context } = attachGroup(timeOfDay, { skyEnvironmentColours: () => skippedBeforeFirstWrite });
    timeOfDay.manager.receiveRedSky(30);
    expect(variable(timeOfDay, context, "env.sky.Cloud_Final")).toMatchObject({
      value: `not written (fog-info-reference-pawn-absent); authored colour shown (authored-sky-channel-order-unresolved); model ${redSkyTransitionRow(0, "CloudColor1").value.join(", ")}`,
      status: "unverified" });
    expect(variable(timeOfDay, context, "env.targetType").value).toBe("EnvType 3");
    expect(variable(timeOfDay, context, "env.timeout").value).toBe("30");
    expect(variable(timeOfDay, context, "env.oldWeight").value).toBe("0");
  });

  it("shows the colour a skipped frame left on the material as unverified with the reason", () => {
    const timeOfDay = stoppedTimeOfDay();
    const keptSky: SkyEnvironmentColourInspection[] = shippedSkyBindings.map(binding => ({ ...binding, materialNode: `SkyBox.${binding.objectName}`,
      tableRgb: null, localFogInfoCount: 0, writtenRgb: [66, 124, 176], materialColourSource: "last-write-kept", reason: "grouped-sky-table-unresolved" }));
    const { context } = attachGroup(timeOfDay, { skyEnvironmentColours: () => keptSky });
    expect(variable(timeOfDay, context, "env.sky.SkybackgroundColor"))
      .toMatchObject({ value: "66, 124, 176 kept from the last write, this frame skipped it (grouped-sky-table-unresolved)", status: "unverified" });
  });

  it("sends server time as whole game minutes through the adapter and refuses a clock outside the day", () => {
    const timeOfDay = stoppedTimeOfDay();
    const { dispatched, submit, byTestId } = attachGroup(timeOfDay);
    submit("time-of-day-server-time", { gameClock: "18:30" });
    expect(dispatched).toEqual([{ type: "set-server-time", gameMinutes: 1110 }]);
    submit("time-of-day-server-time", { gameClock: "24:00" });
    expect(dispatched).toHaveLength(1);
    expect(byTestId("time-of-day-server-time-message")!.textContent).toBe("Game time (HH:MM) must be HH:MM from 00:00 to 23:59.");
  });

  it("lists the loaded EnvTypes by number and sends SSQ info with the type and the immediate flag", () => {
    const timeOfDay = stoppedTimeOfDay();
    const { dispatched, byTestId } = attachGroup(timeOfDay);
    const typeSelect = byTestId("time-of-day-ssq-type")!.querySelector("select")!;
    expect(typeSelect.options.map(option => option.textContent)).toEqual(["EnvType 0", "EnvType 1", "EnvType 2", "EnvType 3"]);
    expect(byTestId("time-of-day-ssq-type")!.textContent).not.toMatch(/dusk|dawn/i);
    typeSelect.value = "2"; fire(typeSelect, "change");
    const immediateSelect = byTestId("time-of-day-ssq-immediate")!.querySelector("select")!;
    immediateSelect.value = "1"; fire(immediateSelect, "change");
    byTestId("time-of-day-ssq-info")!.click();
    expect(dispatched).toEqual([{ type: "set-environment-ssq-info", first: 2, second: 1 }]);
  });

  it("sends a red sky with its timeout through the adapter", () => {
    const timeOfDay = stoppedTimeOfDay();
    const { dispatched, submit } = attachGroup(timeOfDay);
    submit("time-of-day-red-sky", { timeoutSeconds: "45" });
    expect(dispatched).toEqual([{ type: "set-environment-red-sky", timeoutSeconds: 45 }]);
  });

  it("builds the day part, EnvType and ChangeEnv copy from the engine constants and the loaded types", () => {
    const timeOfDay = stoppedTimeOfDay();
    const { context } = attachGroup(timeOfDay);
    const variables = timeOfDayVariables(timeOfDay, context);
    const valuesOf = (name: string) => variables.find(entry => entry.name === name)!.values;
    const { morningStart, dayStart, eveningStart, dayEnd } = ENVIRONMENT_ENGINE_CONSTANTS.dayPartBounds.value;
    expect(valuesOf("env.dayPart")).toBe(`0 [${morningStart},${dayStart}) | 1 [${dayStart},${eveningStart}) | 2 [${eveningStart},${dayEnd}) | 3 otherwise`);
    expect(valuesOf("env.targetType")).toBe("EnvType 0 | EnvType 1 | EnvType 2 | EnvType 3 (type names unresolved; never dusk or dawn)");
    expect(changeEnvironmentCallText(ssqInfoChangeRequest(0, 0), { environmentType: "type", immediate: "immediate" }))
      .toBe("ChangeEnv(type, immediate, 0.02, 0.02, 1, 0, 1)");
    expect(changeEnvironmentCallText(redSkyChangeRequest(0), { timeoutSeconds: "timeout" })).toBe("ChangeEnv(3, 0, 0.002, 0.002, 1, timeout, 0)");
  });

  it("writes a float32 as the shortest decimal that rounds back to it", () => {
    expect(float32Text(ENVIRONMENT_ENGINE_CONSTANTS.ssqDelayHours.value)).toBe("0.02");
    expect(float32Text(Math.fround(0.1))).toBe("0.1");
    expect(float32Text(Math.fround(1 / 3))).toBe("0.33333334");
    expect(float32Text(12)).toBe("12");
  });

  it("shows the hourly lighting readout with every variable as a named gap when no tile lighting is loaded", () => {
    const timeOfDay = stoppedTimeOfDay();
    const { byTestId, context } = attachGroup(timeOfDay);
    const variables = hourlyLightingVariables(context.tileLighting);
    expect(byTestId("time-of-day-hourly-lighting")!.querySelector("output")!.textContent).toBe(`0 ported values · ${variables.length} named gaps`);
    for (const entry of variables) expect({ value: entry.value(), status: entry.status }).toEqual({ value: "world-section-absent", status: "unverified" });
  });

  it("reads the game time and the environment type pair in the readout", () => {
    const timeOfDay = stoppedTimeOfDay();
    const { byTestId } = attachGroup(timeOfDay);
    expect(byTestId("time-of-day-clock")!.querySelector("output")!.textContent).toBe("12:00 · EnvType 0 > EnvType 0");
  });
});
