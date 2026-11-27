import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { committedMovementRules } from "../../src/runtime/committedMovementRules";
import { createCollisionWorld, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import {
  collisionCellContextFor, provideCollisionCellContext,
} from "../../src/scene/world/movement/collisionCellContext";
import { loadChunkCollisionCell, loadCollisionTile, nativeTileCollisionCellId } from "../../src/scene/world/movement/loadCollisionCells";
import type { NativeTileChunkManifest } from "../../src/scene/world/nativeTileChunkManifest";
import type { NativeTileResource } from "../../src/scene/world/nativeTileManifest";
import {
  collisionBspTreeFixtureArrays, collisionChunkFixtureArrays, collisionTileFixtureArrays, collisionVolumeFixtureArrays, fixtureTreeAssetSha256,
  writeCollisionFixture,
} from "../support/nativeTileCollisionFixture";
import { jsonBytes, sha256Hex } from "../support/nativeTileFixtureStore";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";

interface StoredCollisionResource {
  readonly resource: string;
  readonly sha256: string;
  readonly bytes: number;
}

type AssetRecordEdit = (assetRecord: Record<string, unknown>) => Record<string, unknown>;

const tileId = "20_21";
const footprintOfColumn = (column: number) => ({ minimumX: column * 4096, minimumY: 0, maximumX: (column + 1) * 4096, maximumY: 4096 });

function createFixtureStore() {
  const responses = new Map<string, Uint8Array<ArrayBuffer>>();
  const fetcher = vi.fn(async (path: string) => {
    const bytes = responses.get(path);
    return bytes === undefined ? new Response("missing", { status: 404 }) : new Response(bytes.slice().buffer);
  });
  vi.stubGlobal("fetch", fetcher);
  const store = (folder: string, arrays: readonly TypedPayloadFixtureArray[], editAssetRecord: AssetRecordEdit = record => record): StoredCollisionResource => {
    const fixture = writeCollisionFixture(arrays);
    const payloadBytes = new Uint8Array(fixture.payloadBytes);
    const assetRecord = editAssetRecord({ ...fixture.assetRecord, payload: { file: "payload.bin", sha256: sha256Hex(payloadBytes), bytes: payloadBytes.byteLength } });
    const assetBytes = jsonBytes(assetRecord), assetSha256 = sha256Hex(assetBytes);
    const directory = `/l2/maps/${assetSha256}/${folder}`;
    responses.set(`${directory}/asset.json`, assetBytes);
    responses.set(`${directory}/payload.bin`, payloadBytes);
    return { resource: `${directory}/asset.json`, sha256: assetSha256, bytes: assetBytes.byteLength };
  };
  return { responses, fetcher, store };
}

function chunkManifest(chunkId: string, collision: StoredCollisionResource | null): NativeTileChunkManifest {
  return {
    kind: "native-tile-chunk-runtime", schemaVersion: 1, tileId, chunkId, sectorRange: { firstColumn: 0, lastColumn: 3, firstRow: 0, lastRow: 3 },
    terrain: null, models: [], bsp: null, collision: collision === null ? null : { resource: collision.resource, sha256: collision.sha256 }, gaps: [],
  };
}

const tileCollisionResource = (stored: StoredCollisionResource): NativeTileResource =>
  ({ kind: "native-tile-collision", manifest: stored.resource, manifestSha256: stored.sha256, manifestBytes: stored.bytes });

function requiredWorld(...chunkIds: string[]): CollisionWorld {
  const world = createCollisionWorld();
  chunkIds.forEach((chunkId, column) => world.requireCell(nativeTileCollisionCellId(tileId, chunkId), footprintOfColumn(column)));
  return world;
}

const signal = () => new AbortController().signal;
const pinnedFixtureTree: ReadonlySet<string> = new Set([fixtureTreeAssetSha256]);
const noPinnedTree: ReadonlySet<string> = new Set();

const crossTileStaticWithTreeArrays = () => [...collisionBspTreeFixtureArrays(), ...collisionVolumeFixtureArrays(),
  ...collisionChunkFixtureArrays().filter(array => /^(SMSH|PLAC|TREE)\./.test(array.name))];

function flipStoredByte(responses: Map<string, Uint8Array<ArrayBuffer>>, path: string): void {
  const bytes = responses.get(path)!;
  bytes.set([bytes[0]! ^ 1], 0);
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("collision cell loading", () => {
  it("decodes a pinned chunk cell and a collision tile and leaves adding them to the caller", async () => {
    const { store } = createFixtureStore();
    const chunk = chunkManifest("chunk-0-0", store("native-tile-chunk-collision", collisionChunkFixtureArrays()));
    const tileCollision = tileCollisionResource(store("native-tile-collision", collisionTileFixtureArrays()));
    const world = requiredWorld("chunk-0-0");
    const cell = await loadChunkCollisionCell(chunk, pinnedFixtureTree, signal());
    expect(cell.cellId).toBe("20_21/chunk-0-0");
    const tile = await loadCollisionTile(tileId, tileCollision, noPinnedTree, signal());
    expect(tile.volumes.map(volume => volume.exportIndex)).toEqual([417]);
    expect(tile.bspTree.nodeCount).toBe(3);
    expect(world.residentCells()).toEqual([]);
    expect(world.collisionReadiness({ x: 100, y: 100 })).toBe("cell-not-resident");
  });

  it("keeps the collision tree a pinned chunk placement references", async () => {
    const { store } = createFixtureStore();
    const cell = await loadChunkCollisionCell(chunkManifest("chunk-0-0", store("native-tile-chunk-collision", collisionChunkFixtureArrays())),
      pinnedFixtureTree, signal());
    expect(cell.placements.map(placement => placement.collisionTree?.assetSha256)).toEqual([fixtureTreeAssetSha256]);
  });

  it("refuses a chunk cell whose placement references a collision tree the tile manifest does not pin, naming the tree and the tile", async () => {
    const { store } = createFixtureStore();
    const chunk = chunkManifest("chunk-0-0", store("native-tile-chunk-collision", collisionChunkFixtureArrays()));
    await expect(loadChunkCollisionCell(chunk, new Set(["ef".repeat(32)]), signal())).rejects.toThrow(
      `Native tile ${tileId} chunk chunk-0-0 collision references collision tree ${fixtureTreeAssetSha256}, which the tile manifest does not pin.`);
  });

  it("refuses a collision tile whose cross-tile static placement references an unpinned collision tree and keeps a pinned one", async () => {
    const { store } = createFixtureStore();
    const tileCollision = tileCollisionResource(store("native-tile-collision", crossTileStaticWithTreeArrays()));
    await expect(loadCollisionTile(tileId, tileCollision, noPinnedTree, signal())).rejects.toThrow(
      `Native tile ${tileId} collision references collision tree ${fixtureTreeAssetSha256}, which the tile manifest does not pin.`);
    const tile = await loadCollisionTile(tileId, tileCollision, pinnedFixtureTree, signal());
    expect(tile.crossTileStatics.placements.map(placement => placement.collisionTree?.assetSha256)).toEqual([fixtureTreeAssetSha256]);
  });

  it("refuses a chunk collision resource whose bytes differ from its SHA-256 pin", async () => {
    const { store, responses } = createFixtureStore();
    const chunkStored = store("native-tile-chunk-collision", collisionChunkFixtureArrays());
    flipStoredByte(responses, chunkStored.resource);
    await expect(loadChunkCollisionCell(chunkManifest("chunk-0-0", chunkStored), pinnedFixtureTree, signal())).rejects.toThrow(/hash\/length mismatch/);
  });

  it("refuses a tile collision resource whose length differs from its record", async () => {
    const { store } = createFixtureStore();
    const tileStored = store("native-tile-collision", collisionTileFixtureArrays());
    await expect(loadCollisionTile(tileId, { ...tileCollisionResource(tileStored), manifestBytes: tileStored.bytes + 1 }, noPinnedTree, signal()))
      .rejects.toThrow(/hash\/length mismatch/);
  });

  it("refuses a payload whose bytes differ from the payload pin in asset.json", async () => {
    const { store, responses } = createFixtureStore();
    const tileStored = store("native-tile-collision", collisionTileFixtureArrays());
    flipStoredByte(responses, tileStored.resource.replace("asset.json", "payload.bin"));
    await expect(loadCollisionTile(tileId, tileCollisionResource(tileStored), noPinnedTree, signal())).rejects.toThrow(/hash\/length mismatch/);
  });

  it.each([
    ["units that are not source", (record: Record<string, unknown>) => ({ ...record, units: "metre" }), /units must be "source"/],
    ["axes that are not UE2 Z up", (record: Record<string, unknown>) => ({ ...record, axes: "gltf-y-up" }), /axes must be "ue2-z-up"/],
    ["no payload pin", ({ payload: _payload, ...record }: Record<string, unknown>) => record, /has no payload pin/],
    ["a payload pin naming another file", (record: Record<string, unknown>) => ({ ...record, payload: { ...(record.payload as object), file: "../payload.bin" } }),
      /payload pin must name payload\.bin/],
  ])("refuses an asset.json with %s", async (_case, editAssetRecord, message) => {
    const { store } = createFixtureStore();
    const tileStored = store("native-tile-collision", collisionTileFixtureArrays(), editAssetRecord);
    await expect(loadCollisionTile(tileId, tileCollisionResource(tileStored), noPinnedTree, signal())).rejects.toThrow(message);
  });

  it("refuses a resource path outside /l2/", async () => {
    createFixtureStore();
    const outsidePath = { resource: "/etc/native-tile-chunk-collision/asset.json", sha256: "a".repeat(64), bytes: 1 };
    const tileCollision: NativeTileResource = { kind: "native-tile-collision", manifest: "/etc/asset.json", manifestSha256: "b".repeat(64), manifestBytes: 1 };
    await expect(loadChunkCollisionCell(chunkManifest("chunk-0-0", outsidePath), pinnedFixtureTree, signal()))
      .rejects.toThrow(/bounded \/l2 path/);
    await expect(loadCollisionTile(tileId, tileCollision, noPinnedTree, signal())).rejects.toThrow(/bounded \/l2 path/);
  });

  it("refuses a tile resource that is not native-tile-collision and a chunk without a collision resource", async () => {
    const { store } = createFixtureStore();
    const tileStored = store("native-tile-collision", collisionTileFixtureArrays());
    await expect(loadCollisionTile(tileId, { ...tileCollisionResource(tileStored), kind: "movers" }, noPinnedTree, signal()))
      .rejects.toThrow(/is not a native-tile-collision resource/);
    await expect(loadChunkCollisionCell(chunkManifest("chunk-0-0", null), pinnedFixtureTree, signal()))
      .rejects.toThrow(/20_21\/chunk-0-0 has no collision resource/);
  });

  it("rejects when the load is aborted", async () => {
    const { store } = createFixtureStore();
    const chunk = chunkManifest("chunk-0-0", store("native-tile-chunk-collision", collisionChunkFixtureArrays()));
    const lifetime = new AbortController();
    const load = loadChunkCollisionCell(chunk, pinnedFixtureTree, lifetime.signal);
    lifetime.abort();
    await expect(load).rejects.toThrow();
  });
});

describe("collision cell context", () => {
  const createScene = () => {
    const engine = new NullEngine();
    return { engine, scene: new Scene(engine) };
  };

  it("hands the world, the movement rules and the focus to the scene and refuses a second provider", () => {
    const { engine, scene } = createScene();
    const world = createCollisionWorld();
    expect(collisionCellContextFor(scene)).toBeNull();
    const context = { world, rules: committedMovementRules, focusPosition: () => ({ x: 1.5, y: 2, z: -3.25 }) };
    const withdraw = provideCollisionCellContext(scene, context);
    expect(collisionCellContextFor(scene)).toBe(context);
    expect(collisionCellContextFor(scene)?.rules).toBe(committedMovementRules);
    expect(() => provideCollisionCellContext(scene, { world, rules: committedMovementRules, focusPosition: () => null })).toThrow(/already has a collision cell context provider/);
    withdraw();
    expect(collisionCellContextFor(scene)).toBeNull();
    scene.dispose();
    engine.dispose();
  });

  it("withdraws the context when the scene is disposed", () => {
    const { engine, scene } = createScene();
    provideCollisionCellContext(scene, { world: createCollisionWorld(), rules: committedMovementRules, focusPosition: () => null });
    scene.dispose();
    expect(collisionCellContextFor(scene)).toBeNull();
    engine.dispose();
  });
});
