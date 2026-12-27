import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { seamlessTileIdOf, seamlessTileSourceRectangle } from "../../src/shared/seamlessMapIndex";
import {
  sm1BspRestCentreZ, sm1FloorMissWalk, sm1LegEndWindow, sm1SeamWalks, sm1WalkFileStem, type Sm1Walk, type Sm1WalkLeg,
} from "../fixtures/movement/sm1BorderWalkFixtures";
import { desktopAndLandscapePhoneDevices, expectNoHorizontalScrollOnPortraitPhone } from "./browserViewports";
import {
  borderPlacementSettleTimeout, borderTileLoadTimeout, cellOwningPosition, currentFloorMiss, openBorderTile, placePawn, readServedBorderTiles, settleLevelSet,
  walkLeg, type SampledLeg, type ServedBorderTile, type SettledLevel,
} from "./support/tileBorderWalkPage";
import {
  borderQuadEdgeBitsServed, lastVertexCoordinate, reachedLegEnd, seamCrossingFindings, tileBorderFallFindings, tileSeamStrip, windowFinding, type BorderWalkFloorMiss,
} from "./support/tileBorderWalkRules";

interface MovementRuleRow { readonly id: string; readonly value: number }

interface BorderWalkLegRecord {
  readonly label: string;
  readonly sourceLines: { readonly start: number; readonly end: number };
  readonly windowOrigin: { readonly x: number; readonly y: number };
  readonly capturedWindow: readonly [number, number];
  readonly capturedWindowCompared: boolean;
  readonly borderQuadEdgeBitsServed: boolean | null;
  readonly startFloorMiss: BorderWalkFloorMiss | null;
  readonly sampled: SampledLeg;
}

const movementRuleRows: readonly MovementRuleRow[] = JSON.parse(readFileSync(resolve("recipes/world/movement-native-rules.json"), "utf8")).rows;
function movementRule(id: string): number {
  const row = movementRuleRows.find(candidate => candidate.id === id);
  if (row === undefined) throw new Error(`movement-native-rules.json has no row ${id}`);
  return row.value;
}
const floorGapBandWidth = movementRule("movement.floorBand.maximum") - movementRule("movement.floorBand.minimum");
const seamBandQuadsEachSide = 3;
const legTimeout = 90_000;
const settlesPerLeg = 3;
const legStepTimeout = settlesPerLeg * borderPlacementSettleTimeout + legTimeout;

const tileIdOfPoint = (point: readonly number[]) => seamlessTileIdOf(point[0]!, point[1]!);
const crossesTileBorder = (leg: Sm1WalkLeg) => tileIdOfPoint(leg.start) !== tileIdOfPoint(leg.to);
const destinationOf = (leg: Sm1WalkLeg) => [leg.to[0], leg.to[1], leg.start[2]] as const;
const isFinding = (finding: string | null): finding is string => finding !== null;
const floorMissWalk = sm1FloorMissWalk();
const floorMissTileIds = { startTileId: tileIdOfPoint(floorMissWalk.leg.start), targetTileId: tileIdOfPoint(floorMissWalk.leg.to) };

function seamTileIdsOf(walk: Sm1Walk): { readonly westTileId: string; readonly eastTileId: string } {
  const seamLeg = walk.legs.find(crossesTileBorder);
  if (seamLeg === undefined) throw new Error(`${walk.file} has no leg across a tile border`);
  const [westX, eastX] = [seamLeg.start[0], seamLeg.to[0]].sort((left, right) => left - right) as [number, number];
  return { westTileId: seamlessTileIdOf(westX, seamLeg.start[1]), eastTileId: seamlessTileIdOf(eastX, seamLeg.start[1]) };
}

function writeBorderWalkRecord(recordName: string, record: object): void {
  mkdirSync(resolve("test-results"), { recursive: true });
  writeFileSync(resolve("test-results", `world-tile-border-${recordName}.json`), JSON.stringify(record, null, 2));
}

function servedTileOrSkip(servedTiles: ReadonlyMap<string, ServedBorderTile>, tileId: string): ServedBorderTile {
  const servedTile = servedTiles.get(tileId);
  test.skip(servedTile === undefined, `tile-not-served:${tileId}`);
  return servedTile!;
}

function legRecord(leg: Sm1WalkLeg, level: SettledLevel, capturedWindow: readonly [number, number], capturedWindowCompared: boolean,
  startFloorMiss: BorderWalkFloorMiss | null, sampled: SampledLeg, edgeBitsServed: boolean | null): BorderWalkLegRecord {
  return { label: leg.label, sourceLines: { start: leg.startLine, end: leg.endLine }, windowOrigin: level.windowOrigin, capturedWindow, capturedWindowCompared,
    borderQuadEdgeBitsServed: edgeBitsServed, startFloorMiss, sampled };
}

async function walkSeamCapture(page: Page, baseUrl: string, walk: Sm1Walk, viewportName: string): Promise<void> {
  const { westTileId, eastTileId } = seamTileIdsOf(walk);
  const servedTiles = await readServedBorderTiles(baseUrl, [walk.mainTileId, westTileId, eastTileId]);
  const [westTile, eastTile] = [servedTileOrSkip(servedTiles, westTileId), servedTileOrSkip(servedTiles, eastTileId)];
  servedTileOrSkip(servedTiles, walk.mainTileId);
  const pageErrors: string[] = [];
  await openBorderTile(page, walk.mainTileId, pageErrors);
  const setupLevel = await placePawn(page, walk.setup.position, `${walk.file} setup`);
  const findings = [windowFinding(`${walk.file} setup`, setupLevel.windowOrigin, walk.setup.window)].filter(isFinding);
  const { heightmapWidth } = setupLevel.levelScope.mainTerrain;
  const strip = tileSeamStrip(westTile.frame.location[0], eastTile.frame.location[0], westTile.frame.terrainScale[0], heightmapWidth);
  const bandHalfWidth = seamBandQuadsEachSide * westTile.frame.terrainScale[0];
  const legRecords: BorderWalkLegRecord[] = [];
  let crossingScreenshotTaken = false;
  try {
    for (const leg of walk.legs) {
      await placePawn(page, leg.start, `${walk.file} ${leg.label} start`);
      const startFloorMiss = await currentFloorMiss(page);
      const crossesSeam = crossesTileBorder(leg);
      const sampled = await walkLeg(page, destinationOf(leg), crossesSeam ? "arrives-or-misses" : "arrives", legTimeout);
      if (crossesSeam && !crossingScreenshotTaken) {
        await page.screenshot({ path: `test-results/world-tile-border-${sm1WalkFileStem(walk)}-${walk.mainTileId}-${viewportName}.png` });
        crossingScreenshotTaken = true;
      }
      const endLevel = await settleLevelSet(page, `${walk.file} ${leg.label} end`);
      const capturedWindow = sm1LegEndWindow(walk, leg);
      const stripOwnerCellId = crossesSeam ? cellOwningPosition(endLevel.levelScope, westTileId, (strip.westX + strip.eastX) / 2, leg.start[1]) : null;
      const edgeBitsServed = stripOwnerCellId === null ? null : borderQuadEdgeBitsServed(endLevel.gaps, stripOwnerCellId);
      const capturedWindowCompared = reachedLegEnd(sampled.frames, startFloorMiss, sampled.timedOut);
      legRecords.push(legRecord(leg, endLevel, capturedWindow, capturedWindowCompared, startFloorMiss, sampled, edgeBitsServed));
      if (sampled.timedOut) findings.push(`${leg.label} did not end within ${legTimeout} ms`);
      const legWindowFinding = capturedWindowCompared ? windowFinding(`${walk.file} ${leg.label}`, endLevel.windowOrigin, capturedWindow) : null;
      if (legWindowFinding !== null) { findings.push(legWindowFinding); continue; }
      if (edgeBitsServed === null) continue;
      findings.push(...seamCrossingFindings({ frames: sampled.frames, startFloorMiss, start: [leg.start[0], leg.start[1]], to: leg.to, ticks: leg.ticks, strip,
        bandHalfWidth, floorGapBandWidth, borderQuadEdgeBitsServed: edgeBitsServed }).map(finding => `${leg.label}: ${finding}`));
    }
  } finally {
    writeBorderWalkRecord(`${sm1WalkFileStem(walk)}-${walk.mainTileId}-${viewportName}`, { walk: walk.file, mainTileId: walk.mainTileId, westTileId, eastTileId, strip,
      bandHalfWidth, floorGapBandWidth, setupWindowOrigin: setupLevel.windowOrigin, legs: legRecords, findings });
  }
  expect(findings).toEqual([]);
  expect(pageErrors).toEqual([]);
}

async function walkSouthAcrossMisplacedTile(page: Page, baseUrl: string, viewportName: string): Promise<void> {
  const { walk, leg } = floorMissWalk;
  const { startTileId, targetTileId } = floorMissTileIds;
  const servedTiles = await readServedBorderTiles(baseUrl, [walk.mainTileId, startTileId, targetTileId]);
  servedTileOrSkip(servedTiles, walk.mainTileId);
  const [startTile, targetTile] = [servedTileOrSkip(servedTiles, startTileId), servedTileOrSkip(servedTiles, targetTileId)];
  for (const tile of [startTile, targetTile]) test.skip(!tile.bspCollisionServed, `tile-bsp-collision-unserved:${tile.tileId}`);
  const pageErrors: string[] = [];
  await openBorderTile(page, walk.mainTileId, pageErrors);
  const setupLevel = await placePawn(page, walk.setup.position, `${walk.file} setup`);
  await placePawn(page, leg.start, `${walk.file} ${leg.label} start`);
  const startFloorMiss = await currentFloorMiss(page);
  const sampled = await walkLeg(page, destinationOf(leg), "rests-on-bsp", legTimeout);
  const capturedWindow = sm1LegEndWindow(walk, leg);
  const lastRowY = lastVertexCoordinate(startTile.frame.location[1], startTile.frame.terrainScale[1], setupLevel.levelScope.mainTerrain.heightmapHeight);
  const tileEdgeY = seamlessTileSourceRectangle(targetTileId).minimumY;
  const lastFrame = sampled.frames.at(-1) ?? null;
  const findings = sampled.timedOut ? [`${leg.label} did not rest on BSP within ${legTimeout} ms`] : [];
  let endLevel: SettledLevel | null = null;
  try {
    await page.screenshot({ path: `test-results/world-tile-border-${startTileId}-${targetTileId}-${viewportName}.png` });
    endLevel = await settleLevelSet(page, `${walk.file} ${leg.label} end`);
    const windowFindings = [windowFinding(`${walk.file} setup`, setupLevel.windowOrigin, walk.setup.window),
      windowFinding(`${walk.file} ${leg.label}`, endLevel.windowOrigin, capturedWindow)].filter(isFinding);
    findings.push(...windowFindings,
      ...(windowFindings.length > 0 ? [] : tileBorderFallFindings({ frames: sampled.frames, startFloorMiss, lastRowY, tileEdgeY, bspRestCentreZ: sm1BspRestCentreZ() })));
  } finally {
    writeBorderWalkRecord(`${startTileId}-${targetTileId}-${viewportName}`, { walk: walk.file, mainTileId: walk.mainTileId, startTileId, targetTileId, lastRowY, tileEdgeY,
      setupWindowOrigin: setupLevel.windowOrigin, windowOrigin: endLevel?.windowOrigin ?? null, capturedWindow, readiness: lastFrame?.readiness ?? null,
      lastFloorMiss: lastFrame?.lastFloorMiss ?? null, startFloorMiss, sampled, findings });
  }
  expect(findings).toEqual([]);
  expect(pageErrors).toEqual([]);
}

for (const device of desktopAndLandscapePhoneDevices) {
  test.describe(`${device.name} tile border walks`, () => {
    test.use(device.use);

    for (const walk of sm1SeamWalks()) {
      const { westTileId, eastTileId } = seamTileIdsOf(walk);
      test(`case A: walks the ${sm1WalkFileStem(walk)} legs over the ${westTileId} to ${eastTileId} seam from the ${walk.mainTileId} anchor on terrain`, async ({ page, baseURL }) => {
        test.setTimeout(borderTileLoadTimeout + (walk.legs.length + 1) * legStepTimeout);
        await walkSeamCapture(page, baseURL!, walk, device.name);
      });
    }

    test(`case B: walks south off ${floorMissTileIds.startTileId} over the misplaced ${floorMissTileIds.targetTileId} terrain, falls past the last row and rests on BSP`, async ({ page, baseURL }) => {
      test.setTimeout(borderTileLoadTimeout + 2 * legStepTimeout);
      await walkSouthAcrossMisplacedTile(page, baseURL!, device.name);
      if (device.name === "mobile") await expectNoHorizontalScrollOnPortraitPhone(page);
    });
  });
}
