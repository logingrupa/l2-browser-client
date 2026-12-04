import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport } from "./browserViewports";
import { equipServedHandnessOneWeapon } from "./support/powerStrikeDispatchCast";
import { sandboxWorldReadyTimeout } from "./support/sandboxCastPicker";
import { sandboxStartRoute } from "./nativeSandboxRoute";

const evidenceDirectory = resolve("artifacts/locomotion-evidence");
const localPlayerId = "local-player";
const clipSettleTimeout = 30_000;
const servedLegArmor = { slot: "body-part:11", itemId: 1103 } as const;
const servedFMagicProfileId = "character-9";
const servedMFighterFootstepClipCount = 7;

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

async function expectLocalPlayerClip(page: Page, clip: string): Promise<void> {
  await expect.poll(() => localPlayerActiveClip(page), { timeout: clipSettleTimeout }).toBe(clip);
}

test.describe("local player run and standing wait by CurWeaponType on the served store", () => {
  test.use({ viewport: desktopViewport });
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  test("plays Wait_Hand and Run_Hand bare-handed, switches to Run_1HS mid-run after equipping 7826, keeps it beside a leg armor, then waits on Wait_1HS", async ({ page }) => {
    test.setTimeout(sandboxWorldReadyTimeout + clipSettleTimeout * 6);
    const pageErrors = await openWorld(page, sandboxStartRoute);
    await expectLocalPlayerClip(page, "Wait_Hand_MFighter");
    expect(await page.evaluate(() => window.__nativeSlice!.snapshot().nativeAudio?.footsteps.definitions)).toBe(servedMFighterFootstepClipCount);
    await setLocalPlayerAnimation(page, "run");
    await expectLocalPlayerClip(page, "Run_Hand_MFighter");
    await equipServedHandnessOneWeapon(page);
    await expectLocalPlayerClip(page, "Run_1HS_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ run: { status: "play", key: "RunAnimName[1]", clip: "Run_1HS_MFighter" } });
    await page.evaluate(armor => window.__nativeSlice!.dispatch({ type: "equip-item", ...armor }), servedLegArmor);
    await page.evaluate(() => new Promise(settled => requestAnimationFrame(() => requestAnimationFrame(settled))));
    expect(await localPlayerActiveClip(page)).toBe("Run_1HS_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ run: { status: "play", key: "RunAnimName[1]", clip: "Run_1HS_MFighter" } });
    await page.screenshot({ path: resolve(evidenceDirectory, "run-1hs-1440x900.png") });
    await setLocalPlayerAnimation(page, "idle");
    await expectLocalPlayerClip(page, "Wait_1HS_MFighter");
    expect(await pawnLocomotion(page)).toMatchObject({ standingWait: { status: "play", key: "WaitAnimName[1]", clip: "Wait_1HS_MFighter" } });
    expect((await pawnLocomotion(page))?.namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["pawn-wait-pose-stance-untraced",
      "pawn-run-rate-unported", "pawn-wait-rate-tween-unported"]));
    await page.screenshot({ path: resolve(evidenceDirectory, "wait-1hs-1440x900.png") });
    expect(pageErrors).toEqual([]);
  });

  test("names the FMagic run-anim-families-unavailable gap and runs on its profile RunAnimName[0] clip", async ({ page }) => {
    test.setTimeout(sandboxWorldReadyTimeout + clipSettleTimeout * 2);
    const pageErrors = await openWorld(page, `${sandboxStartRoute}&character=${servedFMagicProfileId}`);
    await setLocalPlayerAnimation(page, "run");
    await expectLocalPlayerClip(page, "Run_Hand_FMagic");
    expect(await pawnLocomotion(page)).toMatchObject({ run: { status: "gap", reason: expect.stringMatching(/^run-anim-families-unavailable:/) } });
    expect(pageErrors).toEqual([]);
  });
});
