import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout } from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const greaterMusverenTargetId = "native-musveren";
const servedBareHandedSliceClips = ["CastMid_MFighter", "CastEnd_MFighter", "MagicThrow_MFighter"];
const servedBareHandedWaitClip = "Wait_Hand_MFighter";
const verifiedIceBoltAniDuesSeconds = [1.92994344, 2.34660983, 3.87994313];
const verifiedIceBoltShotTimeSeconds = 2.84660983;
const verifiedIceBoltRate = 1;
const f32Digits = 6;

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

async function withContext(browser: import("@playwright/test").Browser, contextOptions: BrowserContextOptions, check: (page: Page) => Promise<void>) {
  const context = await browser.newContext(contextOptions);
  try { await check(await context.newPage()); } finally { await context.close(); }
}

test.describe("Ice Bolt cast animation in the sandbox from the shared native store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "run without NATIVE_STORE_ROOT so /l2 serves the shared store that holds skill 1184 level 1");
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  for (const [label, contextOptions, viewportName] of [
    ["1440 x 900", { viewport: desktopViewport }, "1440x900"],
    ["932 x 430 on a landscape touch phone", landscapePhone, "932x430"],
  ] as const) {
    test(`schedules the bare-handed CastMid, looped CastEnd and MagicThrow slices of 1184:1 at the Greater Musveren and returns to the wait clip at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, contextOptions, async page => {
        const pageErrors = await openSandboxTab(page);
        await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 1184, level: 1, targetId }), greaterMusverenTargetId);
        const animation = await iceBoltScheduleOfFirstCast(page);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-1184-1-${viewportName}.png`) });
        expect(animation).toMatchObject({ skill: "1184:1", token: "f", played: 1, selection: { status: "selected", weaponTypeName: "WT_HAND", flexibleSlice: 1 } });
        const schedule = animation.schedule;
        if (schedule?.status !== "scheduled") throw new Error(`Ice Bolt was not scheduled: ${schedule?.reason ?? "no schedule"}`);
        expect(schedule.slices.map(slice => [slice.clip, slice.loop])).toEqual([[servedBareHandedSliceClips[0], false], [servedBareHandedSliceClips[1], true],
          [servedBareHandedSliceClips[2], false]]);
        expect(schedule).toMatchObject({ magicSpeed: verifiedIceBoltRate, flexibleSlice: 1, shotSlice: 2 });
        schedule.aniDuesSeconds.forEach((dueSeconds, index) => expect(dueSeconds).toBeCloseTo(verifiedIceBoltAniDuesSeconds[index]!, f32Digits));
        expect(schedule.shotTimeSeconds).toBeCloseTo(verifiedIceBoltShotTimeSeconds, f32Digits);
        expect(await transitionsOnceEnded(page)).toEqual(["init", `slice:${servedBareHandedSliceClips[1]}`, `slice:${servedBareHandedSliceClips[2]}`, "shot:2",
          "ended:slice-end"]);
        await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")?.playback?.activeClip),
          { timeout: sandboxCastNoteTimeout }).toBe(servedBareHandedWaitClip);
        if (viewportName === "932x430") await expectNoHorizontalScrollOnPortraitPhone(page);
        expect(pageErrors).toEqual([]);
      });
    });
  }
});
