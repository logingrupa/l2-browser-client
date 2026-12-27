import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { WorldPosition } from "../../world/sourceFrame";
import type { CollisionCell, CollisionTile } from "./movement/core/collisionCell";
import type { CollisionWorld } from "./movement/core/collisionWorld";
import type { ChunkOwnershipRectangle } from "./movement/core/collisionCellOwnership";
import {
  planWorldResidency, validateWorldResidencySettings, type WorldResidencyFootprint, type WorldResidencyPlan,
  type WorldResidencySettings,
} from "./worldResidencyRing";

export interface ResidencyChunk {
  readonly tileId: string;
  readonly chunkId: string;
  readonly cellId: string;
  readonly footprint: WorldResidencyFootprint;
  readonly ownership: ChunkOwnershipRectangle | null;
}

export type ResidencyChunkContainer = Pick<AssetContainer, "addAllToScene" | "removeAllFromScene" | "dispose">;

export interface ResidencyChunkCollision {
  readonly collisionCell: CollisionCell;
  readonly collisionTile: CollisionTile;
}

export interface LoadedResidencyChunk {
  readonly container: ResidencyChunkContainer;
  readonly terrainMeshes: readonly AbstractMesh[];
  readonly visualMeshes: readonly Mesh[];
}

export interface ResidentChunk<Loaded extends LoadedResidencyChunk> {
  readonly chunk: ResidencyChunk;
  readonly loaded: Loaded;
}

export interface FailedResidencyChunk {
  readonly cellId: string;
  readonly reason: string;
}

export interface NativeTileChunkResidencyInspection {
  readonly settings: WorldResidencySettings & { readonly status: "presentation"; readonly source: "derived from the converted chunk edge" };
  readonly levelOfDetail: { readonly policy: "null-level-culling"; readonly derivatives: "lod-derivative-unplanned" };
  readonly knownChunkCount: number;
  readonly visibleChunkCount: number;
  readonly requiredChunkCount: number;
  readonly retainedChunkCount: number;
  readonly loadedChunkCount: number;
  readonly loadingChunkCount: number;
  readonly collisionResidentChunkCount: number;
  readonly collisionLoadingChunkCount: number;
  readonly disposedChunkCount: number;
  readonly retainedCellIds: readonly string[];
  readonly loadedCellIds: readonly string[];
  readonly failedChunks: readonly FailedResidencyChunk[];
}

export interface NativeTileChunkResidencyOptions<Loaded extends LoadedResidencyChunk> {
  readonly scene: Scene;
  readonly collisionWorld: CollisionWorld;
  readonly settings: WorldResidencySettings;
  readonly chunks: readonly ResidencyChunk[];
  readonly initialFocus: WorldPosition;
  focusPosition(): WorldPosition | null;
  loadChunkCollision(chunk: ResidencyChunk, signal: AbortSignal): Promise<ResidencyChunkCollision>;
  loadChunk(chunk: ResidencyChunk, signal: AbortSignal): Promise<Loaded>;
}

export interface ResidencyChunkEventListener<Loaded extends LoadedResidencyChunk> {
  chunkLoaded(resident: ResidentChunk<Loaded>): void;
  chunkDisposed(resident: ResidentChunk<Loaded>): void;
}

export interface NativeTileChunkResidency<Loaded extends LoadedResidencyChunk> {
  ready(): Promise<void>;
  subscribeChunkEvents(listener: ResidencyChunkEventListener<Loaded>): () => void;
  setChunks(chunks: readonly ResidencyChunk[]): void;
  residentChunks(): readonly ResidentChunk<Loaded>[];
  inspection(): NativeTileChunkResidencyInspection;
  dispose(): void;
}

type ChunkState<Loaded> =
  | { readonly kind: "loading"; readonly abort: AbortController }
  | { readonly kind: "loaded"; readonly loaded: Loaded; visible: boolean }
  | { readonly kind: "failed"; readonly reason: string };

type ChunkCollisionState =
  | { readonly kind: "loading"; readonly abort: AbortController }
  | { readonly kind: "resident" }
  | { readonly kind: "failed"; readonly reason: string };

const maximumLoadsInFlight = 3;
const residencySettingsSource = "derived from the converted chunk edge";
const compareCellIds = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const emptyPlan: WorldResidencyPlan = { visibleCellIds: [], requiredCellIds: [], retainedCellIds: [], loadOrder: [] };
const sameCellIds = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((cellId, index) => cellId === right[index]);
const samePlanRings = (left: WorldResidencyPlan, right: WorldResidencyPlan) => sameCellIds(left.visibleCellIds, right.visibleCellIds)
  && sameCellIds(left.requiredCellIds, right.requiredCellIds) && sameCellIds(left.retainedCellIds, right.retainedCellIds);

const failureReason = (error: unknown) => error instanceof Error ? error.message : String(error);

export function createNativeTileChunkResidency<Loaded extends LoadedResidencyChunk>(options: NativeTileChunkResidencyOptions<Loaded>): NativeTileChunkResidency<Loaded> {
  const { scene, collisionWorld } = options;
  const settings = validateWorldResidencySettings(options.settings);
  const chunksByCellId = new Map<string, ResidencyChunk>();
  const statesByCellId = new Map<string, ChunkState<Loaded>>();
  const collisionStatesByCellId = new Map<string, ChunkCollisionState>();
  const requiredInWorld = new Set<string>();
  let plan = emptyPlan, disposedChunkCount = 0, disposed = false;
  let initialRingCellIds: readonly string[] | null = null;
  const readyWaiters: (() => void)[] = [];
  const chunkEventListeners = new Set<ResidencyChunkEventListener<Loaded>>();
  const announceChunkLoaded = (resident: ResidentChunk<Loaded>) => { for (const listener of [...chunkEventListeners]) listener.chunkLoaded(resident); };
  const announceChunkDisposed = (resident: ResidentChunk<Loaded>) => { for (const listener of [...chunkEventListeners]) listener.chunkDisposed(resident); };

  const addKnownChunks = (chunks: readonly ResidencyChunk[]) => {
    for (const chunk of chunks) if (!chunksByCellId.has(chunk.cellId)) chunksByCellId.set(chunk.cellId, chunk);
  };
  const focusPoint = () => options.focusPosition() ?? options.initialFocus;

  const releaseCollision = (cellId: string) => {
    const collision = collisionStatesByCellId.get(cellId);
    if (collision?.kind === "loading") collision.abort.abort();
    if (collision?.kind !== "failed") collisionStatesByCellId.delete(cellId);
    if (requiredInWorld.delete(cellId)) collisionWorld.removeCell(cellId);
  };
  const disposeLoaded = (cellId: string, loaded: Loaded) => {
    announceChunkDisposed({ chunk: chunksByCellId.get(cellId)!, loaded });
    loaded.container.dispose();
    statesByCellId.delete(cellId);
    disposedChunkCount += 1;
  };
  const showLoaded = (state: Extract<ChunkState<Loaded>, { kind: "loaded" }>, visible: boolean) => {
    if (state.visible === visible) return;
    if (visible) state.loaded.container.addAllToScene(); else state.loaded.container.removeAllFromScene();
    state.visible = visible;
  };
  const chunkSettled = (cellId: string) => {
    const kind = statesByCellId.get(cellId)?.kind;
    return kind === "loaded" || kind === "failed" || collisionStatesByCellId.get(cellId)?.kind === "failed";
  };
  const resolveReadyWhenInitialRingSettled = () => {
    if (initialRingCellIds === null || readyWaiters.length === 0) return;
    if (!initialRingCellIds.every(chunkSettled)) return;
    for (const resolve of readyWaiters.splice(0)) resolve();
  };

  const collisionAddFailure = (chunk: ResidencyChunk, collision: ResidencyChunkCollision): string | null => {
    try {
      collisionWorld.addCell(chunk.cellId, collision.collisionCell);
      if (collisionWorld.collisionTile(chunk.tileId) === null) collisionWorld.setCollisionTile(collision.collisionTile);
      return null;
    } catch (error) {
      return failureReason(error);
    }
  };

  const settleCollisionLoad = (chunk: ResidencyChunk, abort: AbortController, outcome: { collision: ResidencyChunkCollision } | { error: unknown }) => {
    const state = collisionStatesByCellId.get(chunk.cellId);
    if (disposed || state?.kind !== "loading" || state.abort !== abort) return;
    const reason = "error" in outcome ? failureReason(outcome.error) : collisionAddFailure(chunk, outcome.collision);
    collisionStatesByCellId.set(chunk.cellId, reason === null ? { kind: "resident" } : { kind: "failed", reason });
    replan();
  };

  const startCollisionLoad = (chunk: ResidencyChunk) => {
    const abort = new AbortController();
    collisionStatesByCellId.set(chunk.cellId, { kind: "loading", abort });
    options.loadChunkCollision(chunk, abort.signal)
      .then(collision => settleCollisionLoad(chunk, abort, { collision }), (error: unknown) => settleCollisionLoad(chunk, abort, { error }));
  };

  const settleLoad = (chunk: ResidencyChunk, abort: AbortController, outcome: { loaded: Loaded } | { error: unknown }) => {
    const state = statesByCellId.get(chunk.cellId);
    const current = !disposed && state?.kind === "loading" && state.abort === abort;
    if (!current) {
      if ("loaded" in outcome) outcome.loaded.container.dispose();
      return;
    }
    if ("error" in outcome) {
      statesByCellId.set(chunk.cellId, { kind: "failed", reason: failureReason(outcome.error) });
    } else {
      const { loaded } = outcome;
      for (const mesh of loaded.visualMeshes) mesh.addLODLevel(settings.lodCullDistanceMetres, null);
      statesByCellId.set(chunk.cellId, { kind: "loaded", loaded, visible: false });
      announceChunkLoaded({ chunk, loaded });
    }
    replan();
  };

  const startLoad = (chunk: ResidencyChunk) => {
    const abort = new AbortController();
    statesByCellId.set(chunk.cellId, { kind: "loading", abort });
    options.loadChunk(chunk, abort.signal).then(loaded => settleLoad(chunk, abort, { loaded }), (error: unknown) => settleLoad(chunk, abort, { error }));
  };

  const planForFocus = (focus: WorldPosition) => planWorldResidency([...chunksByCellId.values()], focus, settings);
  function replan(): void {
    if (disposed) return;
    applyPlan(planForFocus(focusPoint()));
  }

  function applyPlan(nextPlan: WorldResidencyPlan): void {
    plan = nextPlan;
    initialRingCellIds ??= plan.requiredCellIds;
    const required = new Set(plan.requiredCellIds), retained = new Set(plan.retainedCellIds), visible = new Set(plan.visibleCellIds);
    for (const cellId of plan.requiredCellIds) {
      if (requiredInWorld.has(cellId)) continue;
      collisionWorld.requireCell(cellId, chunksByCellId.get(cellId)!.ownership);
      requiredInWorld.add(cellId);
    }
    for (const cellId of plan.loadOrder) if (!collisionStatesByCellId.has(cellId)) startCollisionLoad(chunksByCellId.get(cellId)!);
    for (const [cellId, collision] of [...collisionStatesByCellId]) {
      if (collision.kind === "loading" ? !required.has(cellId) : !retained.has(cellId)) releaseCollision(cellId);
    }
    for (const [cellId, state] of [...statesByCellId]) {
      if (state.kind === "loading" && !required.has(cellId)) {
        state.abort.abort();
        statesByCellId.delete(cellId);
      } else if (state.kind === "loaded" && !retained.has(cellId)) {
        disposeLoaded(cellId, state.loaded);
      } else if (state.kind === "loaded") {
        showLoaded(state, visible.has(cellId));
      }
    }
    let loadsInFlight = [...statesByCellId.values()].filter(state => state.kind === "loading").length;
    for (const cellId of plan.loadOrder) {
      if (loadsInFlight >= maximumLoadsInFlight) break;
      if (statesByCellId.has(cellId) || collisionStatesByCellId.get(cellId)?.kind !== "resident") continue;
      startLoad(chunksByCellId.get(cellId)!);
      loadsInFlight += 1;
    }
    resolveReadyWhenInitialRingSettled();
  }

  const disposeVisualState = (cellId: string) => {
    const state = statesByCellId.get(cellId);
    if (state?.kind === "loading") state.abort.abort();
    if (state?.kind === "loaded") disposeLoaded(cellId, state.loaded);
    statesByCellId.delete(cellId);
  };
  const forgetChunk = (cellId: string) => {
    releaseCollision(cellId);
    collisionStatesByCellId.delete(cellId);
    disposeVisualState(cellId);
    chunksByCellId.delete(cellId);
  };

  const observer = scene.onBeforeRenderObservable.add(() => {
    const nextPlan = planForFocus(focusPoint());
    if (!samePlanRings(nextPlan, plan)) applyPlan(nextPlan);
  });

  addKnownChunks(options.chunks);
  replan();

  return {
    ready() {
      return new Promise<void>(resolve => { readyWaiters.push(resolve); resolveReadyWhenInitialRingSettled(); });
    },
    subscribeChunkEvents(listener) {
      chunkEventListeners.add(listener);
      return () => { chunkEventListeners.delete(listener); };
    },
    setChunks(chunks) {
      const nextCellIds = new Set(chunks.map(chunk => chunk.cellId));
      for (const cellId of [...chunksByCellId.keys()]) if (!nextCellIds.has(cellId)) forgetChunk(cellId);
      addKnownChunks(chunks);
      replan();
    },
    residentChunks() {
      return [...statesByCellId].filter((entry): entry is [string, Extract<ChunkState<Loaded>, { kind: "loaded" }>] => entry[1].kind === "loaded")
        .sort(([left], [right]) => compareCellIds(left, right)).map(([cellId, state]) => ({ chunk: chunksByCellId.get(cellId)!, loaded: state.loaded }));
    },
    inspection() {
      const states = [...statesByCellId], collisionStates = [...collisionStatesByCellId];
      const loadedCellIds = states.filter(([, state]) => state.kind === "loaded").map(([cellId]) => cellId).sort(compareCellIds);
      return {
        settings: { ...settings, status: "presentation", source: residencySettingsSource },
        levelOfDetail: { policy: "null-level-culling", derivatives: "lod-derivative-unplanned" },
        knownChunkCount: chunksByCellId.size,
        visibleChunkCount: states.filter(([, state]) => state.kind === "loaded" && state.visible).length,
        requiredChunkCount: plan.requiredCellIds.length, retainedChunkCount: plan.retainedCellIds.length,
        loadedChunkCount: loadedCellIds.length, loadingChunkCount: states.filter(([, state]) => state.kind === "loading").length,
        collisionResidentChunkCount: collisionStates.filter(([, collision]) => collision.kind === "resident").length,
        collisionLoadingChunkCount: collisionStates.filter(([, collision]) => collision.kind === "loading").length,
        disposedChunkCount, retainedCellIds: plan.retainedCellIds, loadedCellIds,
        failedChunks: [...collisionStates, ...states].flatMap(([cellId, state]) => state.kind === "failed" ? [{ cellId, reason: state.reason }] : [])
          .sort((left, right) => compareCellIds(left.cellId, right.cellId)),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.onBeforeRenderObservable.remove(observer);
      for (const cellId of new Set([...collisionStatesByCellId.keys(), ...requiredInWorld])) releaseCollision(cellId);
      collisionStatesByCellId.clear();
      for (const cellId of [...statesByCellId.keys()]) disposeVisualState(cellId);
      chunkEventListeners.clear();
      for (const resolve of readyWaiters.splice(0)) resolve();
    },
  };
}
