import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";
import {
  advanceSeamlessAnchor, chooseSeamlessRequest, clearSeamlessRequest, seamlessCatchUpOffsets, seamlessSlideCornerIndex, seededSeamlessAnchor, type SeamlessAnchorState,
  type SeamlessHorizontalPosition, type SeamlessRequestDirection,
} from "./seamlessLevelAnchor";
import {
  seamlessIndexInTable, seamlessIndexTileId, seamlessMapIndexOf, seamlessTerrainInfoTileIndexOf, type SeamlessMapIndex,
} from "../../shared/seamlessMapIndex";

export interface SeamlessLevelSetOptions {
  readonly mainTileId: string;
  readonly mainTerrainLocation: SeamlessHorizontalPosition;
}

export interface SeamlessPendingRequestInspection {
  readonly direction: SeamlessRequestDirection;
  readonly primaryTileId: string;
  readonly secondaryTileId: string;
}

export interface SeamlessLevelSetInspection {
  readonly mainTileId: string;
  readonly attachedTileIds: readonly string[];
  readonly requestedTileIds: readonly string[];
  readonly anchor: SeamlessHorizontalPosition;
  readonly phase: SeamlessHorizontalPosition;
  readonly pending: SeamlessPendingRequestInspection | null;
  readonly gaps: readonly string[];
}

export interface SeamlessLevelSet {
  readonly mainTileId: string;
  attachedTileIds(): readonly string[];
  admittedTileIds(): ReadonlySet<string>;
  requestedTileIds(): readonly string[];
  anchor(): SeamlessHorizontalPosition;
  revision(): number;
  advance(pawn: SeamlessHorizontalPosition): void;
  tileReady(tileId: string, terrainLocation: SeamlessHorizontalPosition): void;
  tileFailed(tileId: string): void;
  inspection(): SeamlessLevelSetInspection;
}

interface SeamlessLevel {
  readonly tileId: string;
  readonly terrainX: number;
  readonly terrainY: number;
  readonly terrainTile: SeamlessMapIndex;
}

const levelSetEvidence = "DB-28 streaming.json 91619ff4 (REA seamless-edges-db28 commit a389d400, manifest b79ddbce)";

export const SEAMLESS_LEVEL_SET_CONSTANTS = {
  purgeDistance: confirmedInterludeConstantRow("seamless-level-set.purge-distance", 35000,
    `${levelSetEvidence}; Engine.dll 4dd2f63c binary32 0x4708b800 at 0x108c93e8; CheckPurgeLevel 0x1059ee00 queues an attached extra when either axis differs from its TerrainInfo by more than it (0x1059eebd, 0x1059eee8)`),
  attachedLimit: confirmedInterludeConstantRow("seamless-level-set.attached-limit", 4,
    `${levelSetEvidence}; AddSWLevel 0x105cc620 moves the distance-ordered tail to the removal queue while the attached count exceeds it (0x105cc821)`),
} as const;

const seamlessLevelLoadFailureGapPrefix = "seamless-level-load-failure-unresolved:";

const { purgeDistance, attachedLimit } = SEAMLESS_LEVEL_SET_CONSTANTS;

export function createSeamlessLevelSet(options: SeamlessLevelSetOptions): SeamlessLevelSet {
  const { mainTileId } = options;
  const anchor: SeamlessAnchorState = seededSeamlessAnchor(options.mainTerrainLocation);
  const mainLevel: SeamlessLevel = { tileId: mainTileId, terrainX: anchor.anchorX, terrainY: anchor.anchorY,
    terrainTile: seamlessTerrainInfoTileIndexOf(anchor.anchorX, anchor.anchorY) };
  const mainSlotTileIds = new Set([seamlessIndexTileId(seamlessMapIndexOf(anchor.anchorX, anchor.anchorY, { x: 0, y: 0 }))]);
  let attached: SeamlessLevel[] = [];
  let admitted: ReadonlySet<string> = new Set([mainTileId]);
  const catchUpTileIds = new Set<string>(), failedTileIds = new Set<string>();
  let currentX = anchor.anchorX, currentY = anchor.anchorY, changeRevision = 0;
  const pawnPosition = { x: currentX, y: currentY };
  const pawnIndex: SeamlessMapIndex = { x: 0, y: 0 }, catchUpIndex: SeamlessMapIndex = { x: 0, y: 0 }, anchorTileIndex: SeamlessMapIndex = { x: 0, y: 0 };

  const levelInSlot = (slotTileId: string): SeamlessLevel | null =>
    mainSlotTileIds.has(slotTileId) ? mainLevel : attached.find(level => level.tileId === slotTileId) ?? null;
  const slotHoldsLevel = (slotTileId: string) => levelInSlot(slotTileId) !== null;
  const slotIndexHoldsLevel = (index: SeamlessMapIndex | null) => index === null || seamlessIndexInTable(index) && slotHoldsLevel(seamlessIndexTileId(index));
  const refreshAdmitted = () => { admitted = new Set([mainTileId, ...attached.map(level => level.tileId)]); changeRevision += 1; };
  const pendingTileIds = () => [anchor.primary, anchor.secondary].flatMap(index => index === null ? [] : [seamlessIndexTileId(index)]);
  const squaredDistance = (level: SeamlessLevel) => (level.terrainX - currentX) ** 2 + (level.terrainY - currentY) ** 2;
  const isBeyondPurgeDistance = (level: SeamlessLevel) =>
    Math.abs(currentX - level.terrainX) > purgeDistance.value || Math.abs(currentY - level.terrainY) > purgeDistance.value;
  const isWithinPurgeDistance = (level: SeamlessLevel) => !isBeyondPurgeDistance(level);

  const isFailedIndex = (index: SeamlessMapIndex | null) => index !== null && failedTileIds.has(seamlessIndexTileId(index));
  const settlePendingRequest = (): boolean => {
    if (anchor.primary === null && anchor.secondary === null) return false;
    if (isFailedIndex(anchor.primary) || isFailedIndex(anchor.secondary)) { clearSeamlessRequest(anchor); return true; }
    if (!slotIndexHoldsLevel(anchor.primary) || !slotIndexHoldsLevel(anchor.secondary)) return false;
    const anchorLevel = levelInSlot(seamlessIndexTileId(seamlessMapIndexOf(anchor.anchorX, anchor.anchorY, anchorTileIndex)));
    const corner = anchorLevel === null ? null : seamlessSlideCornerIndex(anchor, anchorLevel.terrainTile);
    if (anchorLevel !== null && slotIndexHoldsLevel(corner)) advanceSeamlessAnchor(anchor);
    else clearSeamlessRequest(anchor);
    return true;
  };
  const purgeDistantLevels = () => {
    if (!attached.some(isBeyondPurgeDistance)) return;
    attached = attached.filter(isWithinPurgeDistance);
    refreshAdmitted();
  };
  const requestCatchUpTiles = () => {
    for (const offset of seamlessCatchUpOffsets(pawnPosition, anchor)) {
      catchUpIndex.x = pawnIndex.x + offset.x;
      catchUpIndex.y = pawnIndex.y + offset.y;
      if (!seamlessIndexInTable(catchUpIndex)) continue;
      const catchUpTileId = seamlessIndexTileId(catchUpIndex);
      if (catchUpTileIds.has(catchUpTileId)) continue;
      catchUpTileIds.add(catchUpTileId);
      changeRevision += 1;
    }
  };
  const anchorPosition = (): SeamlessHorizontalPosition => ({ x: anchor.anchorX, y: anchor.anchorY });
  const requestedTileIds = () => [...new Set([...pendingTileIds(), ...catchUpTileIds])].filter(tileId => !slotHoldsLevel(tileId)).sort();

  return {
    mainTileId,
    attachedTileIds: () => attached.map(level => level.tileId),
    admittedTileIds: () => admitted,
    requestedTileIds,
    anchor: anchorPosition,
    revision: () => changeRevision,
    advance(pawn) {
      currentX = Math.fround(pawn.x);
      currentY = Math.fround(pawn.y);
      pawnPosition.x = currentX;
      pawnPosition.y = currentY;
      purgeDistantLevels();
      seamlessMapIndexOf(currentX, currentY, pawnIndex);
      const directionBefore = anchor.direction, anchorXBefore = anchor.anchorX, anchorYBefore = anchor.anchorY;
      chooseSeamlessRequest(pawnPosition, anchor);
      settlePendingRequest();
      if (anchor.direction !== directionBefore || anchor.anchorX !== anchorXBefore || anchor.anchorY !== anchorYBefore) changeRevision += 1;
      requestCatchUpTiles();
    },
    tileReady(tileId, terrainLocation) {
      if (catchUpTileIds.delete(tileId)) changeRevision += 1;
      failedTileIds.delete(tileId);
      if (tileId === mainTileId && !mainSlotTileIds.has(tileId)) {
        mainSlotTileIds.add(tileId);
        changeRevision += 1;
      } else if (tileId !== mainTileId && !slotHoldsLevel(tileId)) {
        const terrainX = Math.fround(terrainLocation.x), terrainY = Math.fround(terrainLocation.y);
        attached = [...attached, { tileId, terrainX, terrainY, terrainTile: seamlessTerrainInfoTileIndexOf(terrainX, terrainY) }]
          .sort((left, right) => squaredDistance(left) - squaredDistance(right)).slice(0, attachedLimit.value);
        refreshAdmitted();
      }
      if (settlePendingRequest()) changeRevision += 1;
    },
    tileFailed(tileId) {
      failedTileIds.add(tileId);
    },
    inspection() {
      const pending = anchor.direction === null || anchor.primary === null || anchor.secondary === null ? null
        : { direction: anchor.direction, primaryTileId: seamlessIndexTileId(anchor.primary), secondaryTileId: seamlessIndexTileId(anchor.secondary) };
      return {
        mainTileId, attachedTileIds: attached.map(level => level.tileId), requestedTileIds: requestedTileIds(),
        anchor: anchorPosition(), phase: { x: anchor.phaseX, y: anchor.phaseY }, pending,
        gaps: [...failedTileIds].sort().map(tileId => `${seamlessLevelLoadFailureGapPrefix}${tileId}`),
      };
    },
  };
}
