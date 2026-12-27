import { describe, expect, it } from "vitest";
import { terrainWindowPlacement, tileSeamNamedGaps } from "../../src/scene/world/movement/core/terrainWindowPlacement";
import {
  advanceSeamlessAnchor, chooseSeamlessRequest, seamlessSlideCornerIndex, type SeamlessAnchorState, type SeamlessHorizontalPosition,
} from "../../src/scene/world/seamlessLevelAnchor";
import { createSeamlessLevelSet, type SeamlessLevelSet } from "../../src/scene/world/seamlessLevelSet";
import { seamlessIndexTileId, seamlessMapIndexOf, seamlessTerrainInfoTileIndexOf } from "../../src/shared/seamlessMapIndex";
import { sm1BorderWalks, sm1LegEndWindow, type Sm1Walk } from "../fixtures/movement/sm1BorderWalkFixtures";
import { sm1MainTerrain, sm1Windows } from "../fixtures/movement/sm1TerrainWindowFixtures";
import {
  sm4CornerLookups, sm4MainTileIdOfRun, sm4RequestDirections, sm4SourceSha256, sm4TerrainLocationOf, type Sm4CornerLookupStep,
} from "../fixtures/movement/sm4CornerLookupFixtures";

type SourcePair = readonly [number, number];

const levelSettlePassLimit = 16;
const walkSampleSpacing = 16;

const pairOf = (position: SeamlessHorizontalPosition): SourcePair => [position.x, position.y];
const positionOf = (pair: readonly number[]): SeamlessHorizontalPosition => ({ x: pair[0]!, y: pair[1]! });

const windowOriginOf = (levelSet: SeamlessLevelSet): SourcePair =>
  pairOf(terrainWindowPlacement(levelSet.mainTileId, levelSet.anchor(), sm1MainTerrain(levelSet.mainTileId)).origin);

const levelSetOn = (mainTileId: string) => createSeamlessLevelSet({ mainTileId, mainTerrainLocation: sm4TerrainLocationOf(mainTileId) });

function settleAt(levelSet: SeamlessLevelSet, position: SeamlessHorizontalPosition): void {
  for (let pass = 0; pass < levelSettlePassLimit; pass += 1) {
    levelSet.advance(position);
    const requestedTileIds = levelSet.requestedTileIds();
    if (requestedTileIds.length === 0 && levelSet.inspection().pending === null) return;
    for (const tileId of requestedTileIds) levelSet.tileReady(tileId, sm4TerrainLocationOf(tileId));
  }
  throw new Error(`the level set does not settle at ${position.x}, ${position.y}`);
}

function walkTo(levelSet: SeamlessLevelSet, from: SeamlessHorizontalPosition, to: SeamlessHorizontalPosition): void {
  const sampleCount = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / walkSampleSpacing);
  for (let sample = 1; sample <= sampleCount; sample += 1) {
    const fraction = sample / sampleCount;
    settleAt(levelSet, { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction });
  }
}

function anchorStateOf(step: Sm4CornerLookupStep): SeamlessAnchorState {
  return { anchorX: step.anchor[0], anchorY: step.anchor[1], phaseX: step.phase[0], phaseY: step.phase[1], direction: null, primary: null, secondary: null };
}

const a21StepPositions = [97000, 99000, 104000, 110000, 120000].map(y => ({ x: -140000, y }));

describe("SM-4 GetSWMapXY and TerrainInfo tile fields (q1, q2)", () => {
  it("names the SM-4 batch and its q1, q2 and q3 answers by sha256", () => {
    expect(sm4CornerLookups.manifestSha256).toMatch(/^73de0637/);
    expect([sm4SourceSha256("q1.json"), sm4SourceSha256("q2.json"), sm4SourceSha256("q3.json")].map(sha256 => sha256.slice(0, 8)))
      .toEqual(["ae96f3ae", "96a079fc", "e0e27a49"]);
  });

  it("truncates the anchor tile toward zero on every q1 border case and refuses the native assert outside the table", () => {
    expect(sm4CornerLookups.roundingCases).toHaveLength(11);
    for (const { input, native } of sm4CornerLookups.roundingCases) {
      if (native[0] < 0 || native[1] < 0) expect(() => seamlessMapIndexOf(input[0], input[1], { x: 0, y: 0 })).toThrow(RangeError);
      else expect(pairOf(seamlessMapIndexOf(input[0], input[1], { x: 0, y: 0 })), input.join(", ")).toEqual(native);
    }
  });

  it("keys each level's corner fields by its TerrainInfo.Location tile, so 15_21 reads (15, 20) in both mains (PostLoad 0x1072e2f2)", () => {
    for (const [tileId, terrain] of Object.entries(sm4CornerLookups.terrainLocations)) {
      expect(pairOf(seamlessTerrainInfoTileIndexOf(terrain.location[0], terrain.location[1])), tileId).toEqual(terrain.terrainTile);
    }
    expect(sm4CornerLookups.terrainLocations["15_21"]!.terrainTile).toEqual([15, 20]);
    expect(sm4CornerLookups.a21Start.slots.filter(slot => slot.tileId === "15_21").map(slot => slot.slot)).toEqual([[15, 20], [15, 21]]);
  });
});

describe(`SM-4 q3 corner lookups (${sm4CornerLookups.callsChecked} logged calls, 14 steps)`, () => {
  it.each(sm4CornerLookups.steps)("$run tick $tick $direction: anchor tile, pending pair, one corner from the anchor level's TerrainInfo tile and the window", step => {
    const state = anchorStateOf(step);
    expect(chooseSeamlessRequest(positionOf(step.position), state)).toBe(true);
    expect(state.direction).toBe(sm4RequestDirections[step.direction]);
    const pendingTileIds = [...new Set([state.primary!, state.secondary!].map(seamlessIndexTileId))];
    expect(pendingTileIds).toEqual(step.pending.map(pending => pending.tileId));
    expect(pairOf(seamlessMapIndexOf(step.anchor[0], step.anchor[1], { x: 0, y: 0 }))).toEqual(step.anchorTile);
    const anchorLevelTerrain = sm4TerrainLocationOf(step.anchorLevel.tileId);
    const anchorLevelTerrainTile = seamlessTerrainInfoTileIndexOf(anchorLevelTerrain.x, anchorLevelTerrain.y);
    expect(pairOf(anchorLevelTerrainTile)).toEqual(step.anchorLevel.terrainTile);
    const corner = seamlessSlideCornerIndex(state, anchorLevelTerrainTile);
    expect(corner === null ? null : pairOf(corner)).toEqual(step.corner?.index ?? null);
    expect(step.returned).toBe(step.corner === null || step.corner.hit ? 1 : 0);
    const mainTileId = sm4MainTileIdOfRun[step.run];
    const windowAt = (anchor: SeamlessHorizontalPosition) => pairOf(terrainWindowPlacement(mainTileId, anchor, sm1MainTerrain(mainTileId)).origin);
    expect(windowAt(positionOf(step.anchor))).toEqual(step.windowBefore);
    advanceSeamlessAnchor(state);
    expect(step.returned === 0 ? step.windowBefore : windowAt({ x: state.anchorX, y: state.anchorY })).toEqual(step.windowAfter);
  });
});

describe("level set slides on the native corner rule (SM-2 q7a, q8; SM-4 q2, q3)", () => {
  const w7Setup = { x: 10536, y: 95034 };

  it("replays q7a on the w7 path: X- with 20_21, Y- at approach 3 with 20_21 and 19_21 purged, then X- from phase (1, 0)", () => {
    const levelSet = levelSetOn("20_20");
    settleAt(levelSet, w7Setup);
    expect([pairOf(levelSet.anchor()), levelSet.attachedTileIds()]).toEqual([[16384, 90112], ["20_21"]]);
    settleAt(levelSet, { x: 7000, y: 83000 });
    expect([pairOf(levelSet.anchor()), pairOf(levelSet.inspection().phase)]).toEqual([[8192, 90112], [1, -1]]);
    settleAt(levelSet, { x: 4500, y: 79500 });
    expect(levelSet.attachedTileIds()).toEqual(["19_20"]);
    expect([pairOf(levelSet.anchor()), pairOf(levelSet.inspection().phase), windowOriginOf(levelSet)]).toEqual([[8192, 81920], [1, 0], [-8192, 65536]]);
    settleAt(levelSet, { x: -600, y: 77952 });
    expect([pairOf(levelSet.anchor()), windowOriginOf(levelSet)]).toEqual([[0, 81920], [-16384, 65536]]);
  });

  it("aborts the w6 X- slide when its corner 20_21 is purged, keeps the window and clears the request", () => {
    const levelSet = levelSetOn("20_20");
    settleAt(levelSet, w7Setup);
    levelSet.advance({ x: 1200, y: 77952 });
    expect(levelSet.inspection().pending).toMatchObject({ direction: 0x01, primaryTileId: "19_20", secondaryTileId: "19_21" });
    for (const tileId of levelSet.requestedTileIds()) levelSet.tileReady(tileId, sm4TerrainLocationOf(tileId));
    expect(levelSet.attachedTileIds()).not.toContain("20_21");
    expect(levelSet.attachedTileIds()).toEqual(expect.arrayContaining(["19_20", "19_21"]));
    expect([pairOf(levelSet.anchor()), windowOriginOf(levelSet), levelSet.inspection().pending]).toEqual([[16384, 90112], [0, 73728], null]);
    expect(tileSeamNamedGaps).toContain("native-adjust-terrain-corner-stall-not-reproduced");
  });

  it("slides X+ with phase Y -1 on the 20_21 corner and Y- from phase (1, 0) on the 19_20 corner (q3 xplus and yminus)", () => {
    const eastward = levelSetOn("20_20");
    settleAt(eastward, w7Setup);
    settleAt(eastward, { x: 25000, y: 83000 });
    expect(windowOriginOf(eastward)).toEqual([8192, 73728]);
    const southward = levelSetOn("20_20");
    for (const position of [w7Setup, { x: 7000, y: 83000 }, { x: 4500, y: 79500 }, { x: 4500, y: 73000 }]) settleAt(southward, position);
    expect(windowOriginOf(southward)).toEqual([-8192, 57344]);
  });

  it("replays a21 on main 15_21: slots (15, 20) and (15, 21) hold the main, steps 2 and 4 slide on the 16_20 corner and step 5 aborts once 16_20 is purged", () => {
    const { a21Start } = sm4CornerLookups;
    const levelSet = levelSetOn(a21Start.main);
    settleAt(levelSet, positionOf(a21Start.position));
    expect([pairOf(levelSet.anchor()), pairOf(levelSet.inspection().phase), windowOriginOf(levelSet)]).toEqual([a21Start.anchor, a21Start.phase, a21Start.window]);
    expect([...levelSet.attachedTileIds()].sort()).toEqual([...a21Start.attached].sort());
    expect(levelSet.requestedTileIds()).toEqual([]);
    const anchors = a21StepPositions.map(position => { settleAt(levelSet, position); return pairOf(levelSet.anchor()); });
    expect(anchors).toEqual([[-139264, 90112], [-139264, 98304], [-139264, 98304], [-139264, 106496], [-139264, 106496]]);
    expect(levelSet.attachedTileIds()).toEqual(["16_21"]);
    expect([levelSet.inspection().pending, levelSet.requestedTileIds()]).toEqual([null, []]);
    const anchorTileLookup = seamlessSlideCornerIndex({ ...anchorStateOf(sm4CornerLookups.steps.find(step => step.run === "a21" && step.returned === 0)!), direction: 0x20 },
      { x: 15, y: 21 });
    expect(pairOf(anchorTileLookup!)).toEqual([16, 21]);
  });

  it("replays a20 on main 15_20: the separate 15_21 level in slot (15, 21) keeps its (15, 20) fields, so step 4 also looks up 16_20", () => {
    const levelSet = levelSetOn("15_20");
    settleAt(levelSet, positionOf(sm4CornerLookups.a21Start.position));
    for (const position of a21StepPositions.slice(0, 4)) settleAt(levelSet, position);
    expect([pairOf(levelSet.anchor()), [...levelSet.attachedTileIds()].sort()]).toEqual([[-139264, 106496], ["15_21", "16_20", "16_21"]]);
    expect(tileSeamNamedGaps).toContain("native-purge-detaches-by-terrain-tile-not-reproduced");
  });

  it("aborts before any slide when the anchor tile's slot is empty, as 0x1059c410 branches to 0x1059c18c, and keeps the window", () => {
    const levelSet = levelSetOn("20_20");
    for (const position of [w7Setup, { x: 7000, y: 82100 }, { x: -600, y: 82100 }, { x: -9000, y: 82100 }]) settleAt(levelSet, position);
    expect([pairOf(levelSet.anchor()), pairOf(levelSet.inspection().phase)]).toEqual([[-8192, 90112], [-1, -1]]);
    expect(pairOf(seamlessMapIndexOf(-8192, 90112, { x: 0, y: 0 }))).toEqual([19, 20]);
    const windowBefore = windowOriginOf(levelSet);
    levelSet.advance({ x: 19000, y: 82100 });
    expect(levelSet.attachedTileIds()).not.toContain("19_20");
    expect([pairOf(levelSet.anchor()), windowOriginOf(levelSet), levelSet.inspection().pending, levelSet.requestedTileIds()])
      .toEqual([[-8192, 90112], windowBefore, null, []]);
    expect(tileSeamNamedGaps).toContain("seamless-slide-anchor-tile-miss-untested-live");
  });

  it("names the one-call-earlier settle and the corner cases REA read from code only", () => {
    expect(tileSeamNamedGaps).toEqual(expect.arrayContaining(["seamless-slide-settle-one-call-earlier",
      "seamless-slide-corner-x-step-positive-phase-y-untested-live", "seamless-slide-corner-y-minus-negative-phase-x-untested-live",
      "seamless-slide-corner-y-plus-positive-phase-x-untested-live", "seamless-slide-anchor-tile-miss-untested-live"]));
  });
});

describe("world-tile-border placements reach every captured window (sm1-windows.json)", () => {
  function replayWalkWindows(walk: Sm1Walk): { readonly label: string; readonly window: SourcePair; readonly captured: SourcePair }[] {
    const levelSet = levelSetOn(walk.mainTileId);
    settleAt(levelSet, positionOf(walk.setup.position));
    expect(windowOriginOf(levelSet), `${walk.file} setup`).toEqual(walk.setup.window);
    return walk.legs.map(leg => {
      settleAt(levelSet, positionOf(leg.start));
      walkTo(levelSet, positionOf(leg.start), positionOf(leg.end));
      return { label: leg.label, window: windowOriginOf(levelSet), captured: sm1LegEndWindow(walk, leg) };
    });
  }

  it.each(["sm1-w3.jsonl", "sm1-w4.jsonl", "sm1-w7.jsonl"])("%s reaches each leg-end window", file => {
    const walk = sm1BorderWalks.walks.find(candidate => candidate.file === file)!;
    for (const { label, window, captured } of replayWalkWindows(walk)) expect(window, label).toEqual(captured);
  });

  it.each(["sm1-a20.jsonl", "sm1-a21.jsonl"])("%s reaches each settled step window", file => {
    const rows = sm1Windows.windows.filter(row => row.file === file);
    const levelSet = levelSetOn(rows[0]!.mainTileId);
    settleAt(levelSet, positionOf(sm4CornerLookups.a21Start.position));
    for (const row of rows) {
      settleAt(levelSet, positionOf(row.position));
      expect(windowOriginOf(levelSet), row.label).toEqual(row.window);
    }
  });
});
