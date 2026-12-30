import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { skillCastHitOffsetOf, type SkillCastHitOffsetAgent } from "../../src/animation/skillCastHitOffset";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import {
  castWaitsOnUnservedFlyingTime, expectUnservedFlyingTimeGapOfFirstCast, openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout,
  servedGreaterMusverenEntityId, servedHitOffsetAgentOfSkill, servedSkillSoundRowCarriesJoin, servedSkillSoundSelectionStagesNumeric,
  skipUnlessSharedOrIntegrationStore, withContext,
} from "./support/sandboxCastPicker";
import { expectedIceBoltTimingAtServedCastSpeed, servedSkillgrpIceBoltMagicType } from "./support/servedIceBoltCastTiming";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const servedBareHandedSliceClips = ["CastMid_MFighter", "CastEnd_MFighter", "MagicThrow_MFighter"];
const servedBareHandedWaitClip = "Wait_Hand_MFighter";
const verifiedIceBoltHitOffsetSeconds = Math.fround(0.15);
const iceBoltTimingUnverifiedAtServedHitOffsetGap = "sandbox-ice-bolt-timing-unverified-at-served-hit-offset";
const f32Digits = 6;
const servedIceBoltSoundRowKey = "actor-sounds:skill-sound-row:331";
const liveIceBoltMainMembers = [{ stage: 1, sound: "ice_bolt_cast" }, { stage: 2, sound: "ice_bolt_shot" }];
const liveMainMemberVolumeByte = 250;
const liveMainMemberRadius = 40;
const liveIceBoltVoiceMembers = [{ stage: 1, role: "cast", sound: "M_HFighter_Element", radius: 50 }, { stage: 2, role: "shot", sound: "M_HFighter_Throw", radius: 50 }];
const servedMFighterCasterMeshType = 0;
const soundLeafOf = (reference: string) => reference.split(".").at(-1)!.toLowerCase();
const iceBoltSkill = { skillId: 1184, level: 1 };

function hitOffsetSecondsOfServedAgent(servedAgent: SkillCastHitOffsetAgent): number {
  const hitOffset = skillCastHitOffsetOf(servedSkillgrpIceBoltMagicType, servedAgent);
  if (hitOffset.status !== "resolved") throw new Error(hitOffset.reason);
  return hitOffset.hitOffsetSeconds;
}

async function iceBoltScheduleOfFirstCast(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const animation = window.__nativeSlice?.snapshot().skillCast?.animation;
    return animation?.casts === 1 && animation.schedule !== null;
  }), { timeout: sandboxCastNoteTimeout }).toBe(true);
  return page.evaluate(() => window.__nativeSlice!.snapshot().skillCast!.animation);
}

async function transitionsOnceEnded(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const schedule = window.__nativeSlice!.snapshot().skillCast!.animation.schedule;
    return schedule?.status === "scheduled" && schedule.transitions.some(transition => transition.kind === "ended");
  }), { timeout: sandboxCastNoteTimeout }).toBe(true);
  return page.evaluate(() => {
    const schedule = window.__nativeSlice!.snapshot().skillCast!.animation.schedule;
    if (schedule?.status !== "scheduled") throw new Error("Ice Bolt lost its schedule.");
    return schedule.transitions.map(transition => transition.kind === "slice" ? `slice:${transition.clip}`
      : transition.kind === "ended" ? `ended:${transition.reason}` : transition.kind === "shot" ? `shot:${transition.pending}` : transition.kind);
  });
}

test.describe("Ice Bolt cast animation in the sandbox from the shared native store", () => {
  skipUnlessSharedOrIntegrationStore("skill 1184 level 1");
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  for (const [label, contextOptions, viewportName] of [
    ["1440 x 900", { viewport: desktopViewport }, "1440x900"],
    ["932 x 430 on a landscape touch phone", landscapePhone, "932x430"],
  ] as const) {
    test(`schedules the bare-handed CastMid, looped CastEnd and MagicThrow slices of 1184:1 at the Greater Musveren, paced as RW-8 q3 at B 1 or by the RW-7 q2 rule at the served B, and returns to the wait clip, or names the agent FlyingTime the store does not serve, at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, contextOptions, async page => {
        const pageErrors = await openSandboxTab(page);
        const servedAgent = await servedHitOffsetAgentOfSkill(page, iceBoltSkill.skillId, iceBoltSkill.level);
        const greaterMusverenEntityId = await servedGreaterMusverenEntityId(page);
        await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 1184, level: 1, targetId }), greaterMusverenEntityId);
        if (castWaitsOnUnservedFlyingTime(servedAgent)) {
          await expectUnservedFlyingTimeGapOfFirstCast(page, servedAgent);
          expect(pageErrors).toEqual([]);
          return;
        }
        const animation = await iceBoltScheduleOfFirstCast(page);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-1184-1-${viewportName}.png`) });
        expect(animation).toMatchObject({ skill: "1184:1", token: "f", played: 1, selection: { status: "selected", weaponTypeName: "WT_HAND", flexibleSlice: 1 } });
        const schedule = animation.schedule;
        if (schedule?.status !== "scheduled") throw new Error(`Ice Bolt was not scheduled: ${schedule?.reason ?? "no schedule"}`);
        expect(schedule.slices.map(slice => [slice.clip, slice.loop])).toEqual([[servedBareHandedSliceClips[0], false], [servedBareHandedSliceClips[1], true],
          [servedBareHandedSliceClips[2], false]]);
        expect(schedule).toMatchObject({ flexibleSlice: 1, shotSlice: 2 });
        const servedHitOffsetSeconds = hitOffsetSecondsOfServedAgent(servedAgent);
        expect(schedule.hitOffsetSeconds).toBeCloseTo(servedHitOffsetSeconds, f32Digits);
        if (servedHitOffsetSeconds !== verifiedIceBoltHitOffsetSeconds) {
          throw new Error(`${iceBoltTimingUnverifiedAtServedHitOffsetGap}:served ${servedHitOffsetSeconds} verified ${verifiedIceBoltHitOffsetSeconds}`);
        }
        const expectedTiming = await expectedIceBoltTimingAtServedCastSpeed(page, servedAgent);
        expect(schedule.castSpeedRate).toBe(expectedTiming.castSpeedRate);
        expect(schedule.magicSpeed).toBeCloseTo(expectedTiming.magicSpeed, f32Digits);
        expect(schedule.tweenSeconds).toBeCloseTo(expectedTiming.tweenSeconds, f32Digits);
        expect(schedule.aniDuesSeconds).toHaveLength(expectedTiming.aniDuesSeconds.length);
        schedule.aniDuesSeconds.forEach((dueSeconds, index) => expect(dueSeconds).toBeCloseTo(expectedTiming.aniDuesSeconds[index]!, f32Digits));
        expect(schedule.shotTimeSeconds).toBeCloseTo(expectedTiming.shotTimeSeconds, f32Digits);
        expect(await transitionsOnceEnded(page)).toEqual(["init", `slice:${servedBareHandedSliceClips[1]}`, `slice:${servedBareHandedSliceClips[2]}`, "shot:2",
          "ended:slice-end"]);
        await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")?.playback?.activeClip),
          { timeout: sandboxCastNoteTimeout }).toBe(servedBareHandedWaitClip);
        if (viewportName === "932x430") await expectNoHorizontalScrollOnPortraitPhone(page);
        expect(pageErrors).toEqual([]);
      });
    });

    test(`plays ice_bolt_cast then M_HFighter_Element at stage 1 and ice_bolt_shot then M_HFighter_Throw at stage 2 on the caster, the voices at radius 50 as captured live in the offline viewer (ss1-q1 65ffd6dd), or names the unserved row join or agent FlyingTime at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, contextOptions, async page => {
        const pageErrors = await openSandboxTab(page);
        const rowJoined = await servedSkillSoundRowCarriesJoin(page, servedIceBoltSoundRowKey);
        const servedAgent = await servedHitOffsetAgentOfSkill(page, iceBoltSkill.skillId, iceBoltSkill.level);
        const greaterMusverenEntityId = await servedGreaterMusverenEntityId(page);
        await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 1184, level: 1, targetId }), greaterMusverenEntityId);
        if (castWaitsOnUnservedFlyingTime(servedAgent)) {
          await expectUnservedFlyingTimeGapOfFirstCast(page, servedAgent);
          expect(pageErrors).toEqual([]);
          return;
        }
        await transitionsOnceEnded(page);
        const sound = await page.evaluate(() => window.__nativeSlice!.snapshot().skillCast!.sound.lastCast!);
        if (!rowJoined) {
          expect(sound).toMatchObject({ skill: "1184:1", route: "agent", status: "gap", row: null, firedStages: [], gaps: ["skill-sound-row-join-unstaged"] });
          expect(pageErrors).toEqual([]);
          return;
        }
        expect(sound).toMatchObject({ skill: "1184:1", route: "agent", status: "ready", firedStages: [1, 2] });
        expect(sound.stages.map(stage => [stage.stage, stage.trigger, stage.nativeActor])).toEqual([[1, "agent-trigger-casting", "caster"], [2, "agent-trigger-shot", "caster"]]);
        expect(sound.stages.map(stage => stage.members.map(member => [soundLeafOf(member.reference), member.gain.volumeByte, member.gain.radiusUnits])))
          .toEqual(liveIceBoltMainMembers.map(member => [[member.sound, liveMainMemberVolumeByte, liveMainMemberRadius]]));
        const voiceSelectionSuffixes = liveIceBoltVoiceMembers.map(voice => `-${voice.role}-caster-mesh-type-${servedMFighterCasterMeshType}`);
        const voiceNumericStaged = await Promise.all(voiceSelectionSuffixes.map(suffix => servedSkillSoundSelectionStagesNumeric(page, servedIceBoltSoundRowKey, suffix)));
        sound.stages.forEach((stage, index) => {
          const voice = liveIceBoltVoiceMembers[index]!, raceVoice = stage.raceVoice;
          expect(stage.stage).toBe(voice.stage);
          if (voiceNumericStaged[index]) {
            expect(raceVoice).toMatchObject({ status: "played", meshType: servedMFighterCasterMeshType });
            if (raceVoice.status === "played") expect([soundLeafOf(raceVoice.reference), raceVoice.gain.radiusUnits]).toEqual([voice.sound.toLowerCase(), voice.radius]);
            return;
          }
          expect(raceVoice).toMatchObject({ status: "unresolved",
            reason: expect.stringMatching(new RegExp(`^skill-sound-member-numeric-unstaged:.*${voiceSelectionSuffixes[index]!}$`)) });
        });
        expect(pageErrors).toEqual([]);
      });
    });
  }
});
