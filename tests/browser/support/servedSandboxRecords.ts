import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readTileCatalogRecord } from "../../../src/assets/native/nativeCatalogRecords";
import { sandboxGreaterMusverenNpcId } from "../../../src/runtime/sandboxTargetNpc";
import { parseNativeTileChunkManifest, type NativeTileChunkPlacement } from "../../../src/scene/world/nativeTileChunkManifest";
import { sandboxStartTileId } from "../../../src/scene/world/selectedNativeTile";

interface ServedModelRecord { readonly id: string; readonly archive: string; readonly model: string; readonly modelSha256: string }

interface ServedCatalog {
  readonly models: readonly ServedModelRecord[];
  readonly npcProfiles?: readonly { readonly manifest: string }[];
  readonly tiles: readonly unknown[];
}

interface ServedStartTile {
  readonly manifest: string;
  readonly manifestSha256: string;
  readonly modelCount: number;
  readonly placements: readonly NativeTileChunkPlacement[];
  readonly terrainPath: string;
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
  return readServedJson<ServedCatalog>("/l2/catalog.json");
}

export function readServedStartTile(catalog: ServedCatalog = readServedCatalog()): ServedStartTile {
  const record = catalog.tiles.map(readTileCatalogRecord).find(tile => tile.tile === sandboxStartTileId);
  if (record === undefined) throw new Error(`The served catalog lists no tile ${sandboxStartTileId}.`);
  const tile = readServedJson<{ readonly chunks: readonly { readonly manifest: string }[] }>(record.manifest);
  const chunks = tile.chunks.map(chunk => parseNativeTileChunkManifest(readServedJson<unknown>(chunk.manifest)));
  const models = chunks.flatMap(chunk => chunk.models);
  const terrainPath = chunks.find(chunk => chunk.terrain !== null)?.terrain?.resource;
  if (terrainPath === undefined) throw new Error(`The served tile ${sandboxStartTileId} has no chunk terrain.`);
  return { manifest: record.manifest, manifestSha256: record.manifestSha256, modelCount: new Set(models.map(model => model.id)).size,
    placements: models.flatMap(model => model.placements), terrainPath };
}

export function readServedSandboxTargetModel(catalog: ServedCatalog = readServedCatalog()): ServedModelRecord {
  for (const pack of catalog.npcProfiles ?? []) {
    const profiles = readServedJson<{ readonly profiles: readonly { readonly npcId: number; readonly modelCatalogId?: string }[] }>(pack.manifest).profiles;
    const profile = profiles.find(row => row.npcId === sandboxGreaterMusverenNpcId);
    if (profile === undefined) continue;
    const model = catalog.models.find(entry => entry.id === profile.modelCatalogId);
    if (model === undefined) throw new Error(`npc:${sandboxGreaterMusverenNpcId} names model ${profile.modelCatalogId}, which the served catalog does not list.`);
    return model;
  }
  throw new Error(`The served catalog lists no npc:${sandboxGreaterMusverenNpcId} profile for the sandbox target.`);
}
