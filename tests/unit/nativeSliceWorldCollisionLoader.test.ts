import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { loadNativeSliceWorld } from "../../src/runtime/loadNativeSliceWorld";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";
import type { NativeSliceWorldSourceResult } from "../../src/runtime/nativeSliceWorldSource";
import { createCollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";

vi.mock("../../src/scene/world/nativeSkyPresentation", () => ({ createNativeSkyPresentation: vi.fn(async () => null) }));

const noWorldSectionCollisionMessage = "No native world section is loaded, so no tile collision is resident.";

function stubSection(spawnCandidate: Vector3 | null): NativeSection {
  return { tileMovers: null, spawnCandidate, inspection: () => ({ materialFailure: null }), dispose: () => {} } as unknown as NativeSection;
}

describe("native slice world collision loader", () => {
  let engine: NullEngine, scene: Scene, camera: ArcRotateCamera;
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine);
    camera = new ArcRotateCamera("slice camera", 0, 0, 10, Vector3.Zero(), scene);
  });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  async function loadWorldFrom(section: NativeSection | null) {
    const sourceCollisionLoader: NativeSliceWorldSourceResult["loadCollisionCells"] = () => Promise.resolve(null);
    const sourcePlacementJoin: NativeSliceWorldSourceResult["staticPlacementIdOf"] = () => "interlude:20_20.StaticMeshActor1910";
    const world = await loadNativeSliceWorld(scene, camera, { playerProfileId: "character-0", origin: Vector3.Zero(), flamePreviewEnabled: false },
      async () => ({ section, release: () => {}, loadCollisionCells: sourceCollisionLoader, staticPlacementIdOf: sourcePlacementJoin }), new AbortController().signal,
      { requireWorld: false, worldEntry: { serverGameMinutes: null }, validateLifetime: () => {} });
    return { world, sourceCollisionLoader, sourcePlacementJoin };
  }

  it("uses the world source's collision loader and static placement join once its section loads", async () => {
    const { world, sourceCollisionLoader, sourcePlacementJoin } = await loadWorldFrom(stubSection(Vector3.Zero()));
    expect(world.worldFailure).toBeUndefined();
    expect(world.loadCollisionCells).toBe(sourceCollisionLoader);
    expect(world.staticPlacementIdOf).toBe(sourcePlacementJoin);
    world.release();
  });

  it("refuses collision when the world source loads no section", async () => {
    const { world } = await loadWorldFrom(null);
    expect(world.section).toBeNull();
    await expect(world.loadCollisionCells(createCollisionWorld(), new AbortController().signal)).rejects.toThrow(noWorldSectionCollisionMessage);
    world.release();
  });

  it("drops the source's collision loader and refuses collision when the loaded section fails on the optional route", async () => {
    const { world, sourceCollisionLoader } = await loadWorldFrom(stubSection(null));
    expect(world.worldFailure).toBe("The staged native section has no source-derived surface candidate.");
    expect(world.section).toBeNull();
    expect(world.loadCollisionCells).not.toBe(sourceCollisionLoader);
    expect(world.staticPlacementIdOf("20_20", 922)).toBeNull();
    await expect(world.loadCollisionCells(createCollisionWorld(), new AbortController().signal)).rejects.toThrow(noWorldSectionCollisionMessage);
    world.release();
  });
});
