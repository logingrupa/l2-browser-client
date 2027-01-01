import { expect, type Page } from "@playwright/test";
import type { CollisionLevelScope } from "../../../src/scene/world/movement/core/collisionWorld";
import { chunkOwnsPosition } from "../../../src/scene/world/movement/core/collisionCellOwnership";
import { terrainWindowPlacement } from "../../../src/scene/world/movement/core/terrainWindowPlacement";
import { sourcePositionToWorld } from "../../../src/world/sourceFrame";
import type { BorderWalkFrame } from "./tileBorderWalkRules";

type SourceTriple = readonly [number, number, number];

export type LegEndCondition = "arrives" | "arrives-or-misses" | "rests-on-bsp";

export interface ServedTileFrame {
  readonly location: SourceTriple;
  readonly terrainScale: SourceTriple;
}

export interface ServedBorderTile {
  readonly tileId: string;
  readonly frame: ServedTileFrame;
  readonly bspCollisionServed: boolean;
}

export interface SampledLeg {
  readonly frames: readonly BorderWalkFrame[];
  readonly timedOut: boolean;
}

export interface SettledLevel {
  readonly levelScope: CollisionLevelScope;
  readonly gaps: readonly string[];
  readonly windowOrigin: { readonly x: number; readonly y: number };
}

interface ServedCatalogTile { readonly id: string; readonly manifest: string }
interface ServedTileManifest { readonly frame: ServedTileFrame; readonly resources: readonly { readonly kind: string; readonly manifest: string }[] }
interface ServedArrayAsset { readonly arrays: readonly { readonly name: string; readonly count: number }[] }

const tileCollisionResourceKind = "native-tile-collision";
const bspPlaneArrayName = "BSPT.planes";
const localPlayerId = "local-player";
export const borderTileLoadTimeout = 240_000;
export const borderPlacementSettleTimeout = 120_000;
const pollIntervals = [250];

async function fetchServedJson<Value>(baseUrl: string, servedPath: string): Promise<Value> {
  const answer = await fetch(new URL(servedPath, baseUrl), { cache: "no-store" });
  if (!answer.ok) throw new Error(`served ${servedPath} answered ${answer.status}`);
  return await answer.json() as Value;
}

export async function readServedBorderTiles(baseUrl: string, tileIds: readonly string[]): Promise<ReadonlyMap<string, ServedBorderTile>> {
  const catalog = await fetchServedJson<{ readonly tiles?: readonly ServedCatalogTile[] }>(baseUrl, "/l2/catalog.json");
  const servedTiles = await Promise.all(tileIds.map(async tileId => {
    const record = catalog.tiles?.find(tile => tile.id === tileId);
    if (record === undefined) return null;
    const manifest = await fetchServedJson<ServedTileManifest>(baseUrl, record.manifest);
    const collision = manifest.resources.find(resource => resource.kind === tileCollisionResourceKind);
    const collisionArrays = collision === undefined ? [] : (await fetchServedJson<ServedArrayAsset>(baseUrl, collision.manifest)).arrays;
    const bspCollisionServed = collisionArrays.some(array => array.name === bspPlaneArrayName && array.count > 0);
    return { tileId, frame: manifest.frame, bspCollisionServed };
  }));
  return new Map(servedTiles.flatMap(tile => tile === null ? [] : [[tile.tileId, tile] as const]));
}

export async function openBorderTile(page: Page, tileId: string, pageErrors: string[]): Promise<void> {
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(`/?map=${tileId}`);
  await page.waitForFunction(() => document.body.dataset.worldState === "ready" && window.__nativeSlice !== undefined, null, { timeout: borderTileLoadTimeout });
  await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().movement?.collisionCells.status ?? null),
    { message: `tile:${tileId} collision is resident`, timeout: borderTileLoadTimeout, intervals: [1_000] }).toBe("resident");
}

const pawnPlacementState = (page: Page) => page.evaluate(localPlayerId => {
  const pawn = window.__nativeSlice!.snapshot().movement?.presenter.pawns.find(entry => entry.entityId === localPlayerId) ?? null;
  if (pawn === null) return "no local pawn";
  if (pawn.heldReason !== null) return `held ${pawn.heldReason}`;
  if (pawn.hasMoveGoal || (pawn.mode !== "walking" && pawn.mode !== "swimming")) return `${pawn.mode}${pawn.hasMoveGoal ? ", moving" : ""}`;
  return "placed";
}, localPlayerId);

const levelSetState = (page: Page) => page.evaluate(() => {
  const levelSet = window.__nativeSlice!.snapshot().world?.residency?.levelSet ?? null;
  if (levelSet === null) return "no level set";
  if (levelSet.pending !== null || levelSet.requestedTileIds.length > 0) return `level set requests ${levelSet.requestedTileIds.join(", ")}`;
  return "settled";
});

export async function settleLevelSet(page: Page, label: string): Promise<SettledLevel> {
  await expect.poll(() => levelSetState(page), { message: `${label} level set settles`, timeout: borderPlacementSettleTimeout, intervals: pollIntervals }).toBe("settled");
  const { levelScope, gaps } = await page.evaluate(() => {
    const collisionCells = window.__nativeSlice!.snapshot().movement!.collisionCells;
    return { levelScope: collisionCells.levelScope, gaps: collisionCells.gaps };
  });
  if (levelScope === null) throw new Error(`${label} has no collision level scope`);
  const { origin } = terrainWindowPlacement(levelScope.ownerTileId, levelScope.anchor, levelScope.mainTerrain);
  return { levelScope, gaps, windowOrigin: { x: origin.x, y: origin.y } };
}

export async function placePawn(page: Page, position: SourceTriple, label: string): Promise<SettledLevel> {
  await page.evaluate(([x, y, z]) => window.__nativeSlice!.dispatch({ type: "teleport-local", position: { x, y, z }, heading: 0 }), position);
  await expect.poll(() => pawnPlacementState(page), { message: `${label} pawn is placed`, timeout: borderPlacementSettleTimeout, intervals: pollIntervals }).toBe("placed");
  return settleLevelSet(page, label);
}

export function cellOwningPosition(levelScope: CollisionLevelScope, tileId: string, x: number, y: number): string {
  const cell = levelScope.levelCells.find(levelCell => levelCell.tileId === tileId && chunkOwnsPosition(levelCell.ownership, x, y));
  if (cell === undefined) throw new Error(`no ${tileId} level cell owns ${x}, ${y}`);
  return cell.cellId;
}

export async function walkLeg(page: Page, destination: SourceTriple, endCondition: LegEndCondition, legTimeoutMilliseconds: number): Promise<SampledLeg> {
  const [x, y, z] = destination;
  return page.evaluate(({ worldDestination, endCondition, legTimeoutMilliseconds, localPlayerId }) => {
    const slice = window.__nativeSlice!;
    const sampleFrame = (): BorderWalkFrame | null => {
      const pawn = slice.snapshot().movement?.presenter.pawns.find(entry => entry.entityId === localPlayerId) ?? null;
      if (pawn === null) return null;
      const lastFloorMiss = pawn.lastFloorMiss === null ? null
        : { location: { x: pawn.lastFloorMiss.location.x, y: pawn.lastFloorMiss.location.y, z: pawn.lastFloorMiss.location.z },
          terrainWindowOrigin: pawn.lastFloorMiss.terrainWindowOrigin };
      return { x: pawn.location.x, y: pawn.location.y, z: pawn.location.z, mode: pawn.mode, floorKind: pawn.floor?.kind ?? null,
        heldReason: pawn.heldReason, readiness: pawn.readiness, hasMoveGoal: pawn.hasMoveGoal, lastFloorMiss };
    };
    const startFrame = sampleFrame();
    const startFloorMiss = JSON.stringify(startFrame?.lastFloorMiss ?? null);
    slice.dispatch({ type: "move-local", position: worldDestination });
    const frames: BorderWalkFrame[] = [];
    const startedAt = performance.now();
    const hasEnded = (frame: BorderWalkFrame) => {
      if (endCondition === "rests-on-bsp") return frame.mode === "walking" && frame.floorKind === "bsp-tree" && !frame.hasMoveGoal;
      const arrived = !frame.hasMoveGoal && frame.heldReason === null && (frame.mode === "walking" || frame.mode === "swimming");
      return arrived || (endCondition === "arrives-or-misses" && JSON.stringify(frame.lastFloorMiss) !== startFloorMiss);
    };
    return new Promise<{ frames: BorderWalkFrame[]; timedOut: boolean }>(resolve => {
      const sampleNextFrame = () => {
        const frame = sampleFrame();
        if (frame !== null) frames.push(frame);
        if (frame !== null && hasEnded(frame)) { resolve({ frames, timedOut: false }); return; }
        if (performance.now() - startedAt > legTimeoutMilliseconds) { resolve({ frames, timedOut: true }); return; }
        requestAnimationFrame(sampleNextFrame);
      };
      requestAnimationFrame(sampleNextFrame);
    });
  }, { worldDestination: sourcePositionToWorld({ x, y, z }), endCondition, legTimeoutMilliseconds, localPlayerId });
}

export const currentFloorMiss = (page: Page) => page.evaluate(localPlayerId => {
  const pawn = window.__nativeSlice!.snapshot().movement?.presenter.pawns.find(entry => entry.entityId === localPlayerId) ?? null;
  const miss = pawn?.lastFloorMiss ?? null;
  return miss === null ? null : { location: { x: miss.location.x, y: miss.location.y, z: miss.location.z }, terrainWindowOrigin: miss.terrainWindowOrigin };
}, localPlayerId);
