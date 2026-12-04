import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { castPowerStrikeAt, equipServedHandnessOneWeapon } from "./support/powerStrikeDispatchCast";
import {
  castFromPicker, openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout, servedGreaterMusverenEntityId, withContext,
} from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const powerStrike = { skillId: 3, level: 1, key: "skill:3:1" };
const servedPowerStrikeHitTimeMilliseconds = 1080;
const portraitPhone = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const servedOneHandedSkillClip = "SpAtk01_1HS_MFighter";
const bareHandedSkillAnimationGap = { status: "gap", reason: "skill-anim-family-value-none:SpAtk01AnimName[0]" };
const servedOneHandedWaitClip = "Wait_1HS_MFighter";
const oneHandedSkillAnimationSelection = { status: "selected", slices: [{ key: "SpAtk01AnimName[1]", status: "bound", clip: servedOneHandedSkillClip }],
  flexibleSlice: null, weaponTypeName: "WT_1HS",
  postWait: { status: "selected", clip: servedOneHandedWaitClip, key: "WaitAnimName[1]", gaps: ["skill-anim-post-wait-combat-flag-unstaged",
    "skill-anim-post-wait-rate-unresolved:pawn+0x6b4", "skill-anim-post-wait-start-untraced:UpdateMovementAnimation"] } };
const liveCapturePlayAnimRate = 1.0492424965;
const verifiedMagicSpeed = 1.0492425;
const servedAttackShot167ClipSeconds = 0.5893617 * 47 / 30;
const servedPowerStrikeSoundRowKey = "actor-sounds:skill-sound-row:2";
const untargetedInitRefusal = "skill-cast-init-refused:target-null";
const untargetedPickerCastNotStartedGap = `skill-sound-cast-not-started:${untargetedInitRefusal}`;
const servedPowerStrikeSoundRow = { key: servedPowerStrikeSoundRowKey, rowLevel: 1, levelFallback: false };
const servedCatalogPath = "/l2/catalog.json";
const integrationStoreRoot = "integration";
const targetHitSoundRoles = ["defense", "damage"];
const endedPowerStrikeSchedule = { status: "scheduled", transitions: [{ kind: "init" }, { kind: "shot", pending: 2 },
  { kind: "ended", reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" }] };

async function servedSkillSoundRowsCarryJoin(page: Page): Promise<boolean> {
  const answer = await page.request.get(servedCatalogPath);
  if (!answer.ok()) throw new Error(`The dev server answered ${answer.status()} for ${servedCatalogPath}.`);
  const catalog = await answer.json() as { combatAudio?: { id: string; skillId?: unknown }[] };
  if (!Array.isArray(catalog.combatAudio)) throw new Error(`The served ${servedCatalogPath} has no combatAudio list.`);
  const row = catalog.combatAudio.find(record => record.id === servedPowerStrikeSoundRowKey);
  if (row === undefined) throw new Error(`The served ${servedCatalogPath} has no ${servedPowerStrikeSoundRowKey} record.`);
  return row.skillId !== undefined;
}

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
      const animation = snapshot.skillCast?.animation;
      if (animation?.casts !== expectedCasts || animation.selection === null) { setTimeout(readWhenSettled, 25); return; }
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

test.describe("Power Strike cast in the sandbox from the shared native store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined && process.env.NATIVE_STORE_ROOT !== integrationStoreRoot,
    "run without NATIVE_STORE_ROOT or with NATIVE_STORE_ROOT=integration so /l2 serves a store that holds skill 3 level 1");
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
        const skillSoundRowsJoined = await servedSkillSoundRowsCarryJoin(page);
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
        expect(stageTwo.transitions.slice(0, 2)).toMatchObject([{ kind: "init", atSeconds: 0 }, { kind: "shot", pending: 2 }]);
        const shotClipSeconds = (stageTwo.transitions[1] as { clipSeconds: number }).clipSeconds;
        expect(shotClipSeconds).toBeGreaterThanOrEqual(servedAttackShot167ClipSeconds - 1e-6);
        expect(shotClipSeconds).toBeLessThan(servedAttackShot167ClipSeconds + .1 * verifiedMagicSpeed);
        await powerStrikeScheduleEnded(page);
        expect(await page.evaluate(() => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")?.playback?.activeClip))
          .toBe(servedOneHandedWaitClip);
        expect(pageErrors).toEqual([]);
      });
    });
  }

  test("starts no clip, no stage and no sound for an untargeted Power Strike with a weapon and records the InitSkillProcess refusal at 1440 x 900", async ({ browser }) => {
    test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 2);
    await withContext(browser, { viewport: desktopViewport }, async page => {
      const pageErrors = await openSandboxTab(page);
      const skillSoundRowsJoined = await servedSkillSoundRowsCarryJoin(page);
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
