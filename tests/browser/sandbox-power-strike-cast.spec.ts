import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { frameSecondsCap } from "../../src/runtime/frameSecondsCap";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { castPowerStrikeAt, equipServedHandnessOneWeapon, powerStrikeAt } from "./support/powerStrikeDispatchCast";
import {
  castFromPicker, openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout, servedGreaterMusverenEntityId, servedSkillSoundRowCarriesJoin,
  skipUnlessSharedOrIntegrationStore, withContext,
} from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const powerStrike = { skillId: 3, level: 1, key: "skill:3:1" };
const servedPowerStrikeHitTimeMilliseconds = 1080;
const portraitPhone = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const servedOneHandedSkillClip = "SpAtk01_1HS_MFighter";
const bareHandedSkillAnimationGap = { status: "gap", reason: "skill-anim-family-value-none:SpAtk01AnimName[0]" };
const servedOneHandedWaitClip = "Wait_1HS_MFighter";
const oneHandedSkillAnimationSelection = { status: "selected", slices: [{ key: "SpAtk01AnimName[1]", status: "bound", clip: servedOneHandedSkillClip }],
  flexibleSlice: null, weaponTypeName: "WT_1HS" };
const liveCapturePlayAnimRate = 1.0492424965;
const verifiedMagicSpeed = 1.0492425;
const servedAttackShot167ClipSeconds = 0.5893617 * 47 / 30;
const servedPowerStrikeSoundRowKey = "actor-sounds:skill-sound-row:2";
const untargetedInitRefusal = "skill-cast-init-refused:target-null";
const untargetedPickerCastNotStartedGap = `skill-sound-cast-not-started:${untargetedInitRefusal}`;
const servedPowerStrikeSoundRow = { key: servedPowerStrikeSoundRowKey, rowLevel: 1, levelFallback: false };
const targetHitSoundRoles = ["defense", "damage"];
const oneHandedSliceZeroStart = { kind: "slice", slice: 0, clip: servedOneHandedSkillClip };
const endedPowerStrikeSchedule = { status: "scheduled", transitions: [{ kind: "init" }, oneHandedSliceZeroStart, { kind: "shot", pending: 2 },
  { kind: "ended", reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" }] };
const rw6FixtureStopCastSeconds = .5;
const retiredClipReplacedEffectGap = "skill-cast-clip-replaced-stop-or-cancel-unmapped";
const retiredEffectActorCleanupGap = "native-action-stop-effect-actor-cleanup-untraced";
const initEnrollmentWordsUnpublishedGap = "skill-effect-effect-actor-enrollment-words-unpublished:init";
const nativeActionStopHandlers = [
  ["die", { type: "die", entityId: "local-player" }, { transitionFamily: "DeathAnimName", followingWaitFamily: "DeathWaitAnimName" }],
  ["sit", { type: "set-wait-type", entityId: "local-player", waitType: "sit" }, { transitionFamily: "SitAnimName", followingWaitFamily: "SitWaitAnimName" }],
] as const;

type NativeActionStopCommand = (typeof nativeActionStopHandlers)[number][1];
type NativeActionStopHandlerClips = (typeof nativeActionStopHandlers)[number][2];

async function latestCombatSoundSequence(page: Page): Promise<number> {
  return page.evaluate(() => {
    const combat = window.__nativeSlice!.snapshot().nativeAudio?.combat;
    if (!combat) throw new Error("The native slice snapshot has no combat sound inspection.");
    return Math.max(0, ...combat.recent.map(record => record.sequence));
  });
}

async function targetHitSoundsAfter(page: Page, sequence: number, targetId: string) {
  return page.evaluate(({ sequence, targetId, roles }) => {
    const combat = window.__nativeSlice!.snapshot().nativeAudio?.combat;
    if (!combat) throw new Error("The native slice snapshot has no combat sound inspection.");
    return combat.recent.filter(record => record.sequence > sequence && record.pawnId === targetId && roles.includes(record.role))
      .map(record => `${record.role} ${record.outcome}: ${record.detail}`);
  }, { sequence, targetId, roles: targetHitSoundRoles });
}

async function powerStrikeScheduleEnded(page: Page) {
  await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().skillCast?.animation.schedule), { timeout: sandboxCastNoteTimeout })
    .toMatchObject(endedPowerStrikeSchedule);
}

async function soundOfLatestCast(page: Page, expected: Record<string, unknown>) {
  await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().skillCast?.sound.lastCast ?? null), { timeout: sandboxCastNoteTimeout })
    .toMatchObject(expected);
  return page.evaluate(() => window.__nativeSlice!.snapshot().skillCast!.sound.lastCast!);
}

async function castPowerStrike(page: Page) {
  const pageErrors = await openSandboxTab(page);
  await castFromPicker(page, powerStrike);
  await expect.poll(() => page.evaluate(() => window.__nativeSlice?.snapshot().skillCast?.casts ?? 0), { timeout: sandboxCastNoteTimeout }).toBeGreaterThan(0);
  const skillCast = await page.evaluate(() => window.__nativeSlice!.snapshot().skillCast!);
  return { pageErrors, skillCast };
}

async function settledSkillAnimationOfCast(page: Page, castCount: number) {
  return page.evaluate(expectedCasts => new Promise<{ selection: unknown; activeClip: string | null }>(resolve => {
    const readWhenSettled = () => {
      const snapshot = window.__nativeSlice!.snapshot();
      const animation = snapshot.skillCast?.animation, schedule = animation?.schedule;
      const sliceZeroStartedOrUnscheduled = schedule?.status === "gap" || (schedule?.status === "scheduled" && schedule.transitions.some(transition => transition.kind === "slice"));
      const settled = animation?.casts === expectedCasts && animation.selection !== null && (animation.selection.status !== "selected" || sliceZeroStartedOrUnscheduled);
      if (!settled) { setTimeout(readWhenSettled, 25); return; }
      resolve({ selection: animation.selection, activeClip: snapshot.entities.find(entity => entity.id === "local-player")?.playback?.activeClip ?? null });
    };
    readWhenSettled();
  }), castCount);
}

async function stageTwoOfLatestCast(page: Page) {
  return page.evaluate(() => new Promise<{ transitions: unknown[]; magicSpeed: number; activeClip: string | null }>(resolve => {
    const readEachFrame = () => {
      const snapshot = window.__nativeSlice!.snapshot(), schedule = snapshot.skillCast?.animation.schedule;
      if (schedule?.status !== "scheduled" || !schedule.transitions.some(transition => transition.kind === "shot")) { requestAnimationFrame(readEachFrame); return; }
      resolve({ transitions: [...schedule.transitions], magicSpeed: schedule.magicSpeed,
        activeClip: snapshot.entities.find(entity => entity.id === "local-player")?.playback?.activeClip ?? null });
    };
    readEachFrame();
  }));
}

async function stopPowerStrikeHeldAtCastSeconds(page: Page, targetId: string, stopCommand: NativeActionStopCommand) {
  return page.evaluate(async ({ castCommand, stopCommand, castSeconds }) => {
    const nativeSlice = window.__nativeSlice!, { holdCastClock, releaseCastClock } = nativeSlice;
    if (holdCastClock === undefined || releaseCastClock === undefined) throw new Error("The native slice exposes no cast clock hold.");
    const cast = (nativeSlice.snapshot().skillCast?.animation.played ?? 0) + 1;
    const held = holdCastClock({ stop: { cast, kind: "cast-seconds", castSeconds }, drawnActorObject: null });
    nativeSlice.dispatch(castCommand);
    try {
      await held;
      nativeSlice.dispatch(stopCommand);
      const schedule = nativeSlice.snapshot().skillCast?.animation.schedule;
      if (schedule?.status !== "scheduled") throw new Error(`The held cast has no schedule: ${schedule?.reason ?? "none"}`);
      return { lastSliceEndSeconds: schedule.aniDuesSeconds.at(-1)!, transitions: [...schedule.transitions] };
    } finally { releaseCastClock(); }
  }, { castCommand: powerStrikeAt(targetId), stopCommand, castSeconds: rw6FixtureStopCastSeconds });
}

async function castPastLastSliceEnd(page: Page, lastSliceEndSeconds: number) {
  await expect.poll(() => page.evaluate(() => {
    const schedule = window.__nativeSlice!.snapshot().skillCast?.animation.schedule;
    return schedule?.status === "scheduled" ? schedule.castSeconds : 0;
  }), { timeout: sandboxCastNoteTimeout }).toBeGreaterThan(lastSliceEndSeconds);
}

async function nativeActionStopOutcome(page: Page) {
  return page.evaluate(() => {
    const snapshot = window.__nativeSlice!.snapshot(), skillCast = snapshot.skillCast!, effects = skillCast.effects;
    const dispatchCast = "lastCast" in effects ? effects.lastCast : null, schedule = skillCast.animation.schedule;
    return { transitions: schedule?.status === "scheduled" ? schedule.transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind) : [],
      firedSoundStages: skillCast.sound.lastCast?.firedStages ?? [], effectGaps: dispatchCast?.gaps ?? [],
      shotEffectActors: (dispatchCast?.actors ?? []).filter(actor => actor.stage === "shot").length,
      initEffectActors: (dispatchCast?.actors ?? []).filter(actor => actor.stage === "init").map(actor => ({ status: actor.status, end: actor.end, gaps: actor.gaps })),
      effectActorReferences: dispatchCast?.effectActorReferences ?? [],
      lastTrigger: snapshot.pawnLocomotion?.waitPose.lastTrigger ?? null, curWeaponType: snapshot.pawnLocomotion?.curWeaponType ?? null,
      waitTypeTransition: snapshot.pawnLocomotion?.lastPlayed.waitTypeTransition ?? null, playWaiting: snapshot.pawnLocomotion?.lastPlayed.playWaiting ?? null,
      waitPoseGapNames: snapshot.pawnLocomotion?.waitPose.namedGaps.map(gap => gap.name) ?? [],
      activeClip: snapshot.entities.find(entity => entity.id === "local-player")?.playback?.activeClip ?? null };
  });
}

function expectSliceZeroStartedAtTheFirstTickEnd(sliceZeroStart: unknown) {
  const { atSeconds } = sliceZeroStart as { atSeconds: number };
  expect(atSeconds).toBeGreaterThan(0);
  expect(atSeconds).toBeLessThanOrEqual(frameSecondsCap);
}

function expectInitEffectActorsDestroyedByMagicStop(outcome: Awaited<ReturnType<typeof nativeActionStopOutcome>>) {
  expect(outcome.initEffectActors.length).toBeGreaterThan(0);
  expect(outcome.effectActorReferences).toEqual([]);
  for (const initActor of outcome.initEffectActors) {
    if (initActor.gaps.includes(initEnrollmentWordsUnpublishedGap)) expect(initActor.end).not.toBe("magic-stop");
    else expect(initActor).toMatchObject({ status: "destroyed", end: "magic-stop" });
  }
}

function expectHandlerClipOrItsGapOnChannelZero(outcome: Awaited<ReturnType<typeof nativeActionStopOutcome>>,
  { transitionFamily, followingWaitFamily }: NativeActionStopHandlerClips) {
  if (outcome.waitTypeTransition === null) {
    expect(outcome.waitPoseGapNames).toContain(`wait-anim-clip-unresolved:${transitionFamily}`);
    return;
  }
  expect(outcome.curWeaponType).not.toBeNull();
  expect(outcome.waitTypeTransition.key).toBe(`${transitionFamily}[${outcome.curWeaponType}]`);
  const followingWaitClip = outcome.playWaiting?.key === `${followingWaitFamily}[${outcome.curWeaponType}]` ? outcome.playWaiting.clip : null;
  expect([outcome.waitTypeTransition.clip, followingWaitClip]).toContain(outcome.activeClip);
}

test.describe("Power Strike cast in the sandbox from the shared native store", () => {
  skipUnlessSharedOrIntegrationStore("skill 3 level 1");
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  for (const [label, contextOptions, viewportName] of [
    ["1440 x 900", { viewport: desktopViewport }, "1440x900"],
    ["932 x 430 on a landscape touch phone", landscapePhone, "932x430"],
  ] as const) {
    test(`carries the served skillgrp hit time of 3:1 on the skill-cast event, labelled as the sandbox stand-in, at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 2);
      await withContext(browser, contextOptions, async page => {
        const { pageErrors, skillCast } = await castPowerStrike(page);
        expect(skillCast).toMatchObject({ lastCast: { type: "skill-cast", casterId: "local-player", skillId: 3, level: 1,
          hitTimeMilliseconds: servedPowerStrikeHitTimeMilliseconds }, lastRejection: null, hitTimeSource: "sandbox-skillgrp-stand-in" });
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-hit-time-${viewportName}.png`) });
        expect(pageErrors).toEqual([]);
      });
    });

    test(`reports the skill sound row lookup of 3:1 on the skill-cast snapshot, the unstaged join gap until the store carries skillId, and no target defense or damage sound for the hit at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 4);
      await withContext(browser, contextOptions, async page => {
        const { pageErrors } = await castPowerStrike(page);
        const skillSoundRowsJoined = await servedSkillSoundRowCarriesJoin(page, servedPowerStrikeSoundRowKey);
        const bareHandedSound = skillSoundRowsJoined
          ? await soundOfLatestCast(page, { cast: 1, skill: "3:1", route: "legacy", status: "gap", row: servedPowerStrikeSoundRow, gaps: [untargetedPickerCastNotStartedGap] })
          : await soundOfLatestCast(page, { cast: 1, skill: "3:1", route: "legacy", status: "gap", row: null, firedStages: [] });
        if (!skillSoundRowsJoined) expect(bareHandedSound.gaps).toEqual(["skill-sound-row-join-unstaged"]);
        await equipServedHandnessOneWeapon(page);
        const greaterMusverenEntityId = await servedGreaterMusverenEntityId(page);
        const combatSoundSequenceBeforeHit = await latestCombatSoundSequence(page);
        await castPowerStrikeAt(page, greaterMusverenEntityId);
        const weaponSound = skillSoundRowsJoined
          ? await soundOfLatestCast(page, { cast: 2, route: "legacy", status: "ready", row: servedPowerStrikeSoundRow, firedStages: [1, 2] })
          : await soundOfLatestCast(page, { cast: 2, route: "legacy", status: "gap", row: null, firedStages: [] });
        if (skillSoundRowsJoined) {
          expect(weaponSound.stages.map(stage => [stage.stage, stage.trigger, stage.members.map(member => [member.reference, member.gain.volumeByte, member.gain.radiusUnits])]))
            .toEqual([[1, "cast-start", [["SkillSound.power_strike_cast", 250, 40]]], [2, "attack-shot-notify", [["SkillSound.power_strike_shot", 250, 40]]]]);
        } else expect(weaponSound.gaps).toEqual(["skill-sound-row-join-unstaged"]);
        await powerStrikeScheduleEnded(page);
        expect(await targetHitSoundsAfter(page, combatSoundSequenceBeforeHit, greaterMusverenEntityId)).toEqual([]);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-sound-${viewportName}.png`) });
        expect(pageErrors).toEqual([]);
      });
    });

    test(`plays the SpAtk01 clip of the caster's weapon type for 3:1 at MagicSpeed, runs stage 1 then stage 2 at the AttackShot, returns to the wait clip and names the bare-handed gap at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, contextOptions, async page => {
        const { pageErrors } = await castPowerStrike(page);
        const bareHanded = await settledSkillAnimationOfCast(page, 1);
        expect(bareHanded.selection).toEqual(bareHandedSkillAnimationGap);
        expect(bareHanded.activeClip).not.toBe(servedOneHandedSkillClip);
        await equipServedHandnessOneWeapon(page);
        await castPowerStrikeAt(page, await servedGreaterMusverenEntityId(page));
        expect(await settledSkillAnimationOfCast(page, 2)).toEqual({ selection: oneHandedSkillAnimationSelection, activeClip: servedOneHandedSkillClip });
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-clip-${viewportName}.png`) });
        const stageTwo = await stageTwoOfLatestCast(page);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-stages-${viewportName}.png`) });
        expect(stageTwo.magicSpeed).toBeCloseTo(verifiedMagicSpeed, 7);
        expect(Math.fround(stageTwo.magicSpeed)).toBe(Math.fround(liveCapturePlayAnimRate));
        expect(stageTwo.transitions.slice(0, 3)).toMatchObject([{ kind: "init", atSeconds: 0 }, oneHandedSliceZeroStart, { kind: "shot", pending: 2 }]);
        expectSliceZeroStartedAtTheFirstTickEnd(stageTwo.transitions[1]);
        const shotClipSeconds = (stageTwo.transitions[2] as { clipSeconds: number }).clipSeconds;
        expect(shotClipSeconds).toBeGreaterThanOrEqual(servedAttackShot167ClipSeconds - 1e-6);
        expect(shotClipSeconds).toBeLessThan(servedAttackShot167ClipSeconds + .1 * verifiedMagicSpeed);
        await powerStrikeScheduleEnded(page);
        await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")?.playback?.activeClip),
          { timeout: sandboxCastNoteTimeout }).toBe(servedOneHandedWaitClip);
        expect(pageErrors).toEqual([]);
      });
    });
  }

  for (const [handler, stopCommand, handlerClips] of nativeActionStopHandlers) {
    test(`ends a Power Strike held at 0.5 s on ${handler} through NActionStop: init effect actors destroyed, no stage 2 sound, no shot effect, no clip-replaced gap, the ${handler} transition clip, its wait or its named gap on channel 0 at 1440 x 900`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, { viewport: desktopViewport }, async page => {
        const pageErrors = await openSandboxTab(page);
        await equipServedHandnessOneWeapon(page);
        const stopped = await stopPowerStrikeHeldAtCastSeconds(page, await servedGreaterMusverenEntityId(page), stopCommand);
        expect(stopped.transitions).toMatchObject([{ kind: "init" }, oneHandedSliceZeroStart, { kind: "ended", atSeconds: rw6FixtureStopCastSeconds,
          reason: "native-action-stop", effectEntries: "destroyed-by-magic-stop" }]);
        expectSliceZeroStartedAtTheFirstTickEnd(stopped.transitions[1]);
        await castPastLastSliceEnd(page, stopped.lastSliceEndSeconds);
        await expect.poll(() => nativeActionStopOutcome(page), { timeout: sandboxCastNoteTimeout })
          .toMatchObject({ transitions: ["init", "slice", "native-action-stop"], shotEffectActors: 0, lastTrigger: handler });
        const outcome = await nativeActionStopOutcome(page);
        expect(outcome.effectGaps).not.toContain(retiredClipReplacedEffectGap);
        expect(outcome.effectGaps).not.toContain(retiredEffectActorCleanupGap);
        expectInitEffectActorsDestroyedByMagicStop(outcome);
        expect(outcome.firedSoundStages).not.toContain(2);
        expect(outcome.activeClip).not.toBe(servedOneHandedSkillClip);
        expectHandlerClipOrItsGapOnChannelZero(outcome, handlerClips);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-native-action-stop-${handler}-1440x900.png`) });
        expect(pageErrors).toEqual([]);
      });
    });
  }

  test("starts no clip, no stage and no sound for an untargeted Power Strike with a weapon and records the InitSkillProcess refusal at 1440 x 900", async ({ browser }) => {
    test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 2);
    await withContext(browser, { viewport: desktopViewport }, async page => {
      const pageErrors = await openSandboxTab(page);
      const skillSoundRowsJoined = await servedSkillSoundRowCarriesJoin(page, servedPowerStrikeSoundRowKey);
      await equipServedHandnessOneWeapon(page);
      await page.evaluate(() => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 3, level: 1 }));
      await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().skillCast?.animation.schedule ?? null), { timeout: sandboxCastNoteTimeout })
        .toEqual({ status: "gap", reason: untargetedInitRefusal });
      const untargeted = await page.evaluate(() => {
        const snapshot = window.__nativeSlice!.snapshot();
        return { played: snapshot.skillCast!.animation.played, soundsPlayed: snapshot.skillCast!.sound.played, firedStages: snapshot.skillCast!.sound.lastCast?.firedStages ?? [],
          activeClip: snapshot.entities.find(entity => entity.id === "local-player")?.playback?.activeClip ?? null };
      });
      expect(untargeted).toMatchObject({ played: 0, soundsPlayed: 0, firedStages: [] });
      expect(untargeted.activeClip).not.toBe(servedOneHandedSkillClip);
      if (skillSoundRowsJoined) await soundOfLatestCast(page, { cast: 1, status: "gap", gaps: [untargetedPickerCastNotStartedGap] });
      await page.screenshot({ path: resolve(evidenceDirectory, "sandbox-cast-3-1-untargeted-1440x900.png") });
      expect(pageErrors).toEqual([]);
    });
  });

  test("names the unresolved hit time of a skill level skillgrp does not list instead of casting", async ({ browser }) => {
    test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout);
    await withContext(browser, { viewport: desktopViewport }, async page => {
      await openSandboxTab(page);
      await page.evaluate(() => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 3, level: 999 }));
      await expect.poll(() => page.evaluate(() => window.__nativeSlice?.snapshot().skillCast?.lastRejection ?? null), { timeout: sandboxCastNoteTimeout })
        .toBe("skill-hit-time-unresolved:3:999");
      expect(await page.evaluate(() => window.__nativeSlice!.snapshot().skillCast!.casts)).toBe(0);
    });
  });

  test("has no horizontal scroll at 430 x 932 portrait after casting Power Strike", async ({ browser }) => {
    test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 2);
    await withContext(browser, portraitPhone, async page => {
      await castPowerStrike(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  });
});
