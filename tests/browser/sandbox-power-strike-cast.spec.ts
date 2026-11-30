import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { castFromPicker, openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout } from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const powerStrike = { skillId: 3, level: 1, key: "skill:3:1" };
const servedPowerStrikeHitTimeMilliseconds = 1080;
const portraitPhone = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
const servedHandnessOneWeapon = { slot: "body-part:7", itemId: 7826 } as const;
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
const powerStrikeTargetId = "native-musveren";
const servedPowerStrikeSoundRowKey = "actor-sounds:skill-sound-row:2";
const untargetedInitRefusal = "skill-cast-init-refused:target-null";
const untargetedPickerCastNotStartedGap = `skill-sound-cast-not-started:${untargetedInitRefusal}`;
const servedPowerStrikeSoundRow = { key: servedPowerStrikeSoundRowKey, rowLevel: 1, levelFallback: false };

function servedSkillSoundRowsCarryJoin(): boolean {
  const catalog = JSON.parse(readFileSync(resolve("public/l2/catalog.json"), "utf8")) as { combatAudio: { id: string; skillId?: unknown }[] };
  const row = catalog.combatAudio.find(record => record.id === servedPowerStrikeSoundRowKey);
  if (row === undefined) throw new Error(`The served catalog has no ${servedPowerStrikeSoundRowKey} record.`);
  return row.skillId !== undefined;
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

async function withContext(browser: import("@playwright/test").Browser, contextOptions: BrowserContextOptions, check: (page: Page) => Promise<void>) {
  const context = await browser.newContext(contextOptions);
  try { await check(await context.newPage()); } finally { await context.close(); }
}

test.describe("Power Strike cast in the sandbox from the shared native store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "run without NATIVE_STORE_ROOT so /l2 serves the shared store that holds skill 3 level 1");
  let skillSoundRowsJoined = false;
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); skillSoundRowsJoined = servedSkillSoundRowsCarryJoin(); });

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

    test(`reports the skill sound row lookup of 3:1 on the skill-cast snapshot, the unstaged join gap until the store carries skillId, at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, contextOptions, async page => {
        const { pageErrors } = await castPowerStrike(page);
        const bareHandedSound = skillSoundRowsJoined
          ? await soundOfLatestCast(page, { cast: 1, skill: "3:1", status: "gap", row: servedPowerStrikeSoundRow, gaps: [untargetedPickerCastNotStartedGap] })
          : await soundOfLatestCast(page, { cast: 1, skill: "3:1", status: "gap", row: null, firedStages: [] });
        if (!skillSoundRowsJoined) expect(bareHandedSound.gaps).toEqual(["skill-sound-row-join-unstaged"]);
        await page.evaluate(weapon => window.__nativeSlice!.dispatch({ type: "equip-item", ...weapon }), servedHandnessOneWeapon);
        await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId }), powerStrikeTargetId);
        const weaponSound = skillSoundRowsJoined
          ? await soundOfLatestCast(page, { cast: 2, status: "ready", row: servedPowerStrikeSoundRow, firedStages: [1, 2] })
          : await soundOfLatestCast(page, { cast: 2, status: "gap", row: null, firedStages: [] });
        if (skillSoundRowsJoined) {
          expect(weaponSound.stages.map(stage => [stage.stage, stage.trigger, stage.members.map(member => [member.reference, member.gain.volumeByte, member.gain.radiusUnits])]))
            .toEqual([[1, "cast-start", [["SkillSound.power_strike_cast", 250, 40]]], [2, "attack-shot-notify", [["SkillSound.power_strike_shot", 250, 40]]]]);
        } else expect(weaponSound.gaps).toEqual(["skill-sound-row-join-unstaged"]);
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
        await page.evaluate(weapon => window.__nativeSlice!.dispatch({ type: "equip-item", ...weapon }), servedHandnessOneWeapon);
        expect(await page.evaluate(id => window.__nativeSlice!.snapshot().entities.some(entity => entity.id === id), powerStrikeTargetId)).toBe(true);
        await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId }), powerStrikeTargetId);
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
        await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().skillCast?.animation.schedule), { timeout: sandboxCastNoteTimeout })
          .toMatchObject({ status: "scheduled", transitions: [{ kind: "init" }, { kind: "shot", pending: 2 },
            { kind: "ended", reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" }] });
        expect(await page.evaluate(() => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")?.playback?.activeClip))
          .toBe(servedOneHandedWaitClip);
        await expect.poll(() => page.evaluate(() => {
          const effects = window.__nativeSlice!.snapshot().skillCast?.effects;
          return effects && "lastCast" in effects ? effects.lastCast?.actors.map(actor => [actor.actorObject, actor.stage, actor.attachBone?.boneName ?? null]) ?? [] : [];
        }), { timeout: sandboxCastNoteTimeout }).toEqual([["lineageeffect.s_u002_a", "init", "Weapon_R_Bone"], ["lineageeffect.p_u004_a", "shot", null]]);
        expect(pageErrors).toEqual([]);
      });
    });
  }

  test("starts no clip, no stage and no sound for an untargeted Power Strike with a weapon and records the InitSkillProcess refusal at 1440 x 900", async ({ browser }) => {
    test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 2);
    await withContext(browser, { viewport: desktopViewport }, async page => {
      const pageErrors = await openSandboxTab(page);
      await page.evaluate(weapon => window.__nativeSlice!.dispatch({ type: "equip-item", ...weapon }), servedHandnessOneWeapon);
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
