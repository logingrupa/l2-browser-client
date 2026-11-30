import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { emptyChunkArrays } from "../fixtures/movement/movementCollisionFixtures";
import { replaceFixtureArray, writeCollisionFixture } from "./nativeTileCollisionFixture";
import type { TypedPayloadFixtureArray } from "./typedPayloadFixture";

export const fixtureLaneStoreRoot = join(process.cwd(), "tests", "fixtures", "lane-store", "l2");
export const fixtureTileId = "00_00";
const flatCollisionTerrainHeight = 32767;
const tileZeroZeroSourceX = -655360;
const tileZeroZeroSourceY = -589824;
export const fixtureAnchorX = tileZeroZeroSourceX + 128;
export const fixtureAnchorY = tileZeroZeroSourceY + 128;

export interface NativeTileFixtureFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function contentAddressedFixtureFile(parent: string, leaf: string): NativeTileFixtureFile {
  const folders = readdirSync(join(fixtureLaneStoreRoot, parent)).filter(folder => existsSync(join(fixtureLaneStoreRoot, parent, folder, leaf)));
  if (folders.length !== 1) throw new Error(`The fixture lane store must hold exactly one ${parent}/<sha256>/${leaf}.`);
  const sha256 = folders[0]!, bytes = new Uint8Array(readFileSync(join(fixtureLaneStoreRoot, parent, sha256, leaf)));
  if (sha256Hex(bytes) !== sha256) throw new Error(`Fixture ${parent}/${sha256}/${leaf} is not content addressed.`);
  return { path: `/l2/${parent}/${sha256}/${leaf}`, sha256, bytes };
}

export function readFixtureTileFiles() {
  return {
    tile: contentAddressedFixtureFile("tiles", "tile.json"),
    chunk: contentAddressedFixtureFile("maps", "native-tile-chunk-runtime/manifest.json"),
    terrain: contentAddressedFixtureFile("maps", "native-tile-chunk-terrain/terrain.glb"),
  };
}

export function decodeJsonDocument(bytes: Uint8Array): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

export function jsonBytes(document: unknown): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify(document));
}

export function flatCollisionTerrainArrays(): TypedPayloadFixtureArray[] {
  const terrainArrays: readonly [string, readonly number[]][] = [
    ["TERR.location", [fixtureAnchorX, fixtureAnchorY, 0]], ["TERR.terrainScale", [128, 128, 256]], ["TERR.heightmapSize", [4, 4]], ["TERR.vertexRectangle", [0, 0, 4, 4]],
    ["TERR.heights", Array.from({ length: 16 }, () => flatCollisionTerrainHeight)], ["TERR.quadVisibility", Array.from({ length: 9 }, () => 1)],
    ["TERR.edgeTurn", Array.from({ length: 9 }, () => 0)],
  ];
  return terrainArrays.reduce((arrays, [name, values]) => replaceFixtureArray(arrays, name, values), emptyChunkArrays());
}

export function storedCollisionResource(folder: string, arrays: readonly TypedPayloadFixtureArray[]) {
  const fixture = writeCollisionFixture(arrays);
  const payloadBytes = new Uint8Array(fixture.payloadBytes);
  const assetBytes = jsonBytes({ ...fixture.assetRecord, payload: { file: "payload.bin", sha256: sha256Hex(payloadBytes), bytes: payloadBytes.byteLength } });
  const assetSha256 = sha256Hex(assetBytes), directory = `/l2/maps/${assetSha256}/${folder}`;
  return {
    resource: `${directory}/asset.json`, sha256: assetSha256, bytes: assetBytes.byteLength,
    responses: [[`${directory}/asset.json`, assetBytes], [`${directory}/payload.bin`, payloadBytes]] as [string, Uint8Array<ArrayBuffer>][],
  };
}
