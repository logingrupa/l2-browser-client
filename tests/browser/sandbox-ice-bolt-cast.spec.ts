import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout } from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const iceBoltTargetId = "native-musveren";
const servedBareHandedSliceClips = ["CastMid_MFighter", "CastEnd_MFighter", "MagicThrow_MFighter"];
const servedBareHandedWaitClip = "Wait_Hand_MFighter";
const verifiedIceBoltAniDuesSeconds = [1.92994344, 2.34660983, 3.87994313];
const verifiedIceBoltShotTimeSeconds = 2.84660983;

async function firstFrameWhoseTransitionsReach(page: Page, kind: string) {
  return page.evaluate(expectedKind => new Promise<string | null>(resolve => {
    const readEachFrame = () => {
      const snapshot = window.__nativeSlice!.snapshot(), schedule = snapshot.skillCast?.animation.schedule;
      if (schedule?.status !== "scheduled" || !schedule.transitions.some(transition => transition.kind === expectedKind)) { requestAnimationFrame(readEachFrame); return; }
      resolve(snapshot.entities.find(entity => entity.id === "local-player")?.playback?.activeClip ?? null);
    };
    readEachFrame();
  }), kind);
}


async function endedIceBoltSchedule(page: Page) {
  return page.evaluate(() => {
    const animation = window.__nativeSlice!.snapshot().skillCast!.animation, schedule = animation.schedule;
    if (schedule?.status !== "scheduled") throw new Error("Ice Bolt was not scheduled.");
    return { selection: animation.selection, clips: schedule.slices.map(slice => slice.clip), magicSpeed: schedule.magicSpeed,
      aniDuesSeconds: [...schedule.aniDuesSeconds], shotTimeSeconds: schedule.shotTimeSeconds, kinds: schedule.transitions.map(transition => transition.kind) };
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
    test(`plays the bare-handed CastMid, looped CastEnd and MagicThrow slices of 1184:1 on their AniDues and returns to the wait clip at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 2);
      await withContext(browser, contextOptions, async page => {
        const pageErrors = await openSandboxTab(page);
        await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 1184, level: 1, targetId }), iceBoltTargetId);
        expect(await firstFrameWhoseTransitionsReach(page, "slice")).toBe(servedBareHandedSliceClips[1]);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-1184-1-flexible-slice-${viewportName}.png`) });
        expect(await firstFrameWhoseTransitionsReach(page, "shot")).toBe(servedBareHandedSliceClips[2]);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-1184-1-shot-${viewportName}.png`) });
        await firstFrameWhoseTransitionsReach(page, "ended");
        const ended = await endedIceBoltSchedule(page);
        expect(ended.selection).toMatchObject({ status: "selected", weaponTypeName: "WT_HAND", flexibleSlice: 1 });
        expect(ended.clips).toEqual(servedBareHandedSliceClips);
        expect(ended.magicSpeed).toBe(1);
        ended.aniDuesSeconds.forEach((dueSeconds, index) => expect(dueSeconds).toBeCloseTo(verifiedIceBoltAniDuesSeconds[index]!, 6));
        expect(ended.shotTimeSeconds).toBeCloseTo(verifiedIceBoltShotTimeSeconds, 6);
        expect(ended.kinds).toEqual(["init", "slice", "slice", "shot", "ended"]);
        await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")?.playback?.activeClip),
          { timeout: sandboxCastNoteTimeout }).toBe(servedBareHandedWaitClip);
        if (viewportName === "932x430") await expectNoHorizontalScrollOnPortraitPhone(page);
        expect(pageErrors).toEqual([]);
      });
    });
  }
});
