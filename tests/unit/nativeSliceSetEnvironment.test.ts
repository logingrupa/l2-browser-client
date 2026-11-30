import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { wireWorldEnvironment } from "../../src/runtime/worldEnvironmentWiring";
import { startWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { WorldEvent } from "../../src/world/worldTypes";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const scenes: Scene[] = [];
afterEach(() => { for (const scene of scenes.splice(0)) { const engine = scene.getEngine(); scene.dispose(); engine.dispose(); } });

function adapterWiredToTimeOfDay() {
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
  const scene = new Scene(new NullEngine());
  scenes.push(scene);
  const timeOfDay = startWorldTimeOfDay(scene, dayNightTimeTables(), () => 0);
  const environment = wireWorldEnvironment({ adapter, camera: { minZ: 0.005, maxZ: 1 }, scene, timeOfDay, viewFog: null, nativeSectionLoaded: false });
  const receivedEvents: WorldEvent[] = [];
  adapter.subscribe(event => receivedEvents.push(event));
  return { adapter, environment, timeOfDay, receivedEvents };
}

describe("NativeSliceAdapter environment sandbox commands", () => {
  it("answers each environment command with exactly its own event and passes the values through unchanged", () => {
    const { adapter, receivedEvents } = adapterWiredToTimeOfDay();
    adapter.dispatch({ type: "set-server-time", gameMinutes: -90 });
    adapter.dispatch({ type: "set-environment-ssq-info", first: 2, second: 1 });
    adapter.dispatch({ type: "set-environment-red-sky", timeoutSeconds: 30 });
    expect(receivedEvents).toEqual([
      { type: "server-time", gameMinutes: -90 },
      { type: "environment-ssq-info", first: 2, second: 1 },
      { type: "environment-red-sky", timeoutSeconds: 30 },
    ]);
    adapter.dispose();
  });

  it("moves the one environment manager through the adapter and names the unresolved server packet", () => {
    const { adapter, environment, timeOfDay } = adapterWiredToTimeOfDay();
    adapter.dispatch({ type: "set-server-time", gameMinutes: 1500 });
    expect(timeOfDay.sample()).toMatchObject({ hour: 25, hourSource: "server-time" });
    adapter.dispatch({ type: "set-environment-ssq-info", first: 2, second: 1 });
    expect(timeOfDay.sample()).toMatchObject({ oldType: 2, targetType: 2 });
    expect(environment.inspection()).toMatchObject({ appliedEventCount: 2, rejectedEventCount: 0, lastRejectedEvent: null,
      serverPacket: { producer: "sandbox-command", status: "unresolved", reason: "server-packet-unresolved" } });
    adapter.dispose();
  });

  it.each([1.5, Number.NaN, 2 ** 31, -(2 ** 31) - 1])("refuses set-server-time with %s game minutes before any event reaches the time of day", gameMinutes => {
    const { adapter, environment, timeOfDay, receivedEvents } = adapterWiredToTimeOfDay();
    const clockBefore = timeOfDay.sample();
    expect(() => adapter.dispatch({ type: "set-server-time", gameMinutes })).toThrow(
      new RangeError(`Server time ${gameMinutes} must be a signed 32-bit integer of game minutes.`));
    expect(receivedEvents).toEqual([]);
    expect(timeOfDay.sample()).toEqual(clockBefore);
    expect(environment.inspection()).toMatchObject({ appliedEventCount: 0, rejectedEventCount: 0 });
    adapter.dispose();
  });

  it("accepts set-server-time at both signed 32-bit limits", () => {
    const { adapter, receivedEvents } = adapterWiredToTimeOfDay();
    adapter.dispatch({ type: "set-server-time", gameMinutes: -(2 ** 31) });
    adapter.dispatch({ type: "set-server-time", gameMinutes: 2 ** 31 - 1 });
    expect(receivedEvents).toEqual([{ type: "server-time", gameMinutes: -(2 ** 31) }, { type: "server-time", gameMinutes: 2 ** 31 - 1 }]);
    adapter.dispose();
  });

  it("emits nothing after dispose", () => {
    const { adapter, receivedEvents } = adapterWiredToTimeOfDay();
    adapter.dispose();
    adapter.dispatch({ type: "set-server-time", gameMinutes: 60 });
    expect(receivedEvents).toEqual([]);
  });
});
