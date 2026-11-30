import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { NativeFlameMaterialBinding, NativeFlameMaterials } from "./nativeFlameMaterials";
import {
  resolveTileFlameSlotProgramIds, type NativeTileFlameChunk, type NativeTileFlameSource,
} from "./nativeTileFlamePlan";

export interface TileFlameStreamingHost<TRecord extends {
  readonly bindings: readonly NativeFlameMaterialBinding[];
  status: "pending" | "active" | "skipped" | "released";
  reason: string | null;
  billboard: { dispose(): void } | null;
}> {
  readonly tileFlames: NativeTileFlameSource;
  readonly initialTileId: string;
  readonly activeArchiveSha256: string;
  readonly slotProgramIds: readonly [string, string] | null;
  readonly materials: NativeFlameMaterials;
  readonly records: TRecord[];
  readonly lifetimeSignal: AbortSignal;
  isDisposed(): boolean;
  alive(): void;
  wait<T>(operation: () => Promise<T>): Promise<T>;
  fail(error: unknown): void;
  buildChunkRecords(chunk: NativeTileFlameChunk): TRecord[];
  activateChunkEntries(entries: readonly TRecord[]): void;
  detachEntryObservers(entry: TRecord): void;
}

export interface TileFlameStreamingController {
  readonly tileGaps: () => { tileId: string; reason: string }[];
  readonly pendingTileCheckCount: () => number;
  start(): Promise<void>;
  dispose(): void;
}

export function createTileFlameStreamingController<TRecord extends {
  readonly bindings: readonly NativeFlameMaterialBinding[];
  status: "pending" | "active" | "skipped" | "released";
  reason: string | null;
  billboard: { dispose(): void } | null;
}>(host: TileFlameStreamingHost<TRecord>): TileFlameStreamingController {
  const { tileFlames, initialTileId, activeArchiveSha256, slotProgramIds, materials, records, lifetimeSignal } = host;
  const chunkEntries = new Map<string, TRecord[]>();
  const chunkTokens = new Map<string, object>();
  const pendingTileChecks = new Map<string, object>();
  const rejectedTileGaps = new Map<string, string>();
  const tileCompatibility = new Map<string, Promise<boolean>>([[initialTileId, Promise.resolve(true)]]);
  let stopChunkSubscription: (() => void) | null = null;

  const rejectTile = (tileId: string, reason: string): false => {
    if (!host.isDisposed()) {
      rejectedTileGaps.set(tileId, reason);
      tileFlames.releaseToStaticMeshMaterials(tileId);
    }
    return false;
  };

  const verifyTileCompatible = (tileId: string): Promise<boolean> => {
    let pendingCheck = tileCompatibility.get(tileId);
    if (pendingCheck === undefined) {
      pendingCheck = (async () => {
        const tileSourceResult = tileFlames.tileSource(tileId);
        if (tileSourceResult.kind === "absent") return rejectTile(tileId, "tile-lists-no-flame-source");
        if (tileSourceResult.kind === "gap") return rejectTile(tileId, tileSourceResult.reason);
        if (tileSourceResult.flameModelArchive.archiveSha256 !== activeArchiveSha256) {
          return rejectTile(tileId, "tile-flame-archive-differs");
        }
        if (slotProgramIds === null) return true;
        const resolved = await resolveTileFlameSlotProgramIds(tileSourceResult.tileManifest, lifetimeSignal);
        if (resolved.kind === "gap") return rejectTile(tileId, resolved.reason);
        if (resolved.slotProgramIds[0] !== slotProgramIds[0] || resolved.slotProgramIds[1] !== slotProgramIds[1]) {
          return rejectTile(tileId, "tile-flame-slot-programs-differ");
        }
        return true;
      })().catch(error => {
        tileCompatibility.delete(tileId);
        throw error;
      });
      tileCompatibility.set(tileId, pendingCheck);
    }
    return pendingCheck;
  };

  const removeTileChunk = (cellId: string) => {
    pendingTileChecks.delete(cellId);
    chunkTokens.delete(cellId);
    const entries = chunkEntries.get(cellId);
    if (!entries) return;
    chunkEntries.delete(cellId);
    const entrySet = new Set(entries);
    for (const entry of [...entries].reverse()) {
      host.detachEntryObservers(entry);
      entry.billboard?.dispose();
    }
    materials.removeBindings(entries.flatMap(entry => entry.bindings.map(binding => binding.mesh)));
    for (let index = records.length - 1; index >= 0; index -= 1) {
      if (entrySet.has(records[index]!)) records.splice(index, 1);
    }
  };

  const bindVerifiedChunk = (chunk: NativeTileFlameChunk): Promise<void> | null => {
    if (host.isDisposed() || chunk.instances.length === 0 || chunkEntries.has(chunk.cellId)) return null;
    const entries = host.buildChunkRecords(chunk);
    records.push(...entries);
    chunkEntries.set(chunk.cellId, entries);
    const accepted = entries.filter(entry => entry.status === "pending");
    if (accepted.length === 0) return null;
    const chunkToken = {};
    chunkTokens.set(chunk.cellId, chunkToken);
    const pending = materials.addBindings(accepted.flatMap(entry => entry.bindings));
    const commitChunk = () => {
      if (host.isDisposed() || chunkTokens.get(chunk.cellId) !== chunkToken) return;
      chunkTokens.delete(chunk.cellId);
      host.activateChunkEntries(accepted);
    };
    if (pending === null) { commitChunk(); return null; }
    return pending.then(() => { commitChunk(); });
  };

  const addTileChunk = (chunk: NativeTileFlameChunk): Promise<void> | null => {
    if (host.isDisposed() || chunk.instances.length === 0 || chunkEntries.has(chunk.cellId)
      || pendingTileChecks.has(chunk.cellId) || rejectedTileGaps.has(chunk.tileId)) return null;
    if (chunk.tileId === initialTileId) return bindVerifiedChunk(chunk);
    const checkToken = {};
    pendingTileChecks.set(chunk.cellId, checkToken);
    return verifyTileCompatible(chunk.tileId).then(compatible => {
      if (host.isDisposed() || pendingTileChecks.get(chunk.cellId) !== checkToken) return;
      pendingTileChecks.delete(chunk.cellId);
      if (!compatible) return;
      return bindVerifiedChunk(chunk) ?? undefined;
    }, error => {
      if (pendingTileChecks.get(chunk.cellId) === checkToken) pendingTileChecks.delete(chunk.cellId);
      throw error;
    });
  };

  return {
    tileGaps: () => [...rejectedTileGaps.entries()].map(([tileId, reason]) => ({ tileId, reason })),
    pendingTileCheckCount: () => pendingTileChecks.size,
    async start() {
      stopChunkSubscription = tileFlames.subscribeChunkEvents({
        chunkLoaded: chunk => {
          try {
            const pending = addTileChunk(chunk);
            if (pending !== null) void pending.catch(error => { if (!host.isDisposed()) host.fail(error); });
          } catch (error) {
            host.fail(error);
          }
        },
        chunkDisposed: removeTileChunk,
      });
      while (!host.isDisposed()) {
        const nextChunk = tileFlames.residentChunks().find(chunk =>
          chunk.instances.length > 0 && !chunkEntries.has(chunk.cellId)
          && !pendingTileChecks.has(chunk.cellId) && !rejectedTileGaps.has(chunk.tileId));
        if (nextChunk === undefined) break;
        const pending = addTileChunk(nextChunk);
        if (pending !== null) await host.wait(() => pending);
        host.alive();
      }
      host.alive();
    },
    dispose() {
      stopChunkSubscription?.();
      stopChunkSubscription = null;
      chunkTokens.clear();
      pendingTileChecks.clear();
      chunkEntries.clear();
    },
  };
}

export function isLiveFlameTransformRoot(root: TransformNode): boolean {
  return root instanceof TransformNode && root.getClassName() === "TransformNode" && !root.isDisposed();
}
