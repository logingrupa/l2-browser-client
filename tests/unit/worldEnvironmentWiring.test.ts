import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { DIAGNOSTIC_CONSTANTS } from "../../src/materials/ue2/model/constants/diagnosticConstants";
import { NATIVE_VIEW_PERSPECTIVE, viewClearSceneViewFogAbsentReason, wireWorldEnvironment } from "../../src/runtime/worldEnvironmentWiring";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import { createSceneViewFog, type SceneViewFog } from "../../src/scene/world/sceneViewFog";
import { viewClearWithoutFogColourReason } from "../../src/scene/world/viewFogScene";
import { startWorldTimeOfDay, type RunningWorldTimeOfDay, type WorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import type { WorldEvent } from "../../src/world/worldTypes";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { frameInZone } from "../support/fogWorkedCaseFixture";
import { fieldRecord, tileLightingArrays, tileLightingPayload, tileLightingRecordsDocument } from "../support/tileLightingFixture";

const unstagedTimeOfDay: WorldTimeOfDay = { status: "gap", reason: "environment-time-tables-unstaged", detail: "not staged" };
const scenes: Scene[] = [];
afterEach(() => { for (const scene of scenes.splice(0)) { const engine = scene.getEngine(); scene.dispose(); engine.dispose(); } });

function newScene(): Scene {
  const scene = new Scene(new NullEngine());
  scenes.push(scene);
  return scene;
}

function runningTimeOfDay(scene: Scene = newScene()): RunningWorldTimeOfDay {
  return startWorldTimeOfDay(scene, dayNightTimeTables(), () => 0);
}

function environmentOn(timeOfDay: WorldTimeOfDay = runningTimeOfDay(), viewFog: SceneViewFog | null = null, nativeSectionLoaded = viewFog !== null) {
  let emit!: (event: WorldEvent) => void;
  const camera = { minZ: 0.005, maxZ: 1 }, scene = { clearColor: new Color4(0.25, 0.25, 0.25, 1) };
  const environment = wireWorldEnvironment({ adapter: { subscribe(listener) { emit = listener; return () => { emit = () => {}; }; } }, camera, scene, timeOfDay, viewFog, nativeSectionLoaded });
  return { environment, camera, scene, emit: (event: WorldEvent) => emit(event) };
}

function runningSnapshot(environment: ReturnType<typeof environmentOn>["environment"]) {
  const inspection = environment.inspection().timeOfDay;
  if (inspection.status !== "running") throw new Error(`The time of day is a gap: ${inspection.reason}.`);
  return inspection.snapshot;
}

describe("world environment wiring", () => {
  it("routes server time, SSQ info and red sky to the one environment manager", () => {
    const { environment, emit } = environmentOn();
    expect(runningSnapshot(environment).clock).toMatchObject({ hour: 12, hourSource: "start-time" });
    emit({ type: "server-time", gameMinutes: 1200 });
    expect(runningSnapshot(environment).clock).toMatchObject({ hour: 20, hourSource: "server-time" });
    emit({ type: "environment-ssq-info", first: 1, second: 1 });
    expect(runningSnapshot(environment)).toMatchObject({ oldType: 1, targetType: 1, persistentTargetType: 1 });
    emit({ type: "environment-red-sky", timeoutSeconds: 5 });
    expect(runningSnapshot(environment)).toMatchObject({ oldType: 1, targetType: 3, persistentTargetType: 1, remainingRevertSeconds: 5 });
    emit({ type: "spawn", entity: { id: "x", kind: "npc", displayName: "x", position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, health: 1, maximumHealth: 1, animation: "idle" }, collision: null });
    expect(environment.inspection()).toMatchObject({ appliedEventCount: 3, ignoredEventCount: 0, lastIgnoredEvent: null, rejectedEventCount: 0, lastRejectedEvent: null,
      serverPacket: { producer: "sandbox-command", status: "unresolved", reason: "server-packet-unresolved" } });
  });

  it("counts an SSQ info or red sky that ChangeEnv ignores as ignored with its reason, not as applied", () => {
    const { environment, emit } = environmentOn();
    const before = runningSnapshot(environment);
    emit({ type: "environment-ssq-info", first: 7, second: 0 });
    expect(runningSnapshot(environment)).toMatchObject({ oldType: before.oldType, targetType: before.targetType });
    expect(environment.inspection()).toMatchObject({ appliedEventCount: 0, ignoredEventCount: 1, rejectedEventCount: 0,
      lastIgnoredEvent: "environment-ssq-info: ChangeEnv environment-type-unloaded" });
    emit({ type: "environment-ssq-info", first: 1, second: 0 });
    expect(environment.inspection()).toMatchObject({ appliedEventCount: 1, ignoredEventCount: 1 });
  });

  it("counts an event the manager refuses, and every event that reaches an unstaged time of day, instead of throwing", () => {
    const { environment, emit } = environmentOn();
    expect(() => emit({ type: "environment-red-sky", timeoutSeconds: 0.5 })).not.toThrow();
    expect(environment.inspection()).toMatchObject({ appliedEventCount: 0, rejectedEventCount: 1, lastRejectedEvent: expect.stringContaining("0.5") });
    const unstaged = environmentOn(unstagedTimeOfDay);
    unstaged.emit({ type: "server-time", gameMinutes: 30 });
    unstaged.emit({ type: "environment-ssq-info", first: 1, second: 0 });
    expect(unstaged.environment.inspection()).toMatchObject({ timeOfDay: unstagedTimeOfDay, appliedEventCount: 0, rejectedEventCount: 2,
      lastRejectedEvent: "environment-time-tables-unstaged" });
  });

  it("keeps the presentation camera range without a native section, names the clear colour gap without a view fog, and takes the RM-41 near 10 and far 65536 UU with a section", () => {
    const presentation = environmentOn(unstagedTimeOfDay);
    expect(presentation.camera).toEqual({ minZ: 0.005, maxZ: 1 });
    expect(presentation.environment.inspection()).toMatchObject({ perspective: { minZ: 0.005, maxZ: 1, source: "presentation" },
      clearColour: { status: "unresolved", reason: viewClearSceneViewFogAbsentReason } });
    expect(presentation.scene.clearColor.asArray()).toEqual([0.25, 0.25, 0.25, 1]);
    const scene = newScene(), timeOfDay = runningTimeOfDay(scene);
    const native = environmentOn(timeOfDay, createSceneViewFog(scene, timeOfDay, { position: () => null }));
    expect(native.camera).toEqual({ minZ: 0.1, maxZ: 655.36 });
    expect(native.environment.inspection().perspective).toEqual({ minZ: 0.1, maxZ: 655.36, source: "native-perspective" });
    const withoutViewFog = environmentOn(unstagedTimeOfDay, null, true);
    expect(withoutViewFog.camera).toEqual({ minZ: 0.1, maxZ: 655.36 });
    expect(withoutViewFog.environment.inspection()).toMatchObject({ perspective: { source: "native-perspective" },
      clearColour: { status: "unresolved", reason: viewClearSceneViewFogAbsentReason } });
    expect(NATIVE_VIEW_PERSPECTIVE.farSourceUnits).toMatchObject({ value: 65536, status: "confirmed-interlude" });
    expect(NATIVE_VIEW_PERSPECTIVE.nearSourceUnits.provenance).toMatch(/^RM-41 .*rm41.json ff6f2d0a q3/);
  });

  it("writes the zone fog clear colour under bClearToFogColor, the named diagnostic otherwise, once per change and never on an unchanged frame", () => {
    const scene = newScene(), timeOfDay = runningTimeOfDay(scene);
    const viewFog = createSceneViewFog(scene, timeOfDay, { position: () => null });
    const document = tileLightingRecordsDocument();
    document.zones[1]!.distanceFog.push(fieldRecord("bClearToFogColor", true));
    document.zones[2]!.distanceFog.push(fieldRecord("bClearToFogColor", null, "ue-zero"));
    const payload = tileLightingPayload(tileLightingArrays(document));
    let cameraZone = 1;
    viewFog.registerTile({ tileId: "20_21", role: "view-tile", records: decodeTileLighting(payload.assetRecord, payload.payloadBytes).records,
      visibility: { frame: () => frameInZone(cameraZone), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } });
    const wired = environmentOn(timeOfDay, viewFog);
    const writes = vi.spyOn(wired.scene.clearColor, "set");
    expect(wired.scene.clearColor.asArray()).toEqual(DIAGNOSTIC_CONSTANTS.magenta.runtimeDefault);
    viewFog.advance(0.25);
    expect(wired.scene.clearColor.asArray()).toEqual([95 / 255, 112 / 255, 116 / 255, 1]);
    viewFog.advance(0.25);
    expect(writes).toHaveBeenCalledTimes(1);
    cameraZone = 2;
    viewFog.advance(0.25);
    expect(wired.scene.clearColor.asArray()).toEqual(DIAGNOSTIC_CONSTANTS.magenta.runtimeDefault);
    expect(wired.environment.inspection().clearColour).toEqual({ status: "unresolved", reason: viewClearWithoutFogColourReason });
    viewFog.advance(0.25);
    expect(writes).toHaveBeenCalledTimes(2);
    wired.environment.release();
    cameraZone = 1;
    viewFog.advance(0.25);
    expect(writes).toHaveBeenCalledTimes(2);
  });
});
