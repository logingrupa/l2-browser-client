import { describe, expect, it } from "vitest";
import {
  borderQuadEdgeBitsServed, borderQuadEdgeBitUnservedGap, lastVertexCoordinate, nativeWalkingZAt, reachedLegEnd, seamCrossingFindings, tileBorderFallFindings, tileSeamStrip,
  unrealPhysicsWalking, windowFinding, type BorderWalkFloorMiss, type BorderWalkFrame, type SeamCrossingCheck,
} from "../browser/support/tileBorderWalkRules";
import { seamlessTileIdOf, seamlessTileSourceRectangle } from "../../src/shared/seamlessMapIndex";
import { tileSeamNamedGaps } from "../../src/scene/world/movement/core/terrainWindowPlacement";
import { sm1BorderWalks, sm1BspRestCentreZ, sm1FloorMissWalk, sm1LegEndWindow, sm1SeamWalks, type Sm1WalkTick } from "../fixtures/movement/sm1BorderWalkFixtures";
import { sm1MainTerrain } from "../fixtures/movement/sm1TerrainWindowFixtures";

const swimmingPhysics = 3;
const strip = tileSeamStrip(-16384, 16384, 128, 256);
const nativeTicks: readonly Sm1WalkTick[] = [[10, 500, 0, 100, unrealPhysicsWalking], [11, 0, 0, 150, unrealPhysicsWalking], [12, -500, 0, 200, unrealPhysicsWalking]];

const walkingFrame = (x: number, z: number, lastFloorMiss: BorderWalkFloorMiss | null = null): BorderWalkFrame =>
  ({ x, y: 0, z, mode: "walking", floorKind: "terrain", heldReason: null, readiness: "ready", isMoving: true, lastFloorMiss });
const floorMissAt = (x: number, y = 0): BorderWalkFloorMiss => ({ location: { x, y, z: 0 }, terrainWindowOrigin: { x: -16384, y: 65536 } });

function westwardCheck(frames: readonly BorderWalkFrame[], borderQuadEdgeBitsServed: boolean): SeamCrossingCheck {
  return { frames, startFloorMiss: null, start: [500, 0], to: [-600, 0], ticks: nativeTicks, strip, bandHalfWidth: 384, floorGapBandWidth: 0.5, borderQuadEdgeBitsServed };
}

describe("tile border walk rules", () => {
  it("places the seam strip between the west tile's last column and the east tile's first column", () => {
    expect(strip).toEqual({ westX: -128, eastX: 0 });
    expect(() => tileSeamStrip(-16384, 16512, 128, 256)).toThrow(/not one 128 quad apart/);
  });

  it("interpolates the native Z between consecutive walking ticks only", () => {
    expect(nativeWalkingZAt(nativeTicks, 250)).toBe(125);
    expect(nativeWalkingZAt([[1, 0, 0, 10, unrealPhysicsWalking], [2, -100, 0, 20, swimmingPhysics]], -50)).toBeNull();
    expect(nativeWalkingZAt(nativeTicks, 600)).toBeNull();
  });

  it("gives no native Z across the uncaptured gap between a leg start and its first captured tick", () => {
    const legStartGapTicks: readonly Sm1WalkTick[] = [[1241, 500, 0, 100, unrealPhysicsWalking], [1242, 500, 0, 100, unrealPhysicsWalking],
      [1835, 35.5, 0, 150, unrealPhysicsWalking], [1836, 34.5, 0, 151, unrealPhysicsWalking]];
    expect(nativeWalkingZAt(legStartGapTicks, 300)).toBeNull();
    expect(nativeWalkingZAt(legStartGapTicks, 35)).toBe(150.5);
    expect(seamCrossingFindings({ ...westwardCheck([walkingFrame(300, 999), walkingFrame(-20, 150, floorMissAt(-20))], false), ticks: legStartGapTicks })).toEqual([]);
    expect(seamCrossingFindings({ ...westwardCheck([{ ...walkingFrame(300, 999), heldReason: "collision-not-ready" }, walkingFrame(-20, 150, floorMissAt(-20))], false),
      ticks: legStartGapTicks })).toEqual(["frame at X 300.00 is walking on terrain, held collision-not-ready"]);
  });

  it("gives no native Z midway across any uncaptured tick gap of the SM-1 seam legs", () => {
    const uncapturedGapMidpoints = sm1SeamWalks().flatMap(walk => walk.legs.flatMap(leg => leg.ticks.slice(1).flatMap((tick, index) => {
      const previousTick = leg.ticks[index]!;
      return tick[0] - previousTick[0] > 1 && tick[1] !== previousTick[1] ? [{ ticks: leg.ticks, x: (tick[1] + previousTick[1]) / 2 }] : [];
    })));
    expect(uncapturedGapMidpoints.length).toBeGreaterThan(0);
    for (const { ticks, x } of uncapturedGapMidpoints) expect(nativeWalkingZAt(ticks, x)).toBeNull();
  });

  it("accepts a westward walk that holds the native Z before the strip and misses inside it while the border quad bits are unserved", () => {
    const miss = floorMissAt(-20);
    const frames = [walkingFrame(390, 111), walkingFrame(300, 120.5), walkingFrame(100, 140), walkingFrame(10, 149), { ...walkingFrame(-20, 150, miss), mode: "falling", floorKind: null }];
    expect(seamCrossingFindings(westwardCheck(frames, false))).toEqual([]);
  });

  it("names a missing strip miss, a miss outside the strip and a frame off the native Z band", () => {
    expect(seamCrossingFindings(westwardCheck([walkingFrame(100, 140), walkingFrame(-200, 170)], false))).toEqual([
      "no floor miss in the strip X -128..0 although its border quad edge bits are unserved"]);
    expect(seamCrossingFindings(westwardCheck([walkingFrame(100, 140), walkingFrame(-200, 170, floorMissAt(-200))], false))).toEqual([
      "the first floor miss at X -200.00 lies outside the strip X -128..0"]);
    expect(seamCrossingFindings(westwardCheck([walkingFrame(100, 145), walkingFrame(-50, 150, floorMissAt(-50))], false))).toEqual([
      "frame at X 100.00 has Z 145.000, native 140.000, outside the 0.5 floor gap band"]);
  });

  it("requires walking on terrain over the whole band and no miss in it once the border quad bits are served", () => {
    const frames = [walkingFrame(300, 120), walkingFrame(-64, 156.4), walkingFrame(-300, 180)];
    expect(seamCrossingFindings(westwardCheck(frames, true))).toEqual([]);
    expect(seamCrossingFindings(westwardCheck([walkingFrame(300, 120), { ...walkingFrame(-64, 156.4, floorMissAt(-64)), mode: "falling", floorKind: null }], true)))
      .toEqual(["floor miss at X -64.00 inside the seam band with the border quad edge bits served"]);
    expect(seamCrossingFindings(westwardCheck([walkingFrame(300, 120), { ...walkingFrame(-64, 156.4), heldReason: "collision-not-ready" }], true)))
      .toEqual(["frame at X -64.00 is walking on terrain, held collision-not-ready"]);
  });

  it("names the frames outside the seam band as no evidence", () => {
    expect(seamCrossingFindings(westwardCheck([walkingFrame(500, 100)], true))).toEqual(["no sampled frame lies in the seam band X -384..384"]);
  });

  it("switches the border quad bits on only when the page names neither the strip gap nor the strip owner cell gap", () => {
    expect(tileSeamNamedGaps).toContain(borderQuadEdgeBitUnservedGap);
    expect(borderQuadEdgeBitsServed([borderQuadEdgeBitUnservedGap], "19_20/chunk-3-2")).toBe(false);
    expect(borderQuadEdgeBitsServed([`${borderQuadEdgeBitUnservedGap}:19_20/chunk-3-2`], "19_20/chunk-3-2")).toBe(false);
    expect(borderQuadEdgeBitsServed([`${borderQuadEdgeBitUnservedGap}:19_20/chunk-3-1`], "19_20/chunk-3-2")).toBe(true);
  });

  it("counts a leg as reaching its captured end only when it ends without a new floor miss and in time", () => {
    const earlierMiss = floorMissAt(-500);
    expect(reachedLegEnd([walkingFrame(100, 140), walkingFrame(-600, 200)], null, false)).toBe(true);
    expect(reachedLegEnd([walkingFrame(100, 140, earlierMiss), walkingFrame(-600, 200, earlierMiss)], earlierMiss, false)).toBe(true);
    expect(reachedLegEnd([walkingFrame(100, 140), { ...walkingFrame(-20, 150, floorMissAt(-20)), mode: "falling", floorKind: null }], null, false)).toBe(false);
    expect(reachedLegEnd([walkingFrame(100, 140)], null, true)).toBe(false);
    expect(reachedLegEnd([], null, false)).toBe(false);
  });

  it("states a window mismatch as a window finding", () => {
    expect(windowFinding("leg", { x: -16384, y: 73728 }, [-16384, 73728])).toBeNull();
    expect(windowFinding("leg", { x: -8192, y: 73728 }, [-16384, 73728])).toBe("window finding: leg has window -8192, 73728, captured -16384, 73728");
    expect(windowFinding("leg", null, [-16384, 73728])).toBe("window finding: leg has window none, captured -16384, 73728");
  });
});

describe("tile border fall rules", () => {
  const bspRestCentreZ = -16357.599609375, lastRowY = 98176, tileEdgeY = 98304;
  const frameAt = (y: number, overrides: Partial<BorderWalkFrame> = {}): BorderWalkFrame =>
    ({ x: -140000, y, z: -4998.7, mode: "walking", floorKind: "terrain", heldReason: null, readiness: "ready", isMoving: true, lastFloorMiss: null, ...overrides });
  const miss = floorMissAt(-140000, 98180);
  const fallingFrames = [frameAt(98000), frameAt(98180, { mode: "falling", floorKind: null, lastFloorMiss: miss }),
    frameAt(98500, { mode: "falling", floorKind: null, lastFloorMiss: miss, z: -12000 })];
  const restingFrame = frameAt(98700, { floorKind: "bsp-tree", z: bspRestCentreZ, lastFloorMiss: miss });

  it("accepts a walk that misses past the last row, is never held past the tile edge and rests on BSP at the native centre Z", () => {
    expect(tileBorderFallFindings({ frames: [...fallingFrames, restingFrame], startFloorMiss: null, lastRowY, tileEdgeY, bspRestCentreZ })).toEqual([]);
  });

  it("names a miss at the last row, a hold past the tile edge and a rest off BSP or off the native Z", () => {
    const earlyMiss = floorMissAt(-140000, 98100);
    expect(tileBorderFallFindings({ frames: [frameAt(98100, { mode: "falling", lastFloorMiss: earlyMiss }), { ...restingFrame, lastFloorMiss: earlyMiss }],
      startFloorMiss: null, lastRowY, tileEdgeY, bspRestCentreZ })).toEqual(["the first floor miss at Y 98100 is not past the last row Y 98176"]);
    expect(tileBorderFallFindings({ frames: [...fallingFrames, frameAt(98400, { mode: "falling", heldReason: "collision-not-ready", lastFloorMiss: miss }), restingFrame],
      startFloorMiss: null, lastRowY, tileEdgeY, bspRestCentreZ })).toEqual(["frame at Y 98400 past the tile edge Y 98304 is held collision-not-ready"]);
    expect(tileBorderFallFindings({ frames: fallingFrames, startFloorMiss: null, lastRowY, tileEdgeY, bspRestCentreZ }))
      .toEqual(["the walk ended falling on no floor, not walking on BSP"]);
    expect(tileBorderFallFindings({ frames: [...fallingFrames, { ...restingFrame, z: -16357 }], startFloorMiss: null, lastRowY, tileEdgeY, bspRestCentreZ }))
      .toEqual(["the pawn rests on BSP at centre Z -16357, not the native -16357.599609375"]);
    expect(tileBorderFallFindings({ frames: [frameAt(98000, { lastFloorMiss: miss }), restingFrame], startFloorMiss: miss, lastRowY, tileEdgeY, bspRestCentreZ }))
      .toEqual(["the walk had no floor miss"]);
  });
});

describe("SM-1 border walk fixtures", () => {
  it("record the 6aa292bc batch and join each legEnd to its captured window", () => {
    expect(sm1BorderWalks.manifestSha256Prefix).toBe("6aa292bc");
    for (const walk of sm1BorderWalks.walks) for (const leg of walk.legs) expect(sm1LegEndWindow(walk, leg)).toHaveLength(2);
  });

  it("hold the w3, w4 and w7 seam walks with native ticks on each tile border leg and the w2 fall past the 15_20 last row", () => {
    expect(sm1SeamWalks().map(walk => walk.file)).toEqual(["sm1-w3.jsonl", "sm1-w4.jsonl", "sm1-w7.jsonl"]);
    for (const walk of sm1SeamWalks()) for (const leg of walk.legs) expect(leg.ticks.length > 0).toBe(Math.sign(leg.start[0]) !== Math.sign(leg.to[0]));
    const { walk, leg } = sm1FloorMissWalk();
    const mainTerrain = sm1MainTerrain(walk.mainTileId);
    const lastRowY = lastVertexCoordinate(mainTerrain.location[1], mainTerrain.terrainScale[1], mainTerrain.heightmapHeight);
    expect(leg.floorMiss!.position[1]).toBeGreaterThan(lastRowY);
    expect(seamlessTileSourceRectangle(seamlessTileIdOf(leg.to[0], leg.to[1])).minimumY).toBe(lastRowY + mainTerrain.terrainScale[1]);
  });

  it("agree on one BSP rest centre Z under 15_21", () => {
    expect(sm1BspRestCentreZ()).toBe(sm1BorderWalks.bspRests[0]!.position[2]);
  });
});
