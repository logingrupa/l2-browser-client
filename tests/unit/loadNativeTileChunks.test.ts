import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { loadNativeSliceWorld } from "../../src/runtime/loadNativeSliceWorld";
import { createNativeSkyPresentation } from "../../src/scene/world/nativeSkyPresentation";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";
import { nativeFlameModelId, nativeFlameSourceMesh } from "../../src/scene/world/nativeFlameGraphContract";
import { loadNativeTileChunks, type NativeTileSectionView } from "../../src/scene/world/loadNativeTileChunks";
import { decodeJsonDocument, fixtureTileId, jsonBytes, readFixtureTileFiles, sha256Hex } from "../support/nativeTileFixtureStore";
import { assetFixture } from "../fixtures/assetPackageFixture";
import { collisionTileArrays, emptyChunkArrays, wallTreeArrays } from "../fixtures/movement/movementCollisionFixtures";
import { replaceFixtureArray, writeCollisionFixture } from "../support/nativeTileCollisionFixture";
import { createTileFlameMaterialsPair, servedFlameTileStore, yawPlacementMatrix } from "../support/nativeTileFlameFixture";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";
import { provideDayNightTimeOfDay } from "../support/worldTimeOfDayFixture";

vi.mock("@babylonjs/core/Loading/sceneLoader", () => ({ LoadAssetContainerAsync: vi.fn() }));
vi.mock("../../src/scene/world/nativeSkyPresentation", () => ({ createNativeSkyPresentation: vi.fn(async () => null) }));
vi.mock("../../src/scene/world/lighting/loadTileLighting", async () => {
  const { tileLightingModel } = await import("../support/tileLightingFixture");
  return { loadTileLighting: async () => tileLightingModel() };
});

type Document = Record<string, unknown>;

function glb(document: object): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify(document));
  const size = (text.byteLength + 3) & ~3, bytes = new Uint8Array(20 + size), view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, bytes.length, true);
  view.setUint32(12, size, true); view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(32, 20); bytes.set(text, 20); return bytes;
}

interface TileStoreOptions {
  readonly secondChunkTerrain?: "loaded" | "hidden";
  readonly anchorLocation?: readonly number[];
  readonly secondChunkModels?: readonly Document[];
  readonly archives?: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  readonly secondChunkBsp?: { readonly glb: Uint8Array<ArrayBuffer>; readonly served?: Uint8Array<ArrayBuffer> };
  readonly tileMovers?: boolean;
  readonly tileMoverServerRealId?: number;
  readonly extraResources?: readonly Document[];
}

function tileMoverResponses(serverRealId: number): { readonly resource: Document; readonly responses: [string, Uint8Array<ArrayBuffer>][] } {
  const model = glb({ asset: { version: "2.0" }, extras: { fixture: "tile mover model" } }), modelSha256 = sha256Hex(model), archiveSha256 = "a".repeat(64);
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  const manifest = { kind: "native-tile-movers", schemaVersion: 1, tileId: fixtureTileId, sourceMap: { path: `maps/${fixtureTileId}.unr`, sha256: "c".repeat(64) },
    classEvidence: {}, gaps: [],
    models: [{ id: "interlude:fixture_s.Door", sourceObject: "fixture_s.Door",
      archive: { resource: `/l2/${archiveSha256}/asset.l2asset`, sha256: archiveSha256, bytes: 10 },
      model: { resource: `/l2/${archiveSha256}/model.glb`, sha256: modelSha256, bytes: model.byteLength } }],
    movers: [3, 7].map(index => ({ id: `interlude:${fixtureTileId}.Mover${index}`, actorName: `Mover${index}`, exportIndex: index,
      modelId: "interlude:fixture_s.Door", serverObject: { realId: serverRealId, id: 0, type: 0 }, closedMatrix: [...identity, index, 0, 0, 1],
      openMatrix: [...identity, index, 1, 0, 1], moveTimeSeconds: 1, initialKey: 0, initiallyClosed: true, keys: [], sounds: [],
      collision: { decision: "gap", slots: [], evidence: ["rule-disagreement:bStatic"] } })) };
  const bytes = jsonBytes(manifest), sha256 = sha256Hex(bytes), resource = `/l2/movers/${sha256}/tile-movers.json`;
  return { resource: { kind: "movers", manifest: resource, manifestSha256: sha256, manifestBytes: bytes.byteLength },
    responses: [[resource, bytes], [`/l2/${archiveSha256}/model.glb`, model]] };
}

const flatCollisionTerrainHeight = 32767;
const tileZeroZeroSourceX = -655360, tileZeroZeroSourceY = -589824;
const fixtureAnchorX = tileZeroZeroSourceX + 128, fixtureAnchorY = tileZeroZeroSourceY + 128;

function flatCollisionTerrainArrays(): TypedPayloadFixtureArray[] {
  const terrainArrays: readonly [string, readonly number[]][] = [
    ["TERR.location", [fixtureAnchorX, fixtureAnchorY, 0]], ["TERR.terrainScale", [128, 128, 256]], ["TERR.heightmapSize", [4, 4]], ["TERR.vertexRectangle", [0, 0, 4, 4]],
    ["TERR.heights", Array.from({ length: 16 }, () => flatCollisionTerrainHeight)], ["TERR.quadVisibility", Array.from({ length: 9 }, () => 1)],
    ["TERR.edgeTurn", Array.from({ length: 9 }, () => 0)],
  ];
  return terrainArrays.reduce((arrays, [name, values]) => replaceFixtureArray(arrays, name, values), emptyChunkArrays());
}

function storedCollisionResource(folder: string, arrays: readonly TypedPayloadFixtureArray[]) {
  const fixture = writeCollisionFixture(arrays);
  const payloadBytes = new Uint8Array(fixture.payloadBytes);
  const assetBytes = jsonBytes({ ...fixture.assetRecord, payload: { file: "payload.bin", sha256: sha256Hex(payloadBytes), bytes: payloadBytes.byteLength } });
  const assetSha256 = sha256Hex(assetBytes), directory = `/l2/maps/${assetSha256}/${folder}`;
  return { resource: `${directory}/asset.json`, sha256: assetSha256, bytes: assetBytes.byteLength,
    responses: [[`${directory}/asset.json`, assetBytes], [`${directory}/payload.bin`, payloadBytes]] as [string, Uint8Array<ArrayBuffer>][] };
}

function chunkBspGlb(sectionCount: number): Uint8Array<ArrayBuffer> {
  const sections = Array.from({ length: sectionCount }, (_, primitive) => ({ primitive, material: "Fixture_T.Floor", unlit: false, lightmap: -1,
    nativeRenderSection: primitive, translucent: false, water: false }));
  const nodeRanges = sections.map((_, primitive) => ({ node: primitive, primitive, firstIndex: 0, indexCount: 6 }));
  return glb({ asset: { version: "2.0" }, extras: { nativeBspChunk: "chunk-0-1", nativeBspSections: sections, nativeBspNodeRanges: nodeRanges } });
}

function tileStore(options: TileStoreOptions = {}) {
  const fixture = readFixtureTileFiles();
  const secondTerrainBytes = glb({ asset: { version: "2.0" }, extras: { fixture: "second chunk terrain" }, meshes: [{ extras: { nativeLayers: [] } }] });
  const secondTerrainSha256 = sha256Hex(secondTerrainBytes);
  const secondChunk = decodeJsonDocument(fixture.chunk.bytes);
  secondChunk.chunkId = "chunk-0-1";
  secondChunk.sectorRange = { firstColumn: 0, lastColumn: 0, firstRow: 4, lastRow: 4 };
  if (options.secondChunkTerrain === "hidden") {
    secondChunk.terrain = null;
    const pending = (secondChunk.gaps as Document[])[0]!;
    secondChunk.gaps = [...(secondChunk.gaps as Document[]), { ...pending, step: "terrain", status: "gap", reason: "terrain-quads-all-hidden",
      sourceIdentity: { ...(pending.sourceIdentity as Document), object: "Fixture.TerrainInfo0.TerrainSector0" } }]
      .sort((left, right) => String(left.step).localeCompare(String(right.step)));
  } else {
    secondChunk.terrain = { resource: `/l2/maps/${secondTerrainSha256}/native-tile-chunk-terrain/terrain.glb`, sha256: secondTerrainSha256,
      maskUvRule: "verified" };
  }
  if (options.secondChunkModels) {
    secondChunk.models = options.secondChunkModels;
    secondChunk.gaps = (secondChunk.gaps as Document[]).filter(row => row.step !== "meshes");
  }
  const bspResponses: [string, Uint8Array<ArrayBuffer>][] = [];
  if (options.secondChunkBsp) {
    const bspSha256 = sha256Hex(options.secondChunkBsp.glb), resource = `/l2/maps/${bspSha256}/native-tile-chunk-bsp/bsp.glb`;
    secondChunk.bsp = { resource, sha256: bspSha256 };
    secondChunk.gaps = (secondChunk.gaps as Document[]).filter(row => row.step !== "bsp");
    bspResponses.push([resource, options.secondChunkBsp.served ?? options.secondChunkBsp.glb]);
  }
  const secondChunkBytes = jsonBytes(secondChunk), secondChunkSha256 = sha256Hex(secondChunkBytes);
  const chunkCollision = storedCollisionResource("native-tile-chunk-collision", flatCollisionTerrainArrays());
  const tileCollision = storedCollisionResource("native-tile-collision", collisionTileArrays(wallTreeArrays()));
  const firstChunk = decodeJsonDocument(fixture.chunk.bytes);
  firstChunk.collision = { resource: chunkCollision.resource, sha256: chunkCollision.sha256 };
  const firstChunkBytes = jsonBytes(firstChunk), firstChunkSha256 = sha256Hex(firstChunkBytes);
  const firstChunkPath = `/l2/maps/${firstChunkSha256}/native-tile-chunk-runtime/manifest.json`;
  const tile = decodeJsonDocument(fixture.tile.bytes);
  tile.anchor = { ...(tile.anchor as Document), location: options.anchorLocation ?? [fixtureAnchorX, fixtureAnchorY, 200] };
  const movers = options.tileMovers ? tileMoverResponses(options.tileMoverServerRealId ?? 0) : null;
  tile.resources = [{ kind: "native-tile-collision", manifest: tileCollision.resource, manifestSha256: tileCollision.sha256, manifestBytes: tileCollision.bytes },
    ...(movers ? [movers.resource] : []), ...(options.extraResources ?? [])];
  tile.chunks = [{ chunkId: "chunk-0-0", manifestSha256: firstChunkSha256, manifestBytes: firstChunkBytes.byteLength, manifest: firstChunkPath },
    { chunkId: "chunk-0-1", manifestSha256: secondChunkSha256, manifestBytes: secondChunkBytes.byteLength,
      manifest: `/l2/maps/${secondChunkSha256}/native-tile-chunk-runtime/manifest.json` }];
  const tileBytes = jsonBytes(tile), tileSha256 = sha256Hex(tileBytes);
  const tilePath = `/l2/tiles/${tileSha256}/tile.json`;
  const catalog = { schemaVersion: 1, models: [], tiles: [{ id: fixtureTileId, manifest: tilePath, manifestSha256: tileSha256, manifestBytes: tileBytes.byteLength }] };
  const responses = new Map<string, Uint8Array<ArrayBuffer>>([
    ["/l2/catalog.json", jsonBytes(catalog)], [tilePath, tileBytes], [firstChunkPath, firstChunkBytes], [fixture.terrain.path, fixture.terrain.bytes],
    ...chunkCollision.responses, ...tileCollision.responses,
    [`/l2/maps/${secondChunkSha256}/native-tile-chunk-runtime/manifest.json`, secondChunkBytes],
    [`/l2/maps/${secondTerrainSha256}/native-tile-chunk-terrain/terrain.glb`, secondTerrainBytes], ...(options.archives ?? []), ...bspResponses,
    ...(movers?.responses ?? []),
  ]);
  const terrainCentres = new Map([[fixture.terrain.sha256, { x: 1.28, z: 1.28 }], [secondTerrainSha256, { x: 1.28, z: 5 }]]);
  return { fixture, tilePath, tileSha256, responses, terrainCentres, secondTerrainSha256 };
}

describe("native tile chunk loading", () => {
  let engine: NullEngine, scene: Scene, loaded: NativeSection[];
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine); scene.useRightHandedSystem = true; loaded = [];
    vi.mocked(LoadAssetContainerAsync).mockReset();
  });
  afterEach(() => { for (const section of loaded) section.dispose(); scene.dispose(); engine.dispose(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  function serve(store: ReturnType<typeof tileStore>) {
    const fetcher = vi.fn(async (url: string) => {
      const value = store.responses.get(url);
      return new Response(value?.slice().buffer ?? "missing", { status: value ? 200 : 404 });
    });
    vi.stubGlobal("fetch", fetcher);
    vi.mocked(LoadAssetContainerAsync).mockImplementation(async (bytes) => {
      const centre = store.terrainCentres.get(sha256Hex(bytes as Uint8Array));
      if (!centre) {
        const container = new AssetContainer(scene), mesh = MeshBuilder.CreateBox("static mesh", { size: 1 }, scene);
        container.meshes.push(mesh); container.removeAllFromScene(); return container;
      }
      const container = new AssetContainer(scene), mesh = MeshBuilder.CreateBox(`terrain ${centre.z}`, { width: 2.56, height: 0.1, depth: 2.56 }, scene);
      mesh.position.set(centre.x, 0, centre.z); mesh.metadata = { gltf: { extras: { nativeObject: "Fixture.TerrainInfo0" } } };
      mesh.material = new StandardMaterial(`terrain material ${centre.z}`, scene);
      container.meshes.push(mesh); container.materials.push(mesh.material); container.removeAllFromScene(); return container;
    });
    return fetcher;
  }

  async function load(tileId = fixtureTileId) {
    const section = await loadNativeTileChunks(scene, new AbortController().signal, tileId);
    if (section) loaded.push(section);
    return section;
  }

  it("loads every chunk terrain in manifest order and spawns on the first collision hit below the anchor in glTF axes", async () => {
    const store = tileStore(); serve(store);
    const section = (await load())!;
    const view = section.manifest as NativeTileSectionView;
    expect(view).toMatchObject({ kind: "native-tile-runtime", tileId: fixtureTileId, models: [], placements: [],
      terrain: { file: "terrain.glb", sha256: store.fixture.terrain.sha256, bytes: store.fixture.terrain.bytes.byteLength, materialStatus: "neutral-inspection" } });
    expect(view.terrainChunks.map(chunk => chunk.chunkId)).toEqual(["chunk-0-0", "chunk-0-1"]);
    expect(section.manifestSha256).toBe(store.tileSha256);
    expect(section.terrainMeshes.map(mesh => mesh.metadata.nativeTileChunk)).toEqual([
      { tileId: fixtureTileId, chunkId: "chunk-0-0" }, { tileId: fixtureTileId, chunkId: "chunk-0-1" }]);
    expect(section.terrainMeshes.every(mesh => mesh.metadata.worldTerrain && mesh.metadata.worldSupportsWalking && mesh.isPickable)).toBe(true);
    const spawn = section.spawnCandidate!;
    expect([spawn.x, spawn.z]).toEqual([fixtureAnchorX * 0.01, fixtureAnchorY * 0.01]);
    expect(spawn.y).toBeGreaterThanOrEqual(0);
    expect(spawn.y).toBeLessThan(0.01);
    expect(view.anchor).toMatchObject({ playerStart: "Fixture.PlayerStart0", authoredSourceLocation: [fixtureAnchorX, fixtureAnchorY, 200],
      anchorChunk: { tileId: fixtureTileId, chunkId: "chunk-0-0" }, floorPrimitiveKind: "terrain", floorPosition: spawn.asArray(),
      rule: "authored PlayerStart XY owned by the chunk (GetSWMapXY tile, integer half-open sector rectangle); first collision hit below the authored location; authored Z kept as a diagnostic" });
    expect(view.anchor.authoredHeightAboveFloorMetres).toBeCloseTo(2 - spawn.y, 6);
    expect(section.inspection().tileAnchor).toEqual(view.anchor);
    expect(section.supportMeshes).toEqual([]);
    expect(section.inspection()).toMatchObject({ modelCount: 0, placementCount: 0, bspMeshes: 0, collisionVerified: false, terrainMaterial: "neutral-inspection" });
    expect(view.gaps).toContain("meshes: step-pending:meshes");
  });

  it("loads the tile movers resource closed at each closed matrix and marks none of their meshes for collision", async () => {
    serve(tileStore({ tileMovers: true }));
    const section = (await load())!;
    const inspection = section.inspection();
    expect(inspection.moverCount).toBe(2);
    expect(inspection.moverGap).toBeNull();
    expect(inspection.moverCollisionMeshCount).toBe(0);
    expect(inspection.movers!.map(mover => [mover.id, mover.state, mover.matrix[12]])).toEqual([
      [`interlude:${fixtureTileId}.Mover3`, "closed", 3], [`interlude:${fixtureTileId}.Mover7`, "closed", 7]]);
    expect(section.tileMovers!.targets.flatMap(target => target.meshes).every(mesh => mesh.metadata.worldCollision === undefined)).toBe(true);
    section.dispose();
    expect(scene.transformNodes.filter(node => node.name.includes(".Mover"))).toEqual([]);
  });

  it("keeps the tile and reports a movers gap when the tile mover manifest refuses a mover", async () => {
    serve(tileStore({ tileMovers: true, tileMoverServerRealId: -1 }));
    const section = (await load())!;
    expect(section.tileMovers).toBeNull();
    expect(section.inspection()).toMatchObject({ moverCount: 0, moverGap: "movers-invalid:Native tile mover identity, motion or timing is invalid." });
    expect(section.terrainMeshes).toHaveLength(2);
    expect(scene.transformNodes.filter(node => node.name.includes(".Mover"))).toEqual([]);
  });

  it("hands the tile movers to the slice world as its door targets", async () => {
    const store = tileStore({ tileMovers: true }); serve(store);
    const camera = new ArcRotateCamera("slice camera", 0, 0, 10, Vector3.Zero(), scene);
    const world = await loadNativeSliceWorld(scene, camera, { playerProfileId: "character-0", origin: Vector3.Zero(), flamePreviewEnabled: false },
      async (_scene, _camera, signal) => ({ section: await loadNativeTileChunks(_scene, signal, fixtureTileId), release: () => {},
        loadCollisionCells: () => Promise.resolve(null) }),
      new AbortController().signal, { requireWorld: false, worldEntry: { serverGameMinutes: null }, validateLifetime: () => {} });
    expect(world.worldFailure).toBeUndefined();
    expect(world.movers).toBe(world.section!.tileMovers);
    expect(world.movers!.targets.map(target => target.source.id)).toEqual([`interlude:${fixtureTileId}.Mover3`, `interlude:${fixtureTileId}.Mover7`]);
    const tile = decodeJsonDocument(store.responses.get(store.tilePath)!);
    expect(world.movers!.manifestSha256).toBe((tile.resources as Document[]).find(resource => resource.kind === "movers")!.manifestSha256);
    world.release();
    expect(scene.transformNodes.filter(node => node.name.includes(".Mover"))).toEqual([]);
  });

  it("hands the selected tile visibility binding to the shared sky as its FakeBackdrop view trigger", async () => {
    serve(tileStore({ tileMovers: true }));
    const tileVisibility = { frame: () => null };
    const section = { tileMovers: null, spawnCandidate: Vector3.Zero(), inspection: () => ({ materialFailure: null }), dispose: () => {}, tileVisibility };
    const camera = new ArcRotateCamera("slice camera", 0, 0, 10, Vector3.Zero(), scene);
    const world = await loadNativeSliceWorld(scene, camera, { playerProfileId: "character-0", origin: Vector3.Zero(), flamePreviewEnabled: false },
      async () => ({ section: section as unknown as NativeSection, release: () => {}, loadCollisionCells: () => Promise.resolve(null) }), new AbortController().signal,
      { requireWorld: false, worldEntry: { serverGameMinutes: null }, validateLifetime: () => {} });
    expect(world.worldFailure).toBeUndefined();
    expect(vi.mocked(createNativeSkyPresentation).mock.calls.at(-1)![4]).toBe(tileVisibility);
    world.release();
  });

  it("loads each chunk model archive pinned by SHA-256 once and instantiates its placements at their source matrices", async () => {
    const modelId = "interlude:Fixture_S.FixtureMesh";
    const archive = await assetFixture("model", { id: modelId });
    const archiveBytes = new Uint8Array(archive.bytes), archiveSha256 = sha256Hex(archiveBytes);
    const placement = (index: number, matrix: number[]) => ({ id: `interlude:${fixtureTileId}.StaticMeshActor${index}`, modelId,
      sourceActor: `${fixtureTileId}.StaticMeshActor${index}`, exportIndex: index, sourceMesh: "Fixture_S.FixtureMesh", matrix,
      materialOverrides: [], collision: {} });
    const matrices = [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 2, 1], [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 1, 3, 1]];
    const store = tileStore({ archives: new Map([[`/l2/${archiveSha256}/asset.l2asset`, archiveBytes]]),
      secondChunkModels: [{ id: modelId, archive: `/l2/${archiveSha256}/asset.l2asset`, archiveSha256,
        placements: [placement(3, matrices[0]!), placement(5, matrices[1]!)] }] });
    const fetcher = serve(store);
    const section = (await load())!;
    expect(fetcher.mock.calls.filter(([url]) => url === `/l2/${archiveSha256}/asset.l2asset`)).toHaveLength(1);
    const inspection = section.inspection();
    expect(inspection).toMatchObject({ modelCount: 1, placementCount: 2, meshGapCount: 1 });
    expect(inspection.placements.map(entry => [entry.id, entry.modelId, entry.worldMatrix])).toEqual([
      [`interlude:${fixtureTileId}.StaticMeshActor3`, modelId, matrices[0]], [`interlude:${fixtureTileId}.StaticMeshActor5`, modelId, matrices[1]]]);
    section.dispose();
    expect(scene.meshes.filter(mesh => mesh.name === "static mesh")).toEqual([]);
  });

  it("refuses a model archive whose bytes differ from its pinned SHA-256", async () => {
    const modelId = "interlude:Fixture_S.FixtureMesh";
    const archive = await assetFixture("model", { id: modelId });
    const archiveBytes = new Uint8Array(archive.bytes), archiveSha256 = sha256Hex(archiveBytes);
    const tampered = archiveBytes.slice(); tampered[tampered.length - 1]! ^= 1;
    serve(tileStore({ archives: new Map([[`/l2/${archiveSha256}/asset.l2asset`, tampered]]),
      secondChunkModels: [{ id: modelId, archive: `/l2/${archiveSha256}/asset.l2asset`, archiveSha256,
        placements: [{ id: `interlude:${fixtureTileId}.StaticMeshActor3`, modelId, sourceActor: `${fixtureTileId}.StaticMeshActor3`, exportIndex: 3,
          sourceMesh: "Fixture_S.FixtureMesh", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], materialOverrides: [], collision: {} }] }] }));
    await expect(load()).rejects.toThrow(/hash\/length mismatch/);
    expect(scene.meshes).toEqual([]);
  });

  it("loads each chunk BSP GLB pinned by SHA-256 and keeps its sections and node ranges", async () => {
    const bsp = chunkBspGlb(1);
    serve(tileStore({ secondChunkBsp: { glb: bsp } }));
    const section = (await load())!;
    const view = section.manifest as NativeTileSectionView;
    const resource = `/l2/maps/${sha256Hex(bsp)}/native-tile-chunk-bsp/bsp.glb`;
    expect(view.bspChunks.map(chunk => [chunk.chunkId, chunk.resource, chunk.sections.length, chunk.nodeRanges.length])).toEqual([
      ["chunk-0-1", resource, 1, 1]]);
    expect(section.inspection()).toMatchObject({ bspMeshes: 1, bspSections: 1, bspResources: [resource] });
    expect(view.bspChunks[0]!.meshes[0]!.metadata.nativeTileBsp).toEqual({ tileId: fixtureTileId, chunkId: "chunk-0-1", resource });
  });

  it("refuses a chunk BSP GLB whose bytes differ from its pin or whose sections differ from its meshes", async () => {
    const bsp = chunkBspGlb(1), tampered = bsp.slice(); tampered[tampered.length - 1]! ^= 1;
    serve(tileStore({ secondChunkBsp: { glb: bsp, served: tampered } }));
    await expect(load()).rejects.toThrow(/hash\/length mismatch/);
    serve(tileStore({ secondChunkBsp: { glb: chunkBspGlb(2) } }));
    await expect(load()).rejects.toThrow(/holds 1 meshes for 2 sections/);
    expect(scene.meshes).toEqual([]);
  });

  it("reports the TerrainInfo chunk plan as its source-derived section window", async () => {
    serve(tileStore());
    expect((await load())!.inspection().sectionWindow).toEqual({ basis: "terrain-info-chunk-plan", status: "source-derived" });
  });

  it("returns null for a tile that is not in the catalog", async () => {
    serve(tileStore());
    expect(await load("20_21")).toBeNull();
    expect(LoadAssetContainerAsync).not.toHaveBeenCalled();
  });

  it("loads no mesh for a chunk whose terrain is null and still lists it with its terrain gap reason", async () => {
    serve(tileStore({ secondChunkTerrain: "hidden" }));
    const section = (await load())!;
    expect(section.terrainMeshes.map(mesh => mesh.metadata.nativeTileChunk.chunkId)).toEqual(["chunk-0-0"]);
    const hiddenChunk = section.inspection().terrainChunks!.find(chunk => chunk.chunkId === "chunk-0-1")!;
    expect(hiddenChunk.terrain).toBeNull();
    expect(hiddenChunk.gaps).toContain("terrain: terrain-quads-all-hidden");
  });

  it("refuses an anchor whose XY no chunk owns and leaves no mesh", async () => {
    serve(tileStore({ anchorLocation: [fixtureAnchorX, fixtureAnchorY + 50_000, 200] }));
    await expect(load()).rejects.toThrow("tile-anchor-outside-every-chunk-footprint");
    expect(scene.meshes).toHaveLength(0);
  });

  it("refuses an anchor with no collision below it with tile-anchor-has-no-floor and leaves no mesh", async () => {
    serve(tileStore({ anchorLocation: [fixtureAnchorX, fixtureAnchorY, -500] }));
    await expect(load()).rejects.toThrow("tile-anchor-has-no-floor: no collision lies below the authored PlayerStart in 00_00/chunk-0-0.");
    expect(scene.meshes).toHaveLength(0);
  });

  it("refuses a tile manifest whose bytes differ from the catalog hash and leaves no mesh", async () => {
    const store = tileStore(); serve(store);
    const tileBytes = store.responses.get(store.tilePath)!;
    store.responses.set(store.tilePath, tileBytes.map((value, index) => index === 2 ? value ^ 1 : value));
    await expect(load()).rejects.toThrow("hash/length mismatch");
    expect(scene.meshes).toHaveLength(0);
  });

  it("disposes the chunk terrains already loaded when the signal aborts during a later chunk load", async () => {
    const store = tileStore(); serve(store);
    const controller = new AbortController(), disposals: ReturnType<typeof vi.spyOn>[] = [];
    const servedLoader = vi.mocked(LoadAssetContainerAsync).getMockImplementation()!;
    vi.mocked(LoadAssetContainerAsync).mockImplementation(async (...parameters) => {
      const container: AssetContainer = await servedLoader(...parameters);
      disposals.push(vi.spyOn(container, "dispose"));
      if (disposals.length === 2) controller.abort();
      return container;
    });
    await expect(loadNativeTileChunks(scene, controller.signal, fixtureTileId)).rejects.toThrow("disposed during loading");
    expect(disposals).toHaveLength(2);
    for (const disposal of disposals) expect(disposal).toHaveBeenCalled();
    expect(scene.meshes).toHaveLength(0);
  });

  it("reports failed #flames fallback bindings in the single-tile section inspection", async () => {
    provideDayNightTimeOfDay(scene);
    const flameStore = await servedFlameTileStore({ tileId: fixtureTileId });
    const listingResource = flameStore.tileManifest.resources.find(resource => resource.kind === "static-mesh-materials")!;
    const failingProgramPath = `/l2/native-materials/${flameStore.slotProgramIds[0]}/program.json`;
    const lightingSha256 = "d".repeat(64);
    const archiveBytes = flameStore.responses.get(flameStore.flameModelArchive.archive)!;
    const store = tileStore({
      archives: new Map([
        ...flameStore.responses,
        [flameStore.flameModelArchive.archive, archiveBytes],
      ]),
      extraResources: [
        { kind: "lighting", manifest: `/l2/maps/${lightingSha256}/native-tile-lighting/asset.json`, manifestSha256: lightingSha256, manifestBytes: 100 },
        { kind: "static-mesh-materials", manifest: listingResource.manifest, manifestSha256: listingResource.manifestSha256, manifestBytes: listingResource.manifestBytes },
      ],
      secondChunkModels: [{
        id: nativeFlameModelId,
        archive: flameStore.flameModelArchive.archive,
        archiveSha256: flameStore.flameModelArchive.archiveSha256,
        placements: [{
          id: `interlude:${fixtureTileId}.StaticMeshActor1495`, modelId: nativeFlameModelId,
          sourceActor: `${fixtureTileId}.StaticMeshActor1495`, exportIndex: 1495, sourceMesh: nativeFlameSourceMesh,
          matrix: yawPlacementMatrix(1, 0, 2, 0.7, 0), materialOverrides: [], collision: {},
        }],
      }],
    });
    const baseFetch = serve(store);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === failingProgramPath) return new Response("error", { status: 500 });
      return baseFetch(url);
    }));
    const defaultLoader = vi.mocked(LoadAssetContainerAsync).getMockImplementation()!;
    vi.mocked(LoadAssetContainerAsync).mockImplementation(async (bytes, targetScene, options) => {
      const container = await defaultLoader(bytes, targetScene, options);
      if (container.meshes.length === 1 && container.meshes[0]!.name === "static mesh") {
        const [slotZero] = createTileFlameMaterialsPair(scene);
        container.meshes[0]!.material = slotZero;
        container.materials.push(slotZero);
      }
      return container;
    });
    const section = (await load())!;
    expect(section.inspection().chunkFailures).toEqual([]);
    section.tileFlames!.releaseToStaticMeshMaterials();
    await vi.waitFor(() => {
      expect(section.inspection().chunkFailures).toEqual([
        { chunkId: "chunk-0-1#flames", reason: expect.stringContaining("answered 500") },
      ]);
    });
  });
});
