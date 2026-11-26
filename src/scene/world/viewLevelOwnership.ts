import type { SourcePosition } from "../../world/sourceFrame";
import { currentSeamlessTileId, seamlessTableTileId } from "./seamlessTileLevel";

export interface DryFogOverrideLatch {
  latched: boolean;
}

export interface ViewFrameLevels {
  readonly controllerLevelTileId: string | null;
  readonly pawnRenderLevelFlagUnresolved: boolean;
  readonly volumeLevelSetUnresolved: boolean;
  selectDryFogLevelTileId(): string | null;
}

export interface ViewLevelInspection {
  readonly controllerLevelTileId: string | null;
  readonly pawnLevelTileId: string | null;
  readonly dryFogOverrideTrigger: typeof dryFogOverrideTrigger;
  readonly dryFogOverrideLatched: boolean;
}

export interface ViewLevelOwnership extends ViewFrameLevels {
  readonly pawnLevelTileId: string | null;
  seed(spawnTileId: string | null): void;
  advance(camera: SourcePosition | null, pawn: SourcePosition | null, loadedTileIds: ReadonlySet<string>, readyTileIds: ReadonlySet<string>): void;
  inspection(): ViewLevelInspection;
}

const dryFogOverrideTrigger = "unported";
const controllerDryFogOverrideFlag = false;
const noRegisteredTileIds: ReadonlySet<string> = new Set();

export function selectDryFogLevelTileId(latch: DryFogOverrideLatch, controllerOverrideFlag: boolean, camera: SourcePosition | null,
  loadedTileIds: ReadonlySet<string>, pawnLevelTileId: string | null, controllerLevelTileId: string | null): string | null {
  if (!latch.latched && !controllerOverrideFlag) return pawnLevelTileId ?? controllerLevelTileId;
  latch.latched = true;
  return (camera === null ? null : seamlessTableTileId(camera, loadedTileIds)) ?? controllerLevelTileId;
}

export function createViewLevelOwnership(): ViewLevelOwnership {
  const latch: DryFogOverrideLatch = { latched: false };
  let controllerLevelTileId: string | null = null, pawnLevelTileId: string | null = null;
  let pawnRenderLevelFlagUnresolved = false, volumeLevelSetUnresolved = false;
  let frameCamera: SourcePosition | null = null, framePawnPresent = false, frameLoadedTileIds = noRegisteredTileIds;
  return {
    get controllerLevelTileId() { return controllerLevelTileId; },
    get pawnLevelTileId() { return pawnLevelTileId; },
    get pawnRenderLevelFlagUnresolved() { return pawnRenderLevelFlagUnresolved; },
    get volumeLevelSetUnresolved() { return volumeLevelSetUnresolved; },
    seed(spawnTileId) {
      controllerLevelTileId = spawnTileId;
      pawnLevelTileId = spawnTileId;
    },
    advance(camera, pawn, loadedTileIds, readyTileIds) {
      frameCamera = camera;
      framePawnPresent = pawn !== null;
      frameLoadedTileIds = loadedTileIds;
      const controller = controllerLevelTileId;
      if (controller === null) { pawnRenderLevelFlagUnresolved = false; volumeLevelSetUnresolved = false; return; }
      pawnRenderLevelFlagUnresolved = pawn !== null && currentSeamlessTileId(pawn, readyTileIds, controller) !== pawnLevelTileId;
      volumeLevelSetUnresolved = camera !== null && currentSeamlessTileId(camera, readyTileIds, controller) !== controller;
    },
    selectDryFogLevelTileId: () => selectDryFogLevelTileId(latch, controllerDryFogOverrideFlag, frameCamera, frameLoadedTileIds,
      framePawnPresent ? pawnLevelTileId : null, controllerLevelTileId),
    inspection: () => ({ controllerLevelTileId, pawnLevelTileId, dryFogOverrideTrigger, dryFogOverrideLatched: latch.latched }),
  };
}
