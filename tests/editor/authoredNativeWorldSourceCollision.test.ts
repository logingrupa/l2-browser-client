import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { authoredNativeWorldSource } from "../../src/editor/authoredNativeWorldSource";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";
import type { NativeSliceWorldSourceResult } from "../../src/runtime/nativeSliceWorldSource";
import { createCollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { noStaticPlacementIds } from "../../src/scene/world/nativeTileStaticPlacements";

const boundaries = vi.hoisted(() => ({ attachAuthored: vi.fn(), restoreMaterials: vi.fn(), catalogSource: vi.fn(), tileCollision: vi.fn() }));
vi.mock("../../src/scene/world/loadAuthoredNativeSection", () => ({ attachAuthoredNativeSection: boundaries.attachAuthored }));
vi.mock("../../src/editor/restoreEditorAuthoredMaterials", () => ({ restoreEditorAuthoredMaterials: boundaries.restoreMaterials }));
vi.mock("../../src/runtime/nativeSliceWorldSource", () => ({ catalogNativeSliceWorldSource: boundaries.catalogSource }));
vi.mock("../../src/runtime/tileCollisionCells", () => ({ loadTileCollisionCells: boundaries.tileCollision }));

const scene = {} as Scene, camera = {} as ArcRotateCamera;

describe("authored native world source collision", () => {
  let restoreMaterials: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    restoreMaterials = vi.fn();
    boundaries.attachAuthored.mockReset();
    boundaries.restoreMaterials.mockReset().mockReturnValue(restoreMaterials);
    boundaries.catalogSource.mockReset();
    boundaries.tileCollision.mockReset();
  });

  it("loads the tile 20_20 collision cells for an attached authored section, whatever map the URL names, and joins its static placements once resident", async () => {
    const authoredSection = { removedZReflection: false } as unknown as NativeSection;
    boundaries.attachAuthored.mockReturnValueOnce(authoredSection);
    const tileCollisionLoad = { tileId: "20_20", residentCellIds: ["20_20:0_0"], chunkGaps: [],
      placementIdByExportIndex: new Map([[922, "interlude:20_20.StaticMeshActor1910"]]) };
    boundaries.tileCollision.mockResolvedValueOnce(tileCollisionLoad);
    const signal = new AbortController().signal, collisionWorld = createCollisionWorld();
    const world = await authoredNativeWorldSource(scene, camera, signal);
    expect(world.section).toBe(authoredSection);
    expect(world.staticPlacementIdOf("20_20", 922)).toBeNull();
    await expect(world.loadCollisionCells(collisionWorld, signal)).resolves.toBe(tileCollisionLoad);
    expect(world.staticPlacementIdOf("20_20", 922)).toBe("interlude:20_20.StaticMeshActor1910");
    expect(world.staticPlacementIdOf("20_21", 922)).toBeNull();
    expect(boundaries.tileCollision).toHaveBeenCalledExactlyOnceWith(collisionWorld, "20_20", signal);
    expect(boundaries.catalogSource).not.toHaveBeenCalled();
    world.release();
    expect(restoreMaterials).toHaveBeenCalledOnce();
  });

  it("passes the catalog source's collision loader through when no authored section is attached", async () => {
    boundaries.attachAuthored.mockReturnValueOnce(null);
    const catalogRelease = vi.fn();
    const catalogWorld: NativeSliceWorldSourceResult = { section: { manifestSha256: "a".repeat(64) } as unknown as NativeSection,
      release: catalogRelease, loadCollisionCells: () => Promise.resolve(null), staticPlacementIdOf: noStaticPlacementIds };
    boundaries.catalogSource.mockResolvedValueOnce(catalogWorld);
    const signal = new AbortController().signal;
    const world = await authoredNativeWorldSource(scene, camera, signal);
    expect(boundaries.catalogSource).toHaveBeenCalledExactlyOnceWith(scene, camera, signal);
    expect(world.section).toBe(catalogWorld.section);
    expect(world.loadCollisionCells).toBe(catalogWorld.loadCollisionCells);
    expect(world.staticPlacementIdOf).toBe(catalogWorld.staticPlacementIdOf);
    expect(boundaries.tileCollision).not.toHaveBeenCalled();
    world.release();
    expect(catalogRelease).toHaveBeenCalledOnce();
    expect(restoreMaterials).toHaveBeenCalledOnce();
  });
});
