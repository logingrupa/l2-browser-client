import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport } from "./browserViewports";
import { equipServedHandnessOneWeapon } from "./support/powerStrikeDispatchCast";
import { servedLocalPlayerGaitClipsCarryingFootstepNotifies } from "./support/servedGaitFootstepClips";
import { sandboxWorldReadyTimeout } from "./support/sandboxCastPicker";
import { sandboxStartRoute } from "./nativeSandboxRoute";

const evidenceDirectory = resolve("artifacts/locomotion-evidence");
const localPlayerId = "local-player";
const clipSettleTimeout = 30_000;
const servedLegArmor = { slot: "body-part:11", itemId: 1103 } as const;
const servedFMagicProfileId = "character-9";
const capturedBow = { slot: "body-part:14", itemId: 13 } as const;
const capturedSword = { slot: "body-part:7", itemId: 7826 } as const;
const capturedShield = { slot: "body-part:8", itemId: 20 } as const;

async function openWorld(page: Page, route: string): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(route);
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: sandboxWorldReadyTimeout });
  return pageErrors;
}

const localPlayerActiveClip = (page: Page) => page.evaluate(id =>
  window.__nativeSlice!.snapshot().entities.find(entity => entity.id === id)?.playback?.activeClip ?? null, localPlayerId);
const pawnLocomotion = (page: Page) => page.evaluate(() => window.__nativeSlice!.snapshot().pawnLocomotion ?? null);
const setLocalPlayerAnimation = (page: Page, animation: "idle" | "run") =>
  page.evaluate(state => window.__nativeSlice!.dispatch({ type: "set-animation", animation: state }), animation);
type HandSlotItem = { readonly slot: "body-part:7" | "body-part:8" | "body-part:14"; readonly itemId: number | null };
const equipLocalPlayerItems = (page: Page, items: readonly HandSlotItem[]) =>
  page.evaluate(equipped => { for (const item of equipped) window.__nativeSlice!.dispatch({ type: "equip-item", ...item }); }, items);
const setLocalPlayerAutoAttack = (page: Page, active: boolean) =>
  page.evaluate(isActive => window.__nativeSlice!.dispatch({ type: "set-auto-attack", active: isActive }), active);

async function expectLocalPlayerClip(page: Page, clip: string): Promise<void> {
  await expect.poll(() => localPlayerActiveClip(page), { timeout: clipSettleTimeout }).toBe(clip);
}

test.describe("local player run and standing wait by CurWeaponType on the served store", () => {
  test.use({ viewport: desktopViewport });
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  test("plays Wait_Hand, then Walk_Hand until the chargrp walkanimframe run start and Run_Hand after it bare-handed, switches to Run_1HS mid-run after equipping 7826, keeps it beside a leg armor, waits on Wait_1HS, "
    + "and on AtkWaitAnimName[1] between AutoAttackStart and AutoAttackStop", async ({ page }) => {
    test.setTimeout(sandboxWorldReadyTimeout + clipSettleTimeout * 8);
    const pageErrors = await openWorld(page, sandboxStartRoute);
    await expectLocalPlayerClip(page, "Wait_Hand_MFighter");
    await expect.poll(async () => (await pawnLocomotion(page))?.namedGaps.map(gap => gap.name), { timeout: clipSettleTimeout })
      .not.toContain("pawn-construction-clip-profile-wait-index-zero");
    expect(await page.evaluate(() => window.__nativeSlice!.snapshot().nativeAudio?.footsteps.definitions))
      .toBe((await servedLocalPlayerGaitClipsCarryingFootstepNotifies(page)).length);
    expect(await pawnLocomotion(page)).toMatchObject({ lastPlayed: { walk: null, run: null },
      runStart: { kind: "walks-until-limit", walkAnimFrameInMove: 12, limitSeconds: 0.4 } });
    await setLocalPlayerAnimation(page, "run");
    await expectLocalPlayerClip(page, "Run_Hand_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ lastPlayed: { walk: { key: "WalkAnimName[0]", clip: "Walk_Hand_MFighter" },
      run: { key: "RunAnimName[0]", clip: "Run_Hand_MFighter" } } });
    expect((await pawnLocomotion(page))?.namedGaps.map(gap => gap.name)).not.toContain("chargrp-walk-anim-frame-unserved");
    await equipServedHandnessOneWeapon(page);
    await expectLocalPlayerClip(page, "Run_1HS_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ lastPlayed: { run: { key: "RunAnimName[1]", clip: "Run_1HS_MFighter" } } });
    await page.evaluate(armor => window.__nativeSlice!.dispatch({ type: "equip-item", ...armor }), servedLegArmor);
    await page.evaluate(() => new Promise(settled => requestAnimationFrame(() => requestAnimationFrame(settled))));
    expect(await localPlayerActiveClip(page)).toBe("Run_1HS_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ lastPlayed: { run: { key: "RunAnimName[1]", clip: "Run_1HS_MFighter" } } });
    await page.screenshot({ path: resolve(evidenceDirectory, "run-1hs-1440x900.png") });
    await setLocalPlayerAnimation(page, "idle");
    await expectLocalPlayerClip(page, "Wait_1HS_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ lastPlayed: { standingWait: { key: "WaitAnimName[1]", clip: "Wait_1HS_MFighter" } } });
    expect(await pawnLocomotion(page)).toMatchObject({ combatStance: false, moveMultiplier: Math.fround(1.1),
      rates: { wait: { status: "served", rate: Math.fround(1.1) } } });
    const equippedGapNames = (await pawnLocomotion(page))?.namedGaps.map(gap => gap.name);
    expect(equippedGapNames).toEqual(expect.arrayContaining(["pawn-run-anim-rate-unserved", "pawn-wait-pose-unported"]));
    expect(equippedGapNames).not.toContain("move-multiplier-unserved");
    await page.screenshot({ path: resolve(evidenceDirectory, "wait-1hs-1440x900.png") });
    await setLocalPlayerAutoAttack(page, true);
    await expect.poll(async () => (await pawnLocomotion(page))?.lastPlayed.standingWait?.key, { timeout: clipSettleTimeout })
      .toBe("AtkWaitAnimName[1]");
    const combatWait = (await pawnLocomotion(page))?.lastPlayed.standingWait;
    if (!combatWait) throw new Error("The combat stance wait was not played.");
    await expectLocalPlayerClip(page, combatWait.clip);
    await page.screenshot({ path: resolve(evidenceDirectory, "atk-wait-1hs-1440x900.png") });
    await setLocalPlayerAutoAttack(page, false);
    await expectLocalPlayerClip(page, "Wait_1HS_MFighter");
    expect(pageErrors).toEqual([]);
  });

  test("waits on Wait_Bow_MFighter with bow 13 in the both-hands field and switches straight to Wait_1HS_MFighter with sword 7826 beside shield 20, "
    + "as eq1-q1 shows", async ({ page }) => {
    test.setTimeout(sandboxWorldReadyTimeout + clipSettleTimeout * 3);
    const pageErrors = await openWorld(page, sandboxStartRoute);
    await expectLocalPlayerClip(page, "Wait_Hand_MFighter");
    await equipLocalPlayerItems(page, [capturedBow]);
    await expectLocalPlayerClip(page, "Wait_Bow_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ lastPlayed: { standingWait: { key: "WaitAnimName[5]", clip: "Wait_Bow_MFighter" } } });
    await page.screenshot({ path: resolve(evidenceDirectory, "wait-bow-1440x900.png") });
    await equipLocalPlayerItems(page, [{ slot: capturedBow.slot, itemId: null }, capturedSword, capturedShield]);
    await expectLocalPlayerClip(page, "Wait_1HS_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ standingWait: { key: "WaitAnimName[1]" },
      lastPlayed: { standingWait: { key: "WaitAnimName[1]", clip: "Wait_1HS_MFighter" } } });
    expect((await pawnLocomotion(page))?.namedGaps.map(gap => gap.name)).not.toContain("pawn-weapon-type-unread");
    expect(pageErrors).toEqual([]);
  });

  test("names the FMagic run-anim-families-unavailable and wait-anim-families-unavailable gaps and keeps the construction clip on run", async ({ page }) => {
    test.setTimeout(sandboxWorldReadyTimeout + clipSettleTimeout * 2);
    const pageErrors = await openWorld(page, `${sandboxStartRoute}&character=${servedFMagicProfileId}`);
    const constructionClip = await localPlayerActiveClip(page);
    expect(constructionClip).not.toBeNull();
    await setLocalPlayerAnimation(page, "run");
    await expect.poll(async () => (await pawnLocomotion(page))?.run, { timeout: clipSettleTimeout })
      .toMatchObject({ status: "gap", reason: expect.stringMatching(/^run-anim-families-unavailable:/) });
    expect(await localPlayerActiveClip(page)).toBe(constructionClip);
    expect((await pawnLocomotion(page))?.namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["run-anim-families-unavailable",
      "wait-anim-families-unavailable", "pawn-construction-clip-profile-wait-index-zero"]));
    expect(pageErrors).toEqual([]);
  });
});
