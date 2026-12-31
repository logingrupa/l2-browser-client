import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { skillCastAgentFlyingTimeUnservedGap, skillCastHitOffsetOf, type SkillCastHitOffsetAgent } from "../../src/animation/skillCastHitOffset";
import { frameSecondsCap } from "../../src/runtime/frameSecondsCap";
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
const rw6IceBoltCancelledInitActor = "el_ice_bolt_ca";
const rw6IceBoltStoppedStageOneSound = "ice_bolt_cast";
const skillSoundOwner = "skill-sound-stages:local-player";
const millisecondsPerSecond = 1000;
const castMidSliceStart = `slice:${servedBareHandedSliceClips[0]}`;
const castMidTransitions = ["init", castMidSliceStart];

type IceBoltCancelInspection =
  | { readonly kind: "now"; readonly owner: string }
  | { readonly kind: "cast-then-cancel-while-stage-one-voices-play"; readonly owner: string; readonly targetId: string;
    readonly castMidTransitions: readonly string[] };

async function inspectIceBoltCancelInPage(inspection: IceBoltCancelInspection) {
  const nativeSlice = window.__nativeSlice!;
  const outcomeNow = () => {
    const snapshot = nativeSlice.snapshot(), skillCast = snapshot.skillCast!, schedule = skillCast.animation.schedule;
    const effects = skillCast.effects, dispatchCast = "lastCast" in effects ? effects.lastCast : null;
    const sound = skillCast.sound.lastCast, stageOne = sound?.stages.find(stage => stage.stage === 1) ?? null;
    return {
      transitions: schedule?.status === "scheduled" ? schedule.transitions.map(transition => transition.kind === "slice" ? `slice:${transition.clip}`
        : transition.kind === "ended" ? `ended:${transition.reason}` : transition.kind === "shot" ? `shot:${transition.pending}` : transition.kind) : [],
      castSeconds: schedule?.status === "scheduled" ? schedule.castSeconds : null,
      castEndDueSeconds: schedule?.status === "scheduled" ? schedule.aniDuesSeconds[0] ?? null : null,
      activeClip: snapshot.entities.find(entity => entity.id === "local-player")?.playback?.activeClip ?? null,
      magicCancelWait: snapshot.pawnLocomotion?.lastPlayed.magicCancelWait ?? null, standingWait: snapshot.pawnLocomotion?.lastPlayed.standingWait ?? null,
      initActors: (dispatchCast?.actors ?? []).filter(actor => actor.stage === "init").map(actor => ({ actorObject: actor.actorObject, status: actor.status, end: actor.end })),
      soundStatus: sound?.status ?? null, stageOneMembers: stageOne?.members.map(member => ({ reference: member.reference, key: member.key, voiceId: member.voiceId })) ?? [],
      raceVoice: stageOne?.raceVoice ?? null, lastDropReason: snapshot.nativeAudio?.lastDropReason ?? null,
      skillSoundVoiceKeys: (snapshot.nativeAudio?.buses.effects.voices ?? []).filter(voice => voice.owner === inspection.owner).map(voice => voice.key),
    };
  };
  if (inspection.kind === "now") return { held: outcomeNow(), canceledSkillSoundVoiceKeys: null };
  const cast = (nativeSlice.snapshot().skillCast?.animation.played ?? 0) + 1;
  nativeSlice.dispatch({ type: "cast-skill", skillId: 1184, level: 1, targetId: inspection.targetId });
  const held = await new Promise<ReturnType<typeof outcomeNow>>((resolve, reject) => {
    const checkEachFrame = () => {
      const animation = nativeSlice.snapshot().skillCast?.animation, schedule = animation?.schedule;
      if (animation?.played === cast && schedule?.status === "gap") { reject(new Error(`Ice Bolt has no schedule: ${schedule.reason}`)); return; }
      if (animation?.played !== cast || schedule?.status !== "scheduled") { requestAnimationFrame(checkEachFrame); return; }
      const outcome = outcomeNow();
      if (outcome.transitions.some((transition, index) => transition !== inspection.castMidTransitions[index])) {
        reject(new Error(`Ice Bolt left CastMid before its stage 1 voices played together: ${outcome.transitions.join(", ")} ${outcome.lastDropReason ?? "no drop"}`));
        return;
      }
      if (outcome.transitions.length < inspection.castMidTransitions.length) { requestAnimationFrame(checkEachFrame); return; }
      const stageOneVoiceKeys = [...outcome.stageOneMembers.flatMap(member => member.voiceId === null ? [] : [member.key]),
        ...outcome.raceVoice?.status === "played" && outcome.raceVoice.voiceId !== null ? [outcome.raceVoice.key] : []];
      const stageOnePlayed = outcome.soundStatus === "gap" || (outcome.soundStatus === "ready" && outcome.raceVoice !== null);
      if (stageOnePlayed && stageOneVoiceKeys.every(key => outcome.skillSoundVoiceKeys.includes(key))) resolve(outcome);
      else requestAnimationFrame(checkEachFrame);
    };
    requestAnimationFrame(checkEachFrame);
  });
  const cancelButton = document.querySelector<HTMLElement>('[data-testid="sandbox-cast-cancel"]');
  if (cancelButton === null) throw new Error("The dev sheet shows no Cancel cast button.");
  cancelButton.click();
  return { held, canceledSkillSoundVoiceKeys: outcomeNow().skillSoundVoiceKeys };
}

async function iceBoltCancelOutcome(page: Page) {
  return (await page.evaluate(inspectIceBoltCancelInPage, { kind: "now", owner: skillSoundOwner } as const)).held;
}

async function castIceBoltThenCancelWhileStageOneVoicesPlay(page: Page, targetId: string) {
  return page.evaluate(inspectIceBoltCancelInPage, { kind: "cast-then-cancel-while-stage-one-voices-play", owner: skillSoundOwner, targetId, castMidTransitions } as const);
}

async function warmUpIceBoltCastUntilItsSoundsEnd(page: Page, targetId: string) {
  await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 1184, level: 1, targetId }), targetId);
  await transitionsOnceEnded(page);
  await expect.poll(async () => {
    const warmedUp = await iceBoltCancelOutcome(page);
    return warmedUp.soundStatus !== "loading" && warmedUp.skillSoundVoiceKeys.length === 0;
  }, { timeout: sandboxCastNoteTimeout }).toBe(true);
}

async function runFramesForAnimationSeconds(page: Page, animationSeconds: number) {
  await page.evaluate(({ animationSeconds, frameSecondsCap, millisecondsPerSecond }) => new Promise<void>(resolve => {
    let ranSeconds = 0, previousFrameMilliseconds: number | null = null;
    const runFrame = (frameMilliseconds: number) => {
      if (previousFrameMilliseconds !== null) ranSeconds += Math.min((frameMilliseconds - previousFrameMilliseconds) / millisecondsPerSecond, frameSecondsCap);
      previousFrameMilliseconds = frameMilliseconds;
      if (ranSeconds > animationSeconds) resolve(); else requestAnimationFrame(runFrame);
    };
    requestAnimationFrame(runFrame);
  }), { animationSeconds, frameSecondsCap, millisecondsPerSecond });
}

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
        expect(await transitionsOnceEnded(page)).toEqual([...castMidTransitions, `slice:${servedBareHandedSliceClips[1]}`, `slice:${servedBareHandedSliceClips[2]}`,
          "shot:2", "ended:slice-end"]);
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

  test("after one warm-up cast whose sounds end, cancels Ice Bolt in CastMid on the first frame ice_bolt_cast and the race voice play together, through MagicCancel: the cast ends as magic-cancel with no CastEnd slice or shot, Wait_Hand_MFighter takes channel 0 before CastEnd's due, el_ice_bolt_ca ends as magic-cancel, ice_bolt_cast stops and the race voice plays on (the rea-deliveries/20261230-cast-stop-rw6 cases.json Ice Bolt cancel rule, replayed at 1500 ms in skillCastMagicCancel) at 1440 x 900", async ({ browser }) => {
    test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 4);
    await withContext(browser, { viewport: desktopViewport }, async page => {
      const pageErrors = await openSandboxTab(page);
      const rowJoined = await servedSkillSoundRowCarriesJoin(page, servedIceBoltSoundRowKey);
      const servedAgent = await servedHitOffsetAgentOfSkill(page, iceBoltSkill.skillId, iceBoltSkill.level);
      if (castWaitsOnUnservedFlyingTime(servedAgent)) {
        throw new Error(`${skillCastAgentFlyingTimeUnservedGap}: the store serves no Ice Bolt FlyingTime, so the cast cannot be cancelled in CastMid`);
      }
      const greaterMusverenEntityId = await servedGreaterMusverenEntityId(page);
      await warmUpIceBoltCastUntilItsSoundsEnd(page, greaterMusverenEntityId);
      const { held, canceledSkillSoundVoiceKeys } = await castIceBoltThenCancelWhileStageOneVoicesPlay(page, greaterMusverenEntityId);
      expect(held.transitions).toEqual(castMidTransitions);
      expect(held.activeClip).toBe(servedBareHandedSliceClips[0]);
      expect(held.magicCancelWait).toBeNull();
      await expect.poll(async () => (await iceBoltCancelOutcome(page)).transitions, { timeout: sandboxCastNoteTimeout }).toEqual([...castMidTransitions, "ended:magic-cancel"]);
      const canceled = await iceBoltCancelOutcome(page);
      expect(canceled.castEndDueSeconds).not.toBeNull();
      expect(canceled.activeClip).toBe(servedBareHandedWaitClip);
      expect(canceled.magicCancelWait?.clip).toBe(servedBareHandedWaitClip);
      expect(canceled.standingWait).toEqual(held.standingWait);
      const cancelledInitActors = canceled.initActors.filter(actor => actor.actorObject.includes(rw6IceBoltCancelledInitActor));
      expect(cancelledInitActors.length).toBeGreaterThan(0);
      for (const actor of cancelledInitActors) expect(actor).toMatchObject({ status: "destroyed", end: "magic-cancel" });
      await page.screenshot({ path: resolve(evidenceDirectory, "sandbox-cast-1184-1-magic-cancel-1440x900.png") });
      if (rowJoined) {
        expect(held.soundStatus).toBe("ready");
        const stoppedMember = held.stageOneMembers.find(member => soundLeafOf(member.reference) === rw6IceBoltStoppedStageOneSound);
        if (stoppedMember === undefined || stoppedMember.voiceId === null) throw new Error(`ice_bolt_cast did not start: ${held.lastDropReason ?? "no member"}`);
        expect(held.skillSoundVoiceKeys).toContain(stoppedMember.key);
        expect(canceledSkillSoundVoiceKeys).not.toContain(stoppedMember.key);
        const raceVoice = held.raceVoice;
        if (raceVoice?.status !== "played" || raceVoice.voiceId === null) throw new Error(`M_HFighter_Element did not start: ${held.lastDropReason ?? "no drop"} ${JSON.stringify(raceVoice)}`);
        expect(held.skillSoundVoiceKeys).toContain(raceVoice.key);
        expect(canceledSkillSoundVoiceKeys).toContain(raceVoice.key);
      } else expect(canceled.soundStatus).toBe("gap");
      const secondsUntilCastEndDue = canceled.castEndDueSeconds! - canceled.castSeconds!;
      await runFramesForAnimationSeconds(page, secondsUntilCastEndDue);
      const released = await iceBoltCancelOutcome(page);
      expect(released.transitions).toEqual([...castMidTransitions, "ended:magic-cancel"]);
      expect(released.activeClip).toBe(servedBareHandedWaitClip);
      expect(pageErrors).toEqual([]);
    });
  });
});
