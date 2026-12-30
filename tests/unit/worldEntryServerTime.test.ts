import { afterEach, describe, expect, it, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { buildLightingTables } from "../../src/environment/model/lightmapRebuild/lightingTables";
import { loadNativeSliceWorld } from "../../src/runtime/loadNativeSliceWorld";
import { rebuildLightEnvironment } from "../../src/scene/world/lighting/attachTileLighting";
import { rebuiltLightmapNotes, type RebuiltLightmapResult } from "../../src/scene/world/lighting/composeRebuiltLightmap";
import { composeRebuiltLightmapRequest } from "../../src/scene/world/lighting/rebuiltLightmapRequest";
import type { RebuildLightEnvironment } from "../../src/scene/world/lighting/rebuildShadowLights";
import { worldTimeOfDayFor } from "../../src/scene/world/worldTimeOfDay";
import { readSandboxWorldEntry } from "../../src/world/sandboxWorldEntry";
import type { WorldEntry } from "../../src/world/worldTypes";
import { movableSunRebuildRequest } from "../support/lightmapRebuildFixture";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";
import { noStaticPlacementIds } from "../../src/scene/world/nativeTileStaticPlacements";
import { stubNativeSliceWorldSection } from "../support/nativeSliceWorldSectionStub";

vi.mock("../../src/scene/world/nativeSkyPresentation", () => ({ createNativeSkyPresentation: vi.fn(async () => null) }));
vi.mock("../../src/scene/world/worldTimeOfDay", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/scene/world/worldTimeOfDay")>();
  return { ...original, loadWorldTimeOfDay: vi.fn(async (scene: Scene) => original.startWorldTimeOfDay(scene, dayNightTimeTables(), () => 0)) };
});

const scenes: Scene[] = [];
const lightingTables = buildLightingTables();
afterEach(() => { for (const scene of scenes.splice(0)) { const engine = scene.getEngine(); scene.dispose(); engine.dispose(); } });

interface SunCompositeAtTileAttach {
  readonly environment: RebuildLightEnvironment;
  readonly composite: RebuiltLightmapResult;
}

async function composeSunWhenTileLightingAttaches(worldEntry: WorldEntry): Promise<SunCompositeAtTileAttach> {
  const scene = new Scene(new NullEngine());
  scenes.push(scene);
  const camera = new ArcRotateCamera("slice camera", 0, 0, 10, Vector3.Zero(), scene);
  let composed: SunCompositeAtTileAttach | null = null;
  const world = await loadNativeSliceWorld(scene, camera, { playerProfileId: "character-0", origin: Vector3.Zero(), flamePreviewEnabled: false }, async () => {
    const timeOfDay = worldTimeOfDayFor(scene);
    if (timeOfDay.status !== "running") throw new Error(`The world time of day is a gap: ${timeOfDay.reason}.`);
    const environment = rebuildLightEnvironment(timeOfDay, 0);
    composed = { environment, composite: composeRebuiltLightmapRequest(movableSunRebuildRequest(environment), lightingTables) };
    return { section: stubNativeSliceWorldSection(), release: () => {}, loadCollisionCells: () => Promise.resolve(null), staticPlacementIdOf: noStaticPlacementIds };
  }, new AbortController().signal, { worldEntry, validateLifetime: () => {} });
  world.release();
  if (composed === null) throw new Error("The world source never attached tile lighting.");
  return composed;
}

function compositeNotes(composite: RebuiltLightmapResult) {
  if (composite.status !== "resolved") throw new Error(`The sun composite is unresolved: ${composite.reason}.`);
  return composite.value.notes;
}

describe("world entry server time before the map loads", () => {
  it("builds the first sun lightmap composite at the world-entry server hour, as SetNTime runs before the native map loads", async () => {
    const { environment, composite } = await composeSunWhenTileLightingAttaches({ serverGameMinutes: 878 });
    expect(environment.hourSource).toBe("server-time");
    expect(Math.trunc(environment.hour)).toBe(14);
    expect(environment.hour).toBeCloseTo(14 + 38 / 60, 5);
    expect(compositeNotes(composite)).not.toContain(rebuiltLightmapNotes.sunBuiltBeforeServerTime);
  });

  it.each([[878, 1], [120, 3]])("runs UpdateNTime before the first sun composite, so world entry at %i game minutes builds it in day part %i", async (serverGameMinutes, dayPart) => {
    const { environment } = await composeSunWhenTileLightingAttaches({ serverGameMinutes });
    expect(environment.dayPart).toBe(dayPart);
  });

  it("keeps the built-before-server-time note when the world entry carries no server time", async () => {
    const { environment, composite } = await composeSunWhenTileLightingAttaches({ serverGameMinutes: null });
    expect(environment).toMatchObject({ hour: 12, hourSource: "start-time" });
    expect(compositeNotes(composite)).toContain(rebuiltLightmapNotes.sunBuiltBeforeServerTime);
  });
});

describe("sandbox world entry from the serverGameMinutes parameter", () => {
  it.each<[string, number | null]>([
    ["", null], ["?map=20_20", null], ["?serverGameMinutes=878", 878], ["?map=20_20&serverGameMinutes=0", 0],
    ["?serverGameMinutes=-60", -60], ["?serverGameMinutes=2147483647", 2147483647], ["?serverGameMinutes=-2147483648", -2147483648],
  ])("reads %j as server game minutes %j", (search, serverGameMinutes) => {
    expect(readSandboxWorldEntry(search)).toEqual({ serverGameMinutes });
  });

  it.each(["?serverGameMinutes=", "?serverGameMinutes=14.5", "?serverGameMinutes=1e3", "?serverGameMinutes=abc", "?serverGameMinutes=+5",
    "?serverGameMinutes=2147483648", "?serverGameMinutes=-2147483649", "?serverGameMinutes=1&serverGameMinutes=2"])("refuses %s", search => {
    expect(() => readSandboxWorldEntry(search)).toThrow(RangeError);
    expect(() => readSandboxWorldEntry(search)).toThrow(/^The serverGameMinutes parameter must be one signed 32-bit integer of game minutes, not "/);
  });
});
