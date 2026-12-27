import { vi } from "vitest";
import {
  collisionChunkFixtureArrays, collisionTileFixtureArrays, flatCollisionTerrainArrays, replaceFixtureArray, storedCollisionResource,
} from "./nativeTileCollisionFixture";
import { decodeJsonDocument, fixtureTileId, jsonBytes, readFixtureTileFiles, sha256Hex } from "./nativeTileFixtureStore";
import type { TypedPayloadFixtureArray } from "./typedPayloadFixture";

type Document = Record<string, unknown>;

export type ServedChunkCollision = "absent" | "without-terrain" | "with-terrain" | "flat-terrain-on-sector-rule";

const terrainArrayNames = ["TERR.location", "TERR.terrainScale", "TERR.heightmapSize", "TERR.vertexRectangle", "TERR.heights", "TERR.quadVisibility", "TERR.edgeTurn",
  "TERR.lastColumnEdgeTurn", "TERR.lastRowEdgeTurn"];
const stairArchiveSha256 = "a".repeat(64);
const firstStairExportIndex = 920, firstStairActorNumber = 1908;

const collisionArraysWithoutTerrain = () =>
  terrainArrayNames.reduce((arrays, name) => replaceFixtureArray(arrays, name, []), collisionChunkFixtureArrays());

const chunkCollisionArrays: Readonly<Record<Exclude<ServedChunkCollision, "absent">, () => TypedPayloadFixtureArray[]>> = {
  "without-terrain": collisionArraysWithoutTerrain, "with-terrain": collisionChunkFixtureArrays, "flat-terrain-on-sector-rule": flatCollisionTerrainArrays,
};

function stairModel(row: number): Document {
  const exportIndex = firstStairExportIndex + row, sourceActor = `${fixtureTileId}.StaticMeshActor${firstStairActorNumber + row}`;
  return { id: `interlude:stair${row}`, archive: `/l2/${stairArchiveSha256}/asset.l2asset`, archiveSha256: stairArchiveSha256,
    placements: [{ id: `interlude:${sourceActor}`, modelId: `interlude:stair${row}`, sourceActor, exportIndex, sourceMesh: "Fixture.Stair",
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], materialOverrides: [], collision: {} }] };
}

export function servedStairPlacementIds(chunkCount: number): Map<number, string> {
  return new Map(Array.from({ length: chunkCount }, (_, row) =>
    [firstStairExportIndex + row, `interlude:${fixtureTileId}.StaticMeshActor${firstStairActorNumber + row}`] as const));
}

export function serveStairTileStore(chunkCollisions: readonly ServedChunkCollision[], { pinsTileCollision = true } = {}) {
  const responses = new Map<string, Uint8Array<ArrayBuffer>>();
  const storeCollision = (folder: string, arrays: readonly TypedPayloadFixtureArray[]) => {
    const stored = storedCollisionResource(folder, arrays);
    for (const [path, bytes] of stored.responses) responses.set(path, bytes);
    return stored;
  };
  const fixture = readFixtureTileFiles();
  const chunkRecords = chunkCollisions.map((collision, row) => {
    const chunk = decodeJsonDocument(fixture.chunk.bytes);
    chunk.chunkId = `chunk-0-${row}`;
    chunk.sectorRange = { firstColumn: 0, lastColumn: 0, firstRow: row * 4, lastRow: row * 4 };
    chunk.models = [stairModel(row)];
    if (collision !== "absent") {
      const stored = storeCollision("native-tile-chunk-collision", chunkCollisionArrays[collision]());
      chunk.collision = { resource: stored.resource, sha256: stored.sha256 };
      chunk.gaps = (chunk.gaps as Document[]).filter(gap => gap.step !== "collision");
    }
    const bytes = jsonBytes(chunk), sha256 = sha256Hex(bytes), manifest = `/l2/maps/${sha256}/native-tile-chunk-runtime/manifest.json`;
    responses.set(manifest, bytes);
    return { chunkId: chunk.chunkId, manifest, manifestSha256: sha256, manifestBytes: bytes.byteLength };
  });
  const tileCollision = storeCollision("native-tile-collision", collisionTileFixtureArrays());
  const tile = decodeJsonDocument(fixture.tile.bytes);
  tile.chunks = chunkRecords;
  if (pinsTileCollision) {
    tile.resources = [{ kind: "native-tile-collision", manifest: tileCollision.resource, manifestSha256: tileCollision.sha256, manifestBytes: tileCollision.bytes }];
    tile.gaps = (tile.gaps as Document[]).filter(gap => gap.step !== "collision");
  }
  const tileBytes = jsonBytes(tile), tileSha256 = sha256Hex(tileBytes), tilePath = `/l2/tiles/${tileSha256}/tile.json`;
  responses.set(tilePath, tileBytes);
  responses.set("/l2/catalog.json", jsonBytes({ schemaVersion: 1, models: [],
    tiles: [{ id: fixtureTileId, manifest: tilePath, manifestSha256: tileSha256, manifestBytes: tileBytes.byteLength }] }));
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    const bytes = responses.get(path);
    return bytes === undefined ? new Response("missing", { status: 404 }) : new Response(bytes.slice().buffer);
  }));
}
