import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  locateEffectCastingEffectScaleUnresolvedGap, locateEffectPawnPitchRollUnheldGap, locateEffectShotPendingGateUnverifiedGap, locateEffectSizeScaleRadiusUnresolvedGap,
  locateEffectTrailFollowUnportedGap, skillEffectShotAssociatedTargetsUnportedGap,
} from "../../src/effects/locateEffectSpawns";
import { locateEffectOriginZUnresolvedGap } from "../../src/effects/skillEffectActorPoses";
import { locateEffectProjectileBranchUnportedGap } from "../../src/effects/skillEffectPlacements";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { castAndCaptureHeldFrames, pngBytesOf, type CapturedCastFrame } from "./support/castFrameCapture";
import { openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout, servedGreaterMusverenEntityId, withContext } from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const castingActorObject = "lineageeffect.el_ice_bolt_ca";
const shotActorObject = "lineageeffect.el_ice_bolt_ta";
const verifiedIceBoltShotTimeSeconds = 2.84660983;
const verifiedCastingLifeShotTimeOffsetSeconds = 0.2;
const f32Digits = 6;
const f32RoundingSeconds = 0.5 * 10 ** -f32Digits;
const harnessLongestFrameStepSeconds = 0.1;
const castingMomentSeconds = 1.5;
const shotMomentSeconds = 3;
const unresolvedIceTextureReason = "effect-primitive-texture-unresolved:unproved-or-different-image-route";
const servedFighterClassMesh = "Fighter.MFighter_m000_f";
const castingActorGaps = [locateEffectTrailFollowUnportedGap, locateEffectCastingEffectScaleUnresolvedGap, locateEffectSizeScaleRadiusUnresolvedGap,
  locateEffectOriginZUnresolvedGap(servedFighterClassMesh)];
const shotActorGaps = [locateEffectTrailFollowUnportedGap, locateEffectShotPendingGateUnverifiedGap, skillEffectShotAssociatedTargetsUnportedGap];
const targetedCastAbsentGaps = [locateEffectProjectileBranchUnportedGap, locateEffectPawnPitchRollUnheldGap];

function iceBoltAt(targetId: string) {
  return { type: "cast-skill", skillId: 1184, level: 1, targetId } as const;
}

async function latestIceBoltCast(page: Page) {
  return page.evaluate(() => {
    const effects = window.__nativeSlice!.snapshot().skillCast?.effects;
    return effects !== undefined && "lastCast" in effects ? effects.lastCast : null;
  });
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
    test(`resolves 1184:1, draws el_ice_bolt_ca on the caster before the shot and el_ice_bolt_ta on the Greater Musveren after it, and lists the named gaps at ${label}`,
      async ({ browser }) => {
        test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 4);
        await withContext(browser, contextOptions, async page => {
          const pageErrors = await openSandboxTab(page);
          const greaterMusverenEntityId = await servedGreaterMusverenEntityId(page);
          const [castingFrame, shotFrame] = await castAndCaptureHeldFrames(page, iceBoltAt(greaterMusverenEntityId), [
            { kind: "cast-seconds", castSeconds: castingMomentSeconds, drawnActorObject: castingActorObject },
            { kind: "cast-seconds", castSeconds: shotMomentSeconds, drawnActorObject: shotActorObject },
          ]);
          writeFileSync(resolve(evidenceDirectory, `sandbox-cast-1184-1-casting-${viewportName}.png`), pngBytesOf(castingFrame!));
          writeFileSync(resolve(evidenceDirectory, `sandbox-cast-1184-1-shot-${viewportName}.png`), pngBytesOf(shotFrame!));
          expect(castingFrame!.shotTransitionCastSeconds).toBeNull();
          expect(drawnActorFrame(castingFrame!, castingActorObject)?.pixelsDrawnByActor).toBeGreaterThan(0);
          expect(drawnActorFrame(castingFrame!, shotActorObject)).toBeNull();
          const shotPastNotifyCastSeconds = shotFrame!.shotPastNotifyCastSeconds!;
          const shotNotifyCastSeconds = shotFrame!.shotTransitionCastSeconds! - shotPastNotifyCastSeconds;
          expect(shotPastNotifyCastSeconds).toBeGreaterThanOrEqual(0);
          expect(shotPastNotifyCastSeconds).toBeLessThanOrEqual(harnessLongestFrameStepSeconds);
          expect(shotNotifyCastSeconds).toBeGreaterThanOrEqual(verifiedIceBoltShotTimeSeconds - f32RoundingSeconds);
          expect(shotNotifyCastSeconds).toBeLessThanOrEqual(verifiedIceBoltShotTimeSeconds + harnessLongestFrameStepSeconds);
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
            .toBeCloseTo(verifiedIceBoltShotTimeSeconds + verifiedCastingLifeShotTimeOffsetSeconds, f32Digits);
          expect(casting.gaps).toEqual(expect.arrayContaining(castingActorGaps));
          expect(shot).toMatchObject({ stage: "shot", failure: null, attachBone: null });
          expect(shot.gaps).toEqual(expect.arrayContaining(shotActorGaps));
          expect([...casting.gaps, ...shot.gaps].filter(gap => targetedCastAbsentGaps.includes(gap))).toEqual([]);
          expect(pageErrors).toEqual([]);
        });
      });
  }
});
