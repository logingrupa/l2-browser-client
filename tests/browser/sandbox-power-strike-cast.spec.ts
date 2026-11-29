import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { castFromPicker, openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout } from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const powerStrike = { skillId: 3, level: 1, key: "skill:3:1" };
const servedPowerStrikeHitTimeMilliseconds = 1080;
const portraitPhone = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };

async function castPowerStrike(page: Page) {
  const pageErrors = await openSandboxTab(page);
  await castFromPicker(page, powerStrike);
  await expect.poll(() => page.evaluate(() => window.__nativeSlice?.snapshot().skillCast?.casts ?? 0), { timeout: sandboxCastNoteTimeout }).toBeGreaterThan(0);
  const skillCast = await page.evaluate(() => window.__nativeSlice!.snapshot().skillCast!);
  return { pageErrors, skillCast };
}

async function withContext(browser: import("@playwright/test").Browser, contextOptions: BrowserContextOptions, check: (page: Page) => Promise<void>) {
  const context = await browser.newContext(contextOptions);
  try { await check(await context.newPage()); } finally { await context.close(); }
}

test.describe("Power Strike cast in the sandbox from the shared native store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "run without NATIVE_STORE_ROOT so /l2 serves the shared store that holds skill 3 level 1");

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
        mkdirSync(evidenceDirectory, { recursive: true });
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-hit-time-${viewportName}.png`) });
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
