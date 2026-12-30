import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { loadNativeSliceWorld } from "../../src/runtime/loadNativeSliceWorld";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";
import type { NativeSliceWorldSourceResult } from "../../src/runtime/nativeSliceWorldSource";
import { stubNativeSliceWorldSection } from "../support/nativeSliceWorldSectionStub";

vi.mock("../../src/scene/world/nativeSkyPresentation", () => ({ createNativeSkyPresentation: vi.fn(async () => null) }));

describe("native slice world collision loader", () => {
  let engine: NullEngine, scene: Scene, camera: ArcRotateCamera;
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine);
    camera = new ArcRotateCamera("slice camera", 0, 0, 10, Vector3.Zero(), scene);
  });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  const sourceCollisionLoader: NativeSliceWorldSourceResult["loadCollisionCells"] = () => Promise.resolve(null);
  const sourcePlacementJoin: NativeSliceWorldSourceResult["staticPlacementIdOf"] = () => "interlude:20_20.StaticMeshActor1910";

  function loadWorldFrom(section: NativeSection | null, releaseSource: () => void = () => {}) {
    return loadNativeSliceWorld(scene, camera, { playerProfileId: "character-0", origin: Vector3.Zero(), flamePreviewEnabled: false },
      async () => ({ section, release: releaseSource, loadCollisionCells: sourceCollisionLoader, staticPlacementIdOf: sourcePlacementJoin }), new AbortController().signal,
      { worldEntry: { serverGameMinutes: null }, validateLifetime: () => {} });
  }

  it("uses the world source's collision loader and static placement join once its section loads", async () => {
    const world = await loadWorldFrom(stubNativeSliceWorldSection());
    expect(world.loadCollisionCells).toBe(sourceCollisionLoader);
    expect(world.staticPlacementIdOf).toBe(sourcePlacementJoin);
    world.release();
  });

  it("rejects a world source that loads no section and releases the source", async () => {
    const releaseSource = vi.fn();
    await expect(loadWorldFrom(null, releaseSource)).rejects.toThrow("The native world section is unavailable. Reload to try again.");
    expect(releaseSource).toHaveBeenCalledOnce();
  });

  it("rejects a section without a surface candidate and releases the section and the source", async () => {
    const releaseSource = vi.fn(), dispose = vi.fn();
    await expect(loadWorldFrom(stubNativeSliceWorldSection({ spawnCandidate: null, dispose }), releaseSource))
      .rejects.toThrow("The staged native section has no source-derived surface candidate.");
    expect(dispose).toHaveBeenCalledOnce(); expect(releaseSource).toHaveBeenCalledOnce();
  });
});
