import { describe, expect, it } from "vitest";
import { createViewLevelOwnership, selectDryFogLevelTileId } from "../../src/scene/world/viewLevelOwnership";
import { db27LiveSamples, hexNumber, sourcePositionOfBits } from "../support/db27Fixtures";

const [liveSample] = db27LiveSamples;
const liveCamera = sourcePositionOfBits(liveSample!.cameraXYZ), livePawn = sourcePositionOfBits(liveSample!.scenePawnXYZ);
const seamTiles: ReadonlySet<string> = new Set(["20_20", "20_21"]);
const inside21_20 = sourcePositionOfBits(["0x47000001", "0x47a00000", "0x00000000"]);

describe("held view levels (DB-27 controller XLevel and pawn cached level)", () => {
  it("seeds both levels from the spawn main tile, holds them while the pawn crosses, and names the unported switch", () => {
    const ownership = createViewLevelOwnership();
    expect(ownership.inspection()).toEqual({ controllerLevelTileId: null, pawnLevelTileId: null, dryFogOverrideTrigger: "unported", dryFogOverrideLatched: false });
    ownership.advance(liveCamera, livePawn, seamTiles);
    expect([ownership.levelSwitchUnported, ownership.volumeLevelSetUnresolved]).toEqual([false, false]);
    ownership.seed("20_20");
    ownership.advance(liveCamera, liveCamera, seamTiles);
    expect([ownership.controllerLevelTileId, ownership.pawnLevelTileId, ownership.levelSwitchUnported]).toEqual(["20_20", "20_20", false]);
    ownership.advance(liveCamera, livePawn, seamTiles);
    expect([ownership.controllerLevelTileId, ownership.pawnLevelTileId, ownership.levelSwitchUnported]).toEqual(["20_20", "20_20", true]);
    ownership.advance(liveCamera, livePawn, new Set(["20_20"]));
    expect(ownership.levelSwitchUnported).toBe(false);
    ownership.advance(liveCamera, null, seamTiles);
    expect(ownership.levelSwitchUnported).toBe(false);
  });

  it("names the unresolved volume level set only while the camera stands in another ready tile", () => {
    const ownership = createViewLevelOwnership();
    ownership.seed("20_21");
    ownership.advance(liveCamera, livePawn, seamTiles);
    expect([ownership.levelSwitchUnported, ownership.volumeLevelSetUnresolved]).toEqual([false, true]);
    ownership.advance(liveCamera, livePawn, new Set(["20_21"]));
    expect(ownership.volumeLevelSetUnresolved).toBe(false);
    ownership.advance(null, livePawn, seamTiles);
    expect(ownership.volumeLevelSetUnresolved).toBe(false);
  });

  it("selects the dry fog level from the pawn's cached level with a pawn and from the controller level without one, as the live frames had no override", () => {
    expect([hexNumber(liveSample!.fogSelector.latch), hexNumber(liveSample!.fogSelector.controllerFlags)]).toEqual([0, 0]);
    expect(liveSample!.pawn.cachedLevel.name).toBe("20_21.myLevel");
    const ownership = createViewLevelOwnership();
    ownership.seed("20_21");
    ownership.advance(liveCamera, livePawn, seamTiles);
    expect(ownership.selectDryFogLevelTileId()).toBe("20_21");
    ownership.advance(liveCamera, null, seamTiles);
    expect(ownership.selectDryFogLevelTileId()).toBe("20_21");
    expect(ownership.inspection().dryFogOverrideLatched).toBe(false);
  });
});

describe("dry fog selector override 0x1065ef41", () => {
  it("reads the seamless table at the controller location without a readiness test once latched, misses to the controller level, and keeps the latch", () => {
    const latch = { latched: true };
    expect(selectDryFogLevelTileId(latch, false, liveCamera, seamTiles, "20_21", "20_21")).toBe("20_20");
    expect(selectDryFogLevelTileId(latch, false, inside21_20, seamTiles, "20_21", "20_21")).toBe("20_21");
    expect(latch.latched).toBe(true);
  });

  it("sets the latch from the controller flag and otherwise takes the pawn level, then the controller level", () => {
    const latch = { latched: false };
    expect(selectDryFogLevelTileId(latch, false, liveCamera, seamTiles, "20_21", "20_20")).toBe("20_21");
    expect(selectDryFogLevelTileId(latch, false, liveCamera, seamTiles, null, "20_20")).toBe("20_20");
    expect(latch.latched).toBe(false);
    expect(selectDryFogLevelTileId(latch, true, liveCamera, seamTiles, "20_21", "20_21")).toBe("20_20");
    expect(latch.latched).toBe(true);
  });
});
