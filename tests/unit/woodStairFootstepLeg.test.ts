import { describe, expect, it } from "vitest";
import { turnRunAndWalkTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import { frameSecondsCap } from "../../src/runtime/frameSecondsCap";
import { ACIS_HUMAN_FIGHTER_SPEED } from "../../src/world/NativeSliceAdapter";
import { footstepRowsAddedSince, horizontalLegSeconds, woodStairLegFromServedWestEdgeToCaptureRow38 } from "../browser/support/woodStairFootstepLeg";

const walkClipSeconds = 12 / 15;
const walkNotify716NormalizedTime = 0.2083333283662796;
const firstWalkNotifyMovingSeconds = turnRunAndWalkTweenSeconds + walkNotify716NormalizedTime * walkClipSeconds;
const cappedFramesToFirstWalkNotify = Math.ceil(firstWalkNotifyMovingSeconds / frameSecondsCap);
const fastestServedGroundUnitsPerSecond = ACIS_HUMAN_FIGHTER_SPEED.runUnitsPerSecond * ACIS_HUMAN_FIGHTER_SPEED.moveMultiplier;
const captureRows37And38 = { start: { x: 11070.576171875, y: 95368, z: -3059 }, end: { x: 11091.162109375, y: 95368, z: -3059.999267578125 } };

describe("wood stair footstep leg", () => {
  it("ends the capture rows 37 to 38 run before the first walk notify after the 0.1 s run and walk tween", () => {
    expect(cappedFramesToFirstWalkNotify).toBe(3);
    expect(horizontalLegSeconds(captureRows37And38, fastestServedGroundUnitsPerSecond)).toBeLessThan(firstWalkNotifyMovingSeconds);
  });

  it("runs the served wood stair top long enough for the first walk notify on capped animation frames", () => {
    expect(horizontalLegSeconds(woodStairLegFromServedWestEdgeToCaptureRow38, fastestServedGroundUnitsPerSecond))
      .toBeGreaterThan(cappedFramesToFirstWalkNotify * frameSecondsCap);
  });
});

describe("footstep rows added during a leg", () => {
  const openingClickRow = { base: "LevelInfo", gaitSource: "clip", observed: 0.2 };
  const woodRow = { base: "interlude:20_20.StaticMeshActor1910", gaitSource: "movement-state", observed: 0.2 };

  it("drops the opening click row recorded before the leg", () => {
    expect(footstepRowsAddedSince([openingClickRow], [openingClickRow, woodRow])).toEqual([woodRow]);
  });

  it("returns no rows when the leg added none", () => {
    expect(footstepRowsAddedSince([openingClickRow, woodRow], [openingClickRow, woodRow])).toEqual([]);
  });

  it("returns every row when nothing preceded the leg or the bounded list shifted the marker out", () => {
    expect(footstepRowsAddedSince([], [woodRow])).toEqual([woodRow]);
    expect(footstepRowsAddedSince([openingClickRow], [woodRow, woodRow])).toEqual([woodRow, woodRow]);
  });
});
