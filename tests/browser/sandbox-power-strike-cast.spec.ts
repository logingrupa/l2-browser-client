import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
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
const oneHandedSkillAnimationSelection = { status: "selected", clip: servedOneHandedSkillClip, key: "SpAtk01AnimName[1]", weaponTypeName: "WT_1HS",
  postWait: { status: "selected", clip: servedOneHandedWaitClip, key: "WaitAnimName[1]", gaps: ["skill-anim-post-wait-combat-flag-unstaged",
    "skill-anim-post-wait-rate-unresolved:pawn+0x6b4", "skill-anim-post-wait-start-untraced:UpdateMovementAnimation"] } };
const liveCapturePlayAnimRate = 1.0492424965;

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

async function withContext(browser: import("@playwright/test").Browser, contextOptions: BrowserContextOptions, check: (page: Page) => Promise<void>) {
  const context = await browser.newContext(contextOptions);
  try { await check(await context.newPage()); } finally { await context.close(); }
}

test.describe("Power Strike cast in the sandbox from the shared native store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "run without NATIVE_STORE_ROOT so /l2 serves the shared store that holds skill 3 level 1");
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

    test(`plays the SpAtk01 clip of the caster's weapon type for 3:1 and names the bare-handed gap at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, contextOptions, async page => {
        const { pageErrors } = await castPowerStrike(page);
        const bareHanded = await settledSkillAnimationOfCast(page, 1);
        expect(bareHanded.selection).toEqual(bareHandedSkillAnimationGap);
        expect(bareHanded.activeClip).not.toBe(servedOneHandedSkillClip);
        await page.evaluate(weapon => window.__nativeSlice!.dispatch({ type: "equip-item", ...weapon }), servedHandnessOneWeapon);
        await castFromPicker(page, powerStrike);
        expect(await settledSkillAnimationOfCast(page, 2)).toEqual({ selection: oneHandedSkillAnimationSelection, activeClip: servedOneHandedSkillClip });
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-clip-${viewportName}.png`) });
        await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().skillCast?.animation.schedule), { timeout: sandboxCastNoteTimeout })
          .toMatchObject({ status: "scheduled", transitions: [{ kind: "init" }, { kind: "shot", trigger: "attack-shot-notify" }, { kind: "ended", reason: "slice-end" }] });
        const schedule = await page.evaluate(() => window.__nativeSlice!.snapshot().skillCast!.animation.schedule);
        expect(schedule?.status === "scheduled" && Math.fround(schedule.magicSpeed)).toBe(Math.fround(liveCapturePlayAnimRate));
        expect(await page.evaluate(() => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")?.playback?.activeClip))
          .toBe(servedOneHandedWaitClip);
        expect(pageErrors).toEqual([]);
      });
    });
  }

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
