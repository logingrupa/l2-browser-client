import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { nativeFlameModelId, nativeFlameSourceMesh } from "../../src/scene/world/nativeFlameGraphContract";
import { loadNativeTileChunks } from "../../src/scene/world/loadNativeTileChunks";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";
import { decodeJsonDocument, fixtureTileId, jsonBytes, readFixtureTileFiles, sha256Hex } from "../support/nativeTileFixtureStore";
import { collisionTileArrays, emptyChunkArrays, wallTreeArrays } from "../fixtures/movement/movementCollisionFixtures";
import { replaceFixtureArray, writeCollisionFixture } from "../support/nativeTileCollisionFixture";
import { createTileFlameMaterialsPair, servedFlameTileStore, yawPlacementMatrix } from "../support/nativeTileFlameFixture";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";
import { provideDayNightTimeOfDay } from "../support/worldTimeOfDayFixture";

vi.mock("@babylonjs/core/Loading/sceneLoader", () => ({ LoadAssetContainerAsync: vi.fn() }));
vi.mock("../../src/scene/world/lighting/loadTileLighting", async () => {
  const { tileLightingModel } = await import("../support/tileLightingFixture");
  return { loadTileLighting: async () => tileLightingModel() };
});

type Document = Record<string, unknown>;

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
  return {
    resource: `${directory}/asset.json`, sha256: assetSha256, bytes: assetBytes.byteLength,
    responses: [[`${directory}/asset.json`, assetBytes], [`${directory}/payload.bin`, payloadBytes]] as [string, Uint8Array<ArrayBuffer>][],
  };
}

describe("single-tile deferred flame fallback inspection", () => {
  let engine: NullEngine, scene: Scene;
  let loadedSection: NativeSection | null = null;

  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    loadedSection = null;
    vi.mocked(LoadAssetContainerAsync).mockReset();
  });

  afterEach(() => {
    loadedSection?.dispose();
    scene.dispose();
    engine.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports failed #flames fallback bindings in the single-tile section inspection", async () => {
    provideDayNightTimeOfDay(scene);
    const fixture = readFixtureTileFiles();
    const flameStore = await servedFlameTileStore({ tileId: fixtureTileId });
    const listingResource = flameStore.tileManifest.resources.find(resource => resource.kind === "static-mesh-materials")!;
    const failingProgramPath = `/l2/native-materials/${flameStore.slotProgramIds[0]}/program.json`;
    const lightingSha256 = "d".repeat(64);
    const chunkCollision = storedCollisionResource("native-tile-chunk-collision", flatCollisionTerrainArrays());
    const tileCollision = storedCollisionResource("native-tile-collision", collisionTileArrays(wallTreeArrays()));

    const chunk = decodeJsonDocument(fixture.chunk.bytes);
    chunk.collision = { resource: chunkCollision.resource, sha256: chunkCollision.sha256 };
    chunk.models = [{
      id: nativeFlameModelId,
      archive: flameStore.flameModelArchive.archive,
      archiveSha256: flameStore.flameModelArchive.archiveSha256,
      placements: [{
        id: `interlude:${fixtureTileId}.StaticMeshActor1495`, modelId: nativeFlameModelId,
        sourceActor: `${fixtureTileId}.StaticMeshActor1495`, exportIndex: 1495, sourceMesh: nativeFlameSourceMesh,
        matrix: yawPlacementMatrix(1, 0, 2, 0.7, 0), materialOverrides: [], collision: {},
      }],
    }];
    chunk.gaps = (chunk.gaps as Document[]).filter(row => row.step !== "meshes");
    const chunkBytes = jsonBytes(chunk), chunkSha256 = sha256Hex(chunkBytes);
    const chunkPath = `/l2/maps/${chunkSha256}/native-tile-chunk-runtime/manifest.json`;

    const tile = decodeJsonDocument(fixture.tile.bytes);
    tile.anchor = { ...(tile.anchor as Document), location: [fixtureAnchorX, fixtureAnchorY, 200] };
    tile.resources = [
      { kind: "native-tile-collision", manifest: tileCollision.resource, manifestSha256: tileCollision.sha256, manifestBytes: tileCollision.bytes },
      { kind: "lighting", manifest: `/l2/maps/${lightingSha256}/native-tile-lighting/asset.json`, manifestSha256: lightingSha256, manifestBytes: 100 },
      { kind: "static-mesh-materials", manifest: listingResource.manifest, manifestSha256: listingResource.manifestSha256, manifestBytes: listingResource.manifestBytes },
    ];
    tile.chunks = [{ chunkId: "chunk-0-0", manifestSha256: chunkSha256, manifestBytes: chunkBytes.byteLength, manifest: chunkPath }];
    const tileBytes = jsonBytes(tile), tileSha256 = sha256Hex(tileBytes);
    const tilePath = `/l2/tiles/${tileSha256}/tile.json`;
    const catalog = { schemaVersion: 1, models: [], tiles: [{ id: fixtureTileId, manifest: tilePath, manifestSha256: tileSha256, manifestBytes: tileBytes.byteLength }] };
    const responses = new Map<string, Uint8Array<ArrayBuffer>>([
      ["/l2/catalog.json", jsonBytes(catalog)], [tilePath, tileBytes], [chunkPath, chunkBytes], [fixture.terrain.path, fixture.terrain.bytes],
      ...chunkCollision.responses, ...tileCollision.responses, ...flameStore.responses,
    ]);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === failingProgramPath) return new Response("error", { status: 500 });
      const value = responses.get(url);
      return new Response(value?.slice().buffer ?? "missing", { status: value ? 200 : 404 });
    }));
    vi.mocked(LoadAssetContainerAsync).mockImplementation(async bytes => {
      const container = new AssetContainer(scene);
      if (sha256Hex(bytes as Uint8Array) === fixture.terrain.sha256) {
        const terrainMesh = MeshBuilder.CreateBox("terrain", { width: 2.56, height: 0.1, depth: 2.56 }, scene);
        terrainMesh.position.set(1.28, 0, 1.28);
        terrainMesh.metadata = { gltf: { extras: { nativeObject: "Fixture.TerrainInfo0" } } };
        terrainMesh.material = new StandardMaterial("terrain material", scene);
        container.meshes.push(terrainMesh);
        container.materials.push(terrainMesh.material);
      } else {
        const flameMesh = MeshBuilder.CreateBox("flame mesh", { size: 1 }, scene);
        const [slotZero] = createTileFlameMaterialsPair(scene);
        flameMesh.material = slotZero;
        container.meshes.push(flameMesh);
        container.materials.push(slotZero);
      }
      container.removeAllFromScene();
      return container;
    });

    loadedSection = await loadNativeTileChunks(scene, new AbortController().signal, fixtureTileId);
    expect(loadedSection).not.toBeNull();
    expect(loadedSection!.inspection().chunkFailures).toEqual([]);
    loadedSection!.tileFlames!.releaseToStaticMeshMaterials();
    await vi.waitFor(() => {
      expect(loadedSection!.inspection().chunkFailures).toEqual([
        { chunkId: "chunk-0-0#flames", reason: expect.stringContaining("answered 500") },
      ]);
    });
  });
});
