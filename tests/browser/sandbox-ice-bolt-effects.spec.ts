import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { frameSecondsCap } from "../../src/runtime/frameSecondsCap";
import { magicProcessDueTestSource, transitionWindowOfTheTickThatStartsPastTheDue } from "../support/magicProcessDueTickWindow";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { castAndCaptureHeldFrames, pngBytesOf, type CapturedCastFrame, type CastSliceStart } from "./support/castFrameCapture";
import {
  castWaitsOnUnservedFlyingTime, expectUnservedFlyingTimeGapOfFirstCast, openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout,
  servedGreaterMusverenEntityId, servedHitOffsetAgentOfSkill, withContext,
} from "./support/sandboxCastPicker";
import { expectedIceBoltTimingAtServedCastSpeed } from "./support/servedIceBoltCastTiming";
import { locateEffectCastingEffectScaleUnresolvedGap, locateEffectOriginZUnresolvedGap, locateEffectPawnPitchRollUnheldGap, locateEffectServedOriginZRoundedGap, locateEffectProjectileBranchUnportedGap, locateEffectShotPendingGateUnverifiedGap, locateEffectSizeScaleRadiusUnresolvedGap, skillEffectShotAssociatedTargetsUnportedGap } from "../../src/effects/locateEffectGapNames";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const castingActorObject = "lineageeffect.el_ice_bolt_ca";
const shotActorObject = "lineageeffect.el_ice_bolt_ta";
const verifiedCastingLifeShotTimeOffsetSeconds = 0.2;
const f32Digits = 6;
const f32RoundingSeconds = 0.5 * 10 ** -f32Digits;
const castingMomentSeconds = 1.5;
const shotMomentSeconds = 3;
const unresolvedIceTextureReason = "effect-primitive-texture-unresolved:unproved-or-different-image-route";
const servedFighterClassMesh = "Fighter.MFighter_m000_f";
const castingActorGaps = [locateEffectCastingEffectScaleUnresolvedGap, locateEffectSizeScaleRadiusUnresolvedGap, locateEffectServedOriginZRoundedGap];
const shotActorGaps = [locateEffectShotPendingGateUnverifiedGap, skillEffectShotAssociatedTargetsUnportedGap];
const targetedCastAbsentGaps = [locateEffectProjectileBranchUnportedGap, locateEffectPawnPitchRollUnheldGap];

const iceBoltSkill = { skillId: 1184, level: 1 } as const;

function iceBoltAt(targetId: string) {
  return { type: "cast-skill", ...iceBoltSkill, targetId } as const;
}

async function latestIceBoltCast(page: Page) {
  return page.evaluate(() => {
    const effects = window.__nativeSlice!.snapshot().skillCast?.effects;
    return effects !== undefined && "lastCast" in effects ? effects.lastCast : null;
  });
}

function expectSliceZeroAtTheFirstTickEndAndEachLaterSliceInTheTickThatStartsPastItsDueAndTheEarlierSliceStart(sliceStarts: readonly CastSliceStart[],
  aniDuesSeconds: readonly number[]) {
  expect(sliceStarts.map(start => start.slice)).toEqual(aniDuesSeconds.map((_, index) => index));
  const [sliceZeroStart, ...laterSliceStarts] = sliceStarts;
  expect(sliceZeroStart!.atSeconds).toBeGreaterThan(0);
  expect(sliceZeroStart!.atSeconds).toBeLessThanOrEqual(frameSecondsCap);
  let earlierSliceStartSeconds = sliceZeroStart!.atSeconds;
  for (const { slice, atSeconds } of laterSliceStarts) {
    const window = transitionWindowOfTheTickThatStartsPastTheDue(Math.max(aniDuesSeconds[slice - 1]!, earlierSliceStartSeconds), 0, frameSecondsCap);
    expect(atSeconds).toBeGreaterThan(window.afterSeconds);
    expect(atSeconds).toBeLessThanOrEqual(window.atMostSeconds);
    earlierSliceStartSeconds = atSeconds;
  }
}

function drawnActorFrame(frame: CapturedCastFrame, actorObject: string) {
  return frame.effectActors.find(actor => actor.actorObject === actorObject) ?? null;
}

test.describe("Ice Bolt LocateEffect stages in the sandbox from the shared native store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "run without NATIVE_STORE_ROOT so /l2 serves the shared store that holds skill 1184 level 1");
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  for (const [label, contextOptions, viewportName] of [
    ["1440 x 900", { viewport: desktopViewport }, "1440x900"],
    ["932 x 430 on a landscape touch phone", landscapePhone, "932x430"],
  ] as const) {
    test(`resolves 1184:1, draws el_ice_bolt_ca on the caster before the shot and el_ice_bolt_ta on the Greater Musveren after it, with slice 0 started at the first tick end and each later slice in the tick that starts past its due and after the earlier slice start (${magicProcessDueTestSource}, RW-7 q10), and lists the named gaps, or names the agent FlyingTime the store does not serve, at ${label}`,
      async ({ browser }) => {
        test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 4);
        await withContext(browser, contextOptions, async page => {
          const pageErrors = await openSandboxTab(page);
          const greaterMusverenEntityId = await servedGreaterMusverenEntityId(page);
          const servedAgent = await servedHitOffsetAgentOfSkill(page, iceBoltSkill.skillId, iceBoltSkill.level);
          if (castWaitsOnUnservedFlyingTime(servedAgent)) {
            await page.evaluate(command => window.__nativeSlice!.dispatch(command), iceBoltAt(greaterMusverenEntityId));
            await expectUnservedFlyingTimeGapOfFirstCast(page, servedAgent);
            expect(pageErrors).toEqual([]);
            return;
          }
          const [castingFrame, shotFrame] = await castAndCaptureHeldFrames(page, iceBoltAt(greaterMusverenEntityId), [
            { kind: "cast-seconds", castSeconds: castingMomentSeconds, drawnActorObject: castingActorObject },
            { kind: "cast-seconds", castSeconds: shotMomentSeconds, drawnActorObject: shotActorObject },
          ]);
          writeFileSync(resolve(evidenceDirectory, `sandbox-cast-1184-1-casting-${viewportName}.png`), pngBytesOf(castingFrame!));
          writeFileSync(resolve(evidenceDirectory, `sandbox-cast-1184-1-shot-${viewportName}.png`), pngBytesOf(shotFrame!));
          expect(castingFrame!.shotTransitionCastSeconds).toBeNull();
          expect(drawnActorFrame(castingFrame!, castingActorObject)?.pixelsDrawnByActor).toBeGreaterThan(0);
          expect(drawnActorFrame(castingFrame!, shotActorObject)).toBeNull();
          const { shotTimeSeconds: expectedShotTimeSeconds, aniDuesSeconds } = await expectedIceBoltTimingAtServedCastSpeed(page, servedAgent);
          expectSliceZeroAtTheFirstTickEndAndEachLaterSliceInTheTickThatStartsPastItsDueAndTheEarlierSliceStart(shotFrame!.sliceStarts, aniDuesSeconds);
          const shotPastNotifyCastSeconds = shotFrame!.shotPastNotifyCastSeconds!;
          const shotNotifyCastSeconds = shotFrame!.shotTransitionCastSeconds! - shotPastNotifyCastSeconds;
          expect(shotPastNotifyCastSeconds).toBeGreaterThanOrEqual(0);
          expect(shotPastNotifyCastSeconds).toBeLessThanOrEqual(frameSecondsCap);
          const shotSliceStart = shotFrame!.sliceStarts.filter(start => start.atSeconds <= shotFrame!.shotTransitionCastSeconds!).at(-1)!;
          const shotNotifyPastShotSliceStartSeconds = expectedShotTimeSeconds - aniDuesSeconds[shotSliceStart.slice - 1]!;
          expect(Math.abs(shotNotifyCastSeconds - (shotSliceStart.atSeconds + shotNotifyPastShotSliceStartSeconds))).toBeLessThanOrEqual(f32RoundingSeconds);
          expect(drawnActorFrame(shotFrame!, shotActorObject)?.pixelsDrawnByActor).toBeGreaterThan(0);
          const castNote = page.getByTestId("sandbox-skill-cast-note");
          await expect(castNote).toHaveText(/^skill:1184:1 converted, local-player at /, { timeout: sandboxCastNoteTimeout });
          await expect(castNote).toContainText(`${shotActorObject}.MeshEmitter3 (${unresolvedIceTextureReason})`);
          await expect(castNote).toContainText(`${shotActorObject}.MeshEmitter6 (${unresolvedIceTextureReason})`);
          await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-1184-1-note-${viewportName}.png`) });
          const lastCast = await latestIceBoltCast(page);
          expect(lastCast).toMatchObject({ skill: "1184:1", unplaced: [] });
          const casting = lastCast!.actors.find(actor => actor.actorObject === castingActorObject)!;
          const shot = lastCast!.actors.find(actor => actor.actorObject === shotActorObject)!;
          expect(casting).toMatchObject({ stage: "init", failure: null, attachBone: null, lifeSpan: null, adjustLife: { status: "adjusted" } });
          expect(casting.adjustLife.status === "adjusted" ? casting.adjustLife.lifeSeconds : null)
            .toBeCloseTo(expectedShotTimeSeconds + verifiedCastingLifeShotTimeOffsetSeconds, f32Digits);
          expect(casting.gaps).toEqual(expect.arrayContaining(castingActorGaps));
          expect(shot).toMatchObject({ stage: "shot", failure: null, attachBone: null });
          expect(shot.gaps).toEqual(expect.arrayContaining(shotActorGaps));
          expect([...casting.gaps, ...shot.gaps].filter(gap => targetedCastAbsentGaps.includes(gap))).toEqual([]);
          expect(casting.gaps).not.toContain(locateEffectOriginZUnresolvedGap(servedFighterClassMesh));
          expect(pageErrors).toEqual([]);
        });
      });
  }
});
