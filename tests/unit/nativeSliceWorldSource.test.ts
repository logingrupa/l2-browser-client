import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { NativeSection } from "../../src/scene/world/loadNativeSection";
import { createNativeSliceRuntime, type NativeSliceSettings } from "../../src/runtime/createNativeSliceRuntime";
import { catalogNativeSliceWorldSource, type NativeSliceWorldSource } from "../../src/runtime/nativeSliceWorldSource";
import { createCollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { sandboxStartTileId } from "../../src/scene/world/selectedNativeTile";
import { servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";

const boundaries = vi.hoisted(() => ({ tile: vi.fn(), catalog: vi.fn() }));
vi.mock("../../src/scene/world/loadNativeTileChunks", () => ({ loadNativeTileChunks: boundaries.tile }));
vi.mock("../../src/assets/native/loadNativeCatalog", () => ({ loadNativeActorCatalog: boundaries.catalog }));
vi.mock("../../src/assets/native/readNativeCatalog", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/assets/native/readNativeCatalog")>(),
  readNativeCatalog: async () => ({ schemaVersion: 1, models: [], textures: [], sections: [], movers: [], npcProfiles: [], playerProfiles: [],
    animationAudio: [], combatAudio: [], worldAudio: [], effectComponents: [], tables: [], windows: [], tiles: [], materialPrograms: [], fonts: [], environments: [], skies: [], servedCatalogSha256: "c".repeat(64),
    laneCatalogSha256: null }),
}));

const settings: NativeSliceSettings = { playerProfileId: servedCharacterZeroPlayerProfile.id, origin: new Vector3(0, 0, 0) };

function stubWindowSearch(search: string) {
  vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { search } }));
}

describe("native slice world source", () => {
  let engine: NullEngine, scene: Scene, camera: ArcRotateCamera;
  beforeEach(() => {
    boundaries.tile.mockReset();
    boundaries.catalog.mockReset().mockResolvedValue({
      models: new Map([[servedCharacterZeroPlayerProfile.catalogId, {}], ["musveren:0", { manifest: { source: { object: "Native.Musveren" } } }]]),
      playerProfile: servedCharacterZeroPlayerProfile, playerProfiles: new Map([[servedCharacterZeroPlayerProfile.id, servedCharacterZeroPlayerProfile]]),
      npcProfiles: new Map([["npc:21622", { id: "npc:21622", npcId: 21622, mesh: "Native.Musveren", collisionHeight: 36, sourceUnitsPerMetre: 100, drawScale: 1.2, drawScale3D: [1, 1, 1] }]]),
    });
    engine = new NullEngine(); scene = new Scene(engine);
    camera = new ArcRotateCamera("World camera", 0, 1, 5, Vector3.Zero(), scene);
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(new EventTarget() as HTMLCanvasElement);
    stubWindowSearch("");
  });
  afterEach(() => { scene.dispose(); engine.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("loads the sandbox start tile 20_20 when the URL names no map, and leaves its collision cells to the tile stream", async () => {
    const section = { manifestSha256: "a".repeat(64) } as unknown as NativeSection, signal = new AbortController().signal;
    boundaries.tile.mockResolvedValueOnce(section);
    const world = await catalogNativeSliceWorldSource(scene, camera, signal);
    expect(sandboxStartTileId).toBe("20_20");
    expect(boundaries.tile).toHaveBeenCalledExactlyOnceWith(scene, signal, "20_20");
    expect(world.section).toBe(section);
    await expect(world.loadCollisionCells(createCollisionWorld(), signal)).resolves.toBeNull();
    expect(() => world.release()).not.toThrow();
  });

  it("loads the tile the map parameter names instead of the start tile", async () => {
    stubWindowSearch("?character=character-1&map=20_21");
    boundaries.tile.mockResolvedValueOnce(null);
    const signal = new AbortController().signal;
    await catalogNativeSliceWorldSource(scene, camera, signal);
    expect(boundaries.tile).toHaveBeenCalledExactlyOnceWith(scene, signal, "20_21");
  });

  it("uses the catalog source when the runtime is given no world source", async () => {
    boundaries.tile.mockResolvedValueOnce(null);
    await expect(createNativeSliceRuntime(scene, camera, settings, new AbortController().signal, { requireWorld: true }))
      .rejects.toThrow("The native world section is unavailable");
    expect(boundaries.tile).toHaveBeenCalledOnce();
    expect(boundaries.tile.mock.calls[0]![0]).toBe(scene);
    expect(boundaries.tile.mock.calls[0]![2]).toBe(sandboxStartTileId);
  });

  it("calls a supplied source with the passed camera and reports a missing section on the required route", async () => {
    const release = vi.fn();
    const suppliedSource = vi.fn<NativeSliceWorldSource>(async () => ({ section: null, release, loadCollisionCells: () => Promise.resolve(null) }));
    await expect(createNativeSliceRuntime(scene, camera, settings, new AbortController().signal, { requireWorld: true, worldSource: suppliedSource }))
      .rejects.toThrow("The native world section is unavailable");
    expect(suppliedSource).toHaveBeenCalledOnce();
    const [sourceScene, sourceCamera, sourceSignal] = suppliedSource.mock.calls[0]!;
    expect(sourceScene).toBe(scene); expect(sourceCamera).toBe(camera); expect(sourceSignal).toBeInstanceOf(AbortSignal);
    expect(release).toHaveBeenCalledOnce();
    expect(boundaries.tile).not.toHaveBeenCalled();
    expect(window.__nativeSlice).toBeUndefined();
  });
});
