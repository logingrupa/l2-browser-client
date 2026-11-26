import { describe, expect, it } from "vitest";
import { createViewLevelOwnership, selectDryFogLevelTileId } from "../../src/scene/world/viewLevelOwnership";
import { db27LiveSamples, float32OfBits, hexNumber, sourcePositionOfBits } from "../support/db27Fixtures";
import { db28Movement } from "../support/db28Fixtures";

const [liveSample] = db27LiveSamples;
const liveCamera = sourcePositionOfBits(liveSample!.cameraXYZ), livePawn = sourcePositionOfBits(liveSample!.scenePawnXYZ);
const seamTiles: ReadonlySet<string> = new Set(["20_20", "20_21"]);
const inside21_20 = sourcePositionOfBits(["0x47000001", "0x47a00000", "0x00000000"]);

describe("held view levels (DB-27 controller XLevel and pawn cached level)", () => {
  it("seeds both levels from the spawn main tile, holds them while the pawn crosses, and names the unresolved pawn render level flag", () => {
    const ownership = createViewLevelOwnership();
    expect(ownership.inspection()).toEqual({ controllerLevelTileId: null, pawnLevelTileId: null, dryFogOverrideTrigger: "unported", dryFogOverrideLatched: false });
    ownership.advance(liveCamera, livePawn, seamTiles, seamTiles);
    expect([ownership.pawnRenderLevelFlagUnresolved, ownership.volumeLevelSetUnresolved]).toEqual([false, false]);
    ownership.seed("20_20");
    ownership.advance(liveCamera, liveCamera, seamTiles, seamTiles);
    expect([ownership.controllerLevelTileId, ownership.pawnLevelTileId, ownership.pawnRenderLevelFlagUnresolved]).toEqual(["20_20", "20_20", false]);
    ownership.advance(liveCamera, livePawn, seamTiles, seamTiles);
    expect([ownership.controllerLevelTileId, ownership.pawnLevelTileId, ownership.pawnRenderLevelFlagUnresolved]).toEqual(["20_20", "20_20", true]);
    ownership.advance(liveCamera, livePawn, new Set(["20_20"]), new Set(["20_20"]));
    expect(ownership.pawnRenderLevelFlagUnresolved).toBe(false);
    ownership.advance(liveCamera, null, seamTiles, seamTiles);
    expect(ownership.pawnRenderLevelFlagUnresolved).toBe(false);
  });

  it("names the unresolved volume level set only while the camera stands in another ready tile", () => {
    const ownership = createViewLevelOwnership();
    ownership.seed("20_21");
    ownership.advance(liveCamera, livePawn, seamTiles, seamTiles);
    expect([ownership.pawnRenderLevelFlagUnresolved, ownership.volumeLevelSetUnresolved]).toEqual([false, true]);
    ownership.advance(liveCamera, livePawn, new Set(["20_21"]), new Set(["20_21"]));
    expect(ownership.volumeLevelSetUnresolved).toBe(false);
    ownership.advance(null, livePawn, seamTiles, seamTiles);
    expect(ownership.volumeLevelSetUnresolved).toBe(false);
  });

  it("selects the dry fog level from the pawn's cached level with a pawn and from the controller level without one, as the live frames had no override", () => {
    expect([hexNumber(liveSample!.fogSelector.latch), hexNumber(liveSample!.fogSelector.controllerFlags)]).toEqual([0, 0]);
    expect(liveSample!.pawn.cachedLevel.name).toBe("20_21.myLevel");
    const ownership = createViewLevelOwnership();
    ownership.seed("20_21");
    ownership.advance(liveCamera, livePawn, seamTiles, seamTiles);
    expect(ownership.selectDryFogLevelTileId()).toBe("20_21");
    ownership.advance(liveCamera, null, seamTiles, seamTiles);
    expect(ownership.selectDryFogLevelTileId()).toBe("20_21");
    expect(ownership.inspection().dryFogOverrideLatched).toBe(false);
  });
});

describe("DB-28 walk across X 32768 (movement.json)", () => {
  const mainHandle = db28Movement.handles["20_20Main"], eastHandle = db28Movement.handles["21_20Attached"];
  const tileOfHandle = (handle: string) => handle === mainHandle ? "20_20" : handle === eastHandle ? "21_20" : null;
  const pawnAt = (xBits: string) => ({ x: float32OfBits(xBits), y: float32OfBits(db28Movement.yBits), z: float32OfBits(db28Movement.zBits) });
  const mainAndEast: ReadonlySet<string> = new Set(["20_20", "21_20"]), withTableOnly: ReadonlySet<string> = new Set(["20_20", "21_20", "20_21"]);

  it("holds the controller and pawn level at main 20_20 after the accepted step lands on 32768", () => {
    const { before, afterAcceptedStep } = db28Movement;
    expect(float32OfBits(afterAcceptedStep.xBits)).toBe(Math.fround(float32OfBits(before.xBits) + float32OfBits(db28Movement.deltaXBits)));
    const ownership = createViewLevelOwnership();
    ownership.seed(tileOfHandle(before.XLevel));
    ownership.advance(null, pawnAt(afterAcceptedStep.xBits), withTableOnly, mainAndEast);
    expect([ownership.controllerLevelTileId, ownership.pawnLevelTileId]).toEqual([tileOfHandle(afterAcceptedStep.XLevel), tileOfHandle(afterAcceptedStep.cache)]);
  });

  it("names the unresolved pawn render level flag while the render data cache would take the ready east tile, and not when east is unready", () => {
    const { afterRenderData, ifEastUnready } = db28Movement;
    const ownership = createViewLevelOwnership();
    ownership.seed("20_20");
    ownership.advance(null, pawnAt(afterRenderData.xBits), withTableOnly, mainAndEast);
    expect(tileOfHandle(afterRenderData.cache)).toBe("21_20");
    expect([ownership.controllerLevelTileId, ownership.pawnRenderLevelFlagUnresolved]).toEqual([tileOfHandle(afterRenderData.XLevel), true]);
    ownership.advance(null, pawnAt(ifEastUnready.xBits), withTableOnly, new Set(["20_20"]));
    expect([ownership.pawnLevelTileId, ownership.pawnRenderLevelFlagUnresolved]).toEqual([tileOfHandle(ifEastUnready.cache), false]);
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
