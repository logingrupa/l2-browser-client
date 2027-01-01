import { describe, expect, it } from "vitest";
import { tweenZeroStartPosition } from "../../src/assets/package/nativeClipStart";
import { castTickEndOfTheFirstAttackShotAfterTheLaterSliceStart } from "../browser/support/servedIceBoltCastTiming";
import { servedMFighterCastClip } from "./support/servedMFighterCastClipsFixture";

const magicThrowClip = servedMFighterCastClip("MagicThrow_MFighter");
const attackShotNormalizedTime = magicThrowClip.events[0]!.normalizedTime;
const servedIceBoltPlayRateAtCastSpeedRate0639 = 0.8847352862358093;
const desktopMagicThrowSliceStartSeconds = 2.399900000095368;
const replayTickSeconds = 1 / 60;
const crossingMarginSeconds = 1e-4;

function castSecondsPastTheSliceStartAtClipPosition(clipPosition: number): number {
  return (attackShotNormalizedTime - clipPosition) * magicThrowClip.durationSeconds / servedIceBoltPlayRateAtCastSpeedRate0639;
}

function tickEndsUpTo(lastTickEndSeconds: number): number[] {
  const tickEnds: number[] = [desktopMagicThrowSliceStartSeconds];
  while (tickEnds.at(-1)! + replayTickSeconds < lastTickEndSeconds) tickEnds.push(tickEnds.at(-1)! + replayTickSeconds);
  return [...tickEnds, lastTickEndSeconds];
}

describe("the Ice Bolt shot tick replayed from the later slice start", () => {
  const crossingFromTheOneShotStartSeconds = desktopMagicThrowSliceStartSeconds + castSecondsPastTheSliceStartAtClipPosition(tweenZeroStartPosition("once"));
  const crossingFromZeroSeconds = desktopMagicThrowSliceStartSeconds + castSecondsPastTheSliceStartAtClipPosition(0);

  it("fires the AttackShot in the tick that crosses it from the one-shot start position 0.001, before the crossing a clip started at 0 would reach", () => {
    const shotTickEndSeconds = crossingFromTheOneShotStartSeconds + crossingMarginSeconds;
    expect(shotTickEndSeconds).toBeLessThan(crossingFromZeroSeconds);
    const tickEnds = [...tickEndsUpTo(crossingFromTheOneShotStartSeconds - crossingMarginSeconds), shotTickEndSeconds, shotTickEndSeconds + replayTickSeconds];
    expect(castTickEndOfTheFirstAttackShotAfterTheLaterSliceStart(magicThrowClip, servedIceBoltPlayRateAtCastSpeedRate0639, desktopMagicThrowSliceStartSeconds,
      tickEnds)).toBe(shotTickEndSeconds);
  });

  it("finds no shot while every tick after the slice start ends before the crossing", () => {
    const tickEnds = tickEndsUpTo(crossingFromTheOneShotStartSeconds - crossingMarginSeconds);
    expect(castTickEndOfTheFirstAttackShotAfterTheLaterSliceStart(magicThrowClip, servedIceBoltPlayRateAtCastSpeedRate0639, desktopMagicThrowSliceStartSeconds,
      tickEnds)).toBeNull();
  });
});
