import type { APIRequestContext } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readModelSourceObjects } from "../../../src/assets/native/nativeCatalogIndex";
import { readTileCatalogRecord } from "../../../src/assets/native/nativeCatalogRecords";
import type { NativeNpcProfile } from "../../../src/assets/native/loadNativeNpcProfiles";
import { joinNpcProfileToModel } from "../../../src/assets/native/nativeNpcModelJoin";
import { sandboxGreaterMusverenNpcId } from "../../../src/runtime/sandboxTargetNpc";
import { parseNativeTileChunkManifest, type NativeTileChunkPlacement } from "../../../src/scene/world/nativeTileChunkManifest";
import { sandboxStartTileId } from "../../../src/scene/world/selectedNativeTile";
import { terrainMaterialsResourceKind } from "../../../src/scene/world/terrainMaterialsResourceKind";
import type { ServedNpcProfile } from "./servedNpcFamilyKeys";

interface ServedModelRecord { readonly id: string; readonly archive: string; readonly archiveSha256: string }

interface ServedCatalog {
  readonly models: readonly ServedModelRecord[];
  readonly npcProfiles?: readonly { readonly manifest: string }[];
  readonly tiles: readonly unknown[];
}

export interface ServedSandboxTargetProfile extends ServedNpcProfile {
  readonly drawScale: number;
  readonly drawScale3D: readonly [number, number, number];
}

interface ServedNpcProfilePack<Profile> { readonly profiles: readonly Profile[] }

export const servedCatalogPath = "/l2/catalog.json";

export interface ServedTerrainMaterials {
  readonly layers: readonly { readonly index: number; readonly rootsPorted: boolean }[];
  readonly quadLayerBits: { readonly sha256: string };
}

export interface ServedStartTile {
  readonly manifest: string;
  readonly manifestSha256: string;
  readonly chunkIds: readonly string[];
  readonly modelCount: number;
  readonly placements: readonly NativeTileChunkPlacement[];
}

function servedStoreFile(servedPath: string): string {
  return resolve("public", servedPath.slice(1));
}

function readServedJson<Shape>(servedPath: string): Shape {
  return JSON.parse(readFileSync(servedStoreFile(servedPath), "utf8")) as Shape;
}

export function readServedBytes(servedPath: string): Buffer {
  return readFileSync(servedStoreFile(servedPath));
}

export function readServedCatalog(): ServedCatalog {
  return readServedJson<ServedCatalog>(servedCatalogPath);
}

export async function fetchServedJson(request: APIRequestContext, servedPath: string): Promise<unknown> {
  const answer = await request.get(servedPath);
  if (!answer.ok()) throw new Error(`The dev server answered ${answer.status()} for ${servedPath}.`);
  return answer.json();
}

export function readServedStartTile(catalog: ServedCatalog = readServedCatalog()): ServedStartTile {
  const record = catalog.tiles.map(readTileCatalogRecord).find(tile => tile.tile === sandboxStartTileId);
  if (record === undefined) throw new Error(`The served catalog lists no tile ${sandboxStartTileId}.`);
  const tile = readServedJson<{ readonly chunks: readonly { readonly chunkId: string; readonly manifest: string }[] }>(record.manifest);
  if (tile.chunks.length === 0) throw new Error(`The served ${sandboxStartTileId} manifest lists no chunks.`);
  const malformedChunk = tile.chunks.find(chunk => typeof chunk.chunkId !== "string" || chunk.chunkId.length === 0);
  if (malformedChunk !== undefined) throw new Error(`The served ${sandboxStartTileId} manifest lists a chunk without a chunk id: ${JSON.stringify(malformedChunk)}.`);
  const models = tile.chunks.flatMap(chunk => parseNativeTileChunkManifest(readServedJson<unknown>(chunk.manifest)).models);
  return { manifest: record.manifest, manifestSha256: record.manifestSha256, chunkIds: tile.chunks.map(chunk => chunk.chunkId), modelCount: new Set(models.map(model => model.id)).size,
    placements: models.flatMap(model => model.placements) };
}

export function readServedStartTileTerrainMaterials(startTile: ServedStartTile = readServedStartTile()): ServedTerrainMaterials {
  const tile = readServedJson<{ readonly resources: readonly { readonly kind: string; readonly manifest: string }[] }>(startTile.manifest);
  const resource = tile.resources.find(entry => entry.kind === terrainMaterialsResourceKind);
  if (resource === undefined) throw new Error(`The served ${sandboxStartTileId} manifest lists no ${terrainMaterialsResourceKind} resource.`);
  const listing = readServedJson<Partial<ServedTerrainMaterials>>(resource.manifest);
  if (!Array.isArray(listing.layers) || listing.layers.length === 0) throw new Error(`The served ${sandboxStartTileId} ${terrainMaterialsResourceKind} listing names no layers.`);
  if (typeof listing.quadLayerBits?.sha256 !== "string") throw new Error(`The served ${sandboxStartTileId} ${terrainMaterialsResourceKind} listing names no quad layer bits.`);
  return { layers: listing.layers, quadLayerBits: listing.quadLayerBits };
}

function npcProfileOfPacks<Profile extends { readonly npcId: number }>(packs: readonly ServedNpcProfilePack<Profile>[], npcId: number): Profile {
  const profile = packs.flatMap(pack => pack.profiles).find(row => row.npcId === npcId);
  if (profile === undefined) throw new Error(`The served catalog lists no npc:${npcId} profile.`);
  return profile;
}

export function readServedSandboxTargetProfile(catalog: ServedCatalog = readServedCatalog()): NativeNpcProfile {
  return npcProfileOfPacks((catalog.npcProfiles ?? []).map(pack => readServedJson<ServedNpcProfilePack<NativeNpcProfile>>(pack.manifest)),
    sandboxGreaterMusverenNpcId);
}

export async function fetchServedNpcProfile<Profile extends ServedNpcProfile = ServedNpcProfile>(request: APIRequestContext, npcId: number): Promise<Profile> {
  const catalog = await fetchServedJson(request, servedCatalogPath) as Pick<ServedCatalog, "npcProfiles">;
  const packs = await Promise.all((catalog.npcProfiles ?? [])
    .map(pack => fetchServedJson(request, pack.manifest) as Promise<ServedNpcProfilePack<Profile>>));
  return npcProfileOfPacks(packs, npcId);
}

export function fetchServedSandboxTargetProfile(request: APIRequestContext): Promise<ServedSandboxTargetProfile> {
  return fetchServedNpcProfile<ServedSandboxTargetProfile>(request, sandboxGreaterMusverenNpcId);
}

export function readServedSandboxTargetModel(catalog: ServedCatalog = readServedCatalog()): ServedModelRecord {
  const join = joinNpcProfileToModel(readServedSandboxTargetProfile(catalog), readModelSourceObjects(catalog.models));
  if (join.status === "missing") throw new Error(`npc:${sandboxGreaterMusverenNpcId} joins no served model: ${join.reason}`);
  return catalog.models.find(entry => entry.id === join.modelCatalogId)!;
}
