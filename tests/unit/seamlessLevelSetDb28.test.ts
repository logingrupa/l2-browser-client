import { describe, expect, it } from "vitest";
import { SEAMLESS_LEVEL_ANCHOR_CONSTANTS } from "../../src/scene/world/seamlessLevelAnchor";
import { createSeamlessLevelSet, SEAMLESS_LEVEL_SET_CONSTANTS } from "../../src/scene/world/seamlessLevelSet";
import { float32BitsOf, float32OfBits } from "../support/db27Fixtures";
import { db28Streaming, signedInt32OfBits } from "../support/db28Fixtures";

const terrainOf = (tileId: string) => {
  const [x, y] = db28Streaming.stockMaps.find(map => map.package === tileId)!.xyzBits;
  return { x: float32OfBits(x), y: float32OfBits(y) };
};
const pawnOf = (pawnXY: readonly [string, string]) => ({ x: float32OfBits(pawnXY[0]), y: float32OfBits(pawnXY[1]) });
const mainAt20_20 = () => createSeamlessLevelSet({ mainTileId: "20_20", mainTerrainLocation: terrainOf("20_20") });

describe("seamless level set (DB-28 Tick, AddSWLevel, CheckPurgeLevel)", () => {
  it("requests 21_20 at the east edge, attaches it after a successful load, keeps 20_20 as main and advances the anchor", () => {
    const levelSet = mainAt20_20();
    levelSet.advance(pawnOf(db28Streaming.chooserAtEdge.pawnXY));
    expect(levelSet.requestedTileIds()).toEqual(["21_20"]);
    expect(levelSet.inspection().pending).toEqual({ direction: 0x02, primaryTileId: "21_20", secondaryTileId: "21_20" });
    levelSet.tileReady("21_20", terrainOf("21_20"));
    const { main, attached, anchorAfter, phaseAfter } = db28Streaming.afterSuccessfulLoad;
    expect([levelSet.mainTileId, levelSet.attachedTileIds()]).toEqual([main, attached]);
    expect([...levelSet.admittedTileIds()]).toEqual(["20_20", "21_20"]);
    const inspection = levelSet.inspection();
    expect([float32BitsOf(inspection.anchor.x), float32BitsOf(inspection.anchor.y)]).toEqual(anchorAfter);
    expect([inspection.phase.x, inspection.phase.y]).toEqual(phaseAfter.map(signedInt32OfBits));
    expect([inspection.pending, levelSet.requestedTileIds()]).toEqual([null, []]);
    levelSet.advance(pawnOf(db28Streaming.nextIdlePass.pawnXY));
    expect([levelSet.inspection().pending, levelSet.requestedTileIds()]).toEqual([null, []]);
  });

  it("purges an attached extra only when either axis differs from its TerrainInfo by more than 35000, on both signs and axes", () => {
    expect(SEAMLESS_LEVEL_SET_CONSTANTS.purgeDistance.value).toBe(float32OfBits("0x4708b800"));
    const purgeRows = db28Streaming.purgeAndCatchupBoundaries.filter(row => row.predicate === "purge");
    expect(purgeRows).toHaveLength(8);
    for (const row of purgeRows) {
      const levelSet = mainAt20_20();
      levelSet.tileReady("20_18", pawnOf(row.terrainXY!));
      levelSet.advance(pawnOf(row.pawnXY));
      expect(levelSet.attachedTileIds(), row.pawnXY.join(",")).toEqual(row.queue ? [] : ["20_18"]);
    }
  });

  it("skips the main tile and duplicates, orders extras by squared XY distance to their terrain origins and keeps at most four", () => {
    expect(SEAMLESS_LEVEL_SET_CONSTANTS.attachedLimit.value).toBe(4);
    const levelSet = mainAt20_20();
    levelSet.advance(terrainOf("20_20"));
    const centre = terrainOf("20_20"), edge = 32768;
    levelSet.tileReady("20_20", centre);
    levelSet.tileReady("21_21", { x: centre.x + edge, y: centre.y + edge });
    levelSet.tileReady("21_20", { x: centre.x + edge, y: centre.y });
    levelSet.tileReady("21_20", { x: centre.x + edge, y: centre.y });
    levelSet.tileReady("19_19", { x: centre.x - edge, y: centre.y - edge });
    levelSet.tileReady("20_19", { x: centre.x, y: centre.y - edge + 1 });
    expect(levelSet.attachedTileIds()).toEqual(["20_19", "21_20", "21_21", "19_19"]);
    levelSet.tileReady("19_20", { x: centre.x - edge + 2, y: centre.y });
    expect(levelSet.attachedTileIds()).toEqual(["19_20", "20_19", "21_20", "21_21"]);
    expect(levelSet.mainTileId).toBe("20_20");
  });

  it("clears a request whose tile failed as the AdjustTerrain abort does, keeps the anchor and the gap, and takes the next axis slide the pawn reaches (SM-2 R9, q9)", () => {
    const levelSet = mainAt20_20();
    const centre = terrainOf("20_20"), edge = 32768, anchorStep = SEAMLESS_LEVEL_ANCHOR_CONSTANTS.anchorStep.value;
    const pastEastStepLine = pawnOf(db28Streaming.chooserAtEdge.pawnXY);
    levelSet.advance(pastEastStepLine);
    levelSet.tileFailed("21_20");
    const failedRevision = levelSet.revision();
    levelSet.advance(pastEastStepLine);
    expect(levelSet.revision()).toBeGreaterThan(failedRevision);
    expect(levelSet.inspection()).toMatchObject({ attachedTileIds: [], anchor: centre, pending: null,
      gaps: ["seamless-level-load-failure-unresolved:21_20"] });
    const abortedRevision = levelSet.revision();
    levelSet.advance(pastEastStepLine);
    expect([levelSet.revision(), levelSet.inspection().pending]).toEqual([abortedRevision, null]);
    levelSet.advance({ x: centre.x, y: centre.y + anchorStep + 1 });
    expect(levelSet.inspection().pending).toEqual({ direction: 0x20, primaryTileId: "20_21", secondaryTileId: "20_21" });
    levelSet.tileReady("20_21", { x: centre.x, y: centre.y + edge });
    expect(levelSet.anchor()).toEqual({ x: centre.x, y: centre.y + anchorStep });
    expect(levelSet.inspection().gaps).toEqual(["seamless-level-load-failure-unresolved:21_20"]);
  });

  it("moves its revision only when a request, an attach, a settled anchor or a purge changes, so an idle frame reads nothing new", () => {
    const levelSet = mainAt20_20();
    const revisionAfter = (step: () => void) => { step(); return levelSet.revision(); };
    const idle = levelSet.revision();
    expect(revisionAfter(() => levelSet.advance(terrainOf("20_20")))).toBe(idle);
    const requested = revisionAfter(() => levelSet.advance(pawnOf(db28Streaming.chooserAtEdge.pawnXY)));
    expect(requested).toBeGreaterThan(idle);
    expect(revisionAfter(() => levelSet.advance(pawnOf(db28Streaming.chooserAtEdge.pawnXY)))).toBe(requested);
    expect(revisionAfter(() => levelSet.tileFailed("21_20"))).toBe(requested);
    const attached = revisionAfter(() => levelSet.tileReady("21_20", terrainOf("21_20")));
    expect(attached).toBeGreaterThan(requested);
    expect(revisionAfter(() => levelSet.tileReady("21_20", terrainOf("21_20")))).toBe(attached);
    const centre = terrainOf("20_20");
    expect(revisionAfter(() => levelSet.advance({ x: centre.x - 2500, y: centre.y }))).toBeGreaterThan(attached);
    expect(levelSet.attachedTileIds()).toEqual([]);
  });

  it("asks for the pawn tile plus both axis steps and the diagonal once the pawn is past the margin on both axes", () => {
    const levelSet = mainAt20_20();
    const centre = terrainOf("20_20");
    levelSet.advance({ x: centre.x + 14849, y: centre.y + 14849 });
    expect(levelSet.requestedTileIds()).toEqual(["20_21", "21_20", "21_21"]);
  });

  it("keeps the old window and clears the request on a two-axis slide whose corner tile is missing instead of the native AdjustTerrain corner stall, so another axis can slide (SM-2 R8, q8)", () => {
    const centre = terrainOf("20_20"), edge = 32768, anchorStep = SEAMLESS_LEVEL_ANCHOR_CONSTANTS.anchorStep.value;
    const afterYSlideRequest = (pawnY: number) => {
      const levelSet = mainAt20_20();
      levelSet.advance({ x: centre.x + anchorStep + 1, y: centre.y });
      levelSet.tileReady("21_20", { x: centre.x + edge, y: centre.y });
      expect([levelSet.anchor(), levelSet.inspection().phase.x]).toEqual([{ x: centre.x + anchorStep, y: centre.y }, -1]);
      levelSet.advance({ x: centre.x + anchorStep, y: pawnY });
      expect(levelSet.inspection().pending).toEqual({ direction: 0x20, primaryTileId: "20_21", secondaryTileId: "21_21" });
      levelSet.tileReady("20_21", { x: centre.x, y: centre.y + edge });
      levelSet.tileReady("21_21", { x: centre.x + edge, y: centre.y + edge });
      return levelSet;
    };
    const withCorner = afterYSlideRequest(centre.y + anchorStep + 1);
    expect(withCorner.anchor()).toEqual({ x: centre.x + anchorStep, y: centre.y + anchorStep });
    const cornerPurged = afterYSlideRequest(centre.y + SEAMLESS_LEVEL_SET_CONSTANTS.purgeDistance.value + 1);
    expect(cornerPurged.attachedTileIds()).not.toContain("21_20");
    expect(cornerPurged.anchor()).toEqual({ x: centre.x + anchorStep, y: centre.y });
    expect(cornerPurged.inspection().pending).toBeNull();
    expect(cornerPurged.requestedTileIds()).not.toContain("20_21");
    expect(cornerPurged.requestedTileIds()).not.toContain("21_21");
    const abortedRevision = cornerPurged.revision();
    cornerPurged.advance({ x: centre.x + anchorStep, y: centre.y + SEAMLESS_LEVEL_SET_CONSTANTS.purgeDistance.value + 1 });
    expect([cornerPurged.revision(), cornerPurged.anchor(), cornerPurged.inspection().pending]).toEqual([abortedRevision, { x: centre.x + anchorStep, y: centre.y }, null]);
    const westOfStepLine = { x: centre.x - 1, y: centre.y + SEAMLESS_LEVEL_SET_CONSTANTS.purgeDistance.value + 1 };
    cornerPurged.advance(westOfStepLine);
    expect(cornerPurged.anchor()).toEqual({ x: centre.x, y: centre.y });
    cornerPurged.advance(westOfStepLine);
    expect(cornerPurged.anchor()).toEqual({ x: centre.x, y: centre.y + anchorStep });
  });
});
