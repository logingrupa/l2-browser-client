import { readTypedPayload } from "../../../shared/typedPayload";
import { fetchNativeTypedPayloadFiles } from "../fetchNativeTypedPayload";
import type { NativeTileChunkManifest } from "../nativeTileChunkManifest";
import type { NativeTileManifest, NativeTileResource } from "../nativeTileManifest";
import type { CollisionCell, CollisionPlacement, CollisionTile } from "./core/collisionCell";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "./core/decodeNativeTileCollision";

const collisionResourceLabel = "Collision resource";
const collisionTreeResourceKind = "collision-tree";

export function nativeTileCollisionCellId(tileId: string, chunkId: string): string {
  return `${tileId}/${chunkId}`;
}

export function pinnedCollisionTreeSha256s(manifest: NativeTileManifest): ReadonlySet<string> {
  return new Set(manifest.resources.filter(resource => resource.kind === collisionTreeResourceKind).map(resource => resource.manifestSha256));
}

function requirePinnedCollisionTrees(placements: readonly CollisionPlacement[], pinnedCollisionTrees: ReadonlySet<string>, owner: string): void {
  for (const placement of placements) {
    const assetSha256 = placement.collisionTree?.assetSha256 ?? null;
    if (assetSha256 !== null && !pinnedCollisionTrees.has(assetSha256)) {
      throw new Error(`${owner} references collision tree ${assetSha256}, which the tile manifest does not pin.`);
    }
  }
}

async function fetchCollisionPayload(resource: string, sha256: string, signal: AbortSignal, bytes?: number) {
  const { assetJson, payloadBytes } = await fetchNativeTypedPayloadFiles(resource, sha256, signal, collisionResourceLabel, bytes);
  return readTypedPayload(assetJson, payloadBytes);
}

export async function loadCollisionTile(tileId: string, tileCollision: NativeTileResource, pinnedCollisionTrees: ReadonlySet<string>,
  signal: AbortSignal): Promise<CollisionTile> {
  if (tileCollision.kind !== "native-tile-collision") throw new Error(`Native tile resource ${tileCollision.manifest} is not a native-tile-collision resource.`);
  const payload = await fetchCollisionPayload(tileCollision.manifest, tileCollision.manifestSha256, signal, tileCollision.manifestBytes);
  const tile = decodeNativeTileCollision(payload, tileId);
  requirePinnedCollisionTrees(tile.crossTileStatics.placements, pinnedCollisionTrees, `Native tile ${tileId} collision`);
  return tile;
}

export async function loadChunkCollisionCell(chunk: NativeTileChunkManifest, pinnedCollisionTrees: ReadonlySet<string>,
  signal: AbortSignal): Promise<CollisionCell> {
  if (chunk.collision === null) throw new Error(`Native tile chunk ${chunk.tileId}/${chunk.chunkId} has no collision resource; its gap row names why.`);
  const payload = await fetchCollisionPayload(chunk.collision.resource, chunk.collision.sha256, signal);
  const cell = decodeNativeTileCollisionCell(payload, { cellId: nativeTileCollisionCellId(chunk.tileId, chunk.chunkId), tileId: chunk.tileId });
  requirePinnedCollisionTrees(cell.placements, pinnedCollisionTrees, `Native tile ${chunk.tileId} chunk ${chunk.chunkId} collision`);
  return cell;
}
