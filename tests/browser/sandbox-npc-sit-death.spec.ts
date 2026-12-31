import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { pressNpcLocomotion, sandboxControlVisibleTimeout, spawnedNpc, spawnNpcFromPicker } from "./support/npcLocomotionPicker";
import { sandboxWorldReadyTimeout, showSandboxTab } from "./support/sandboxCastPicker";
import { expectKeySelection, npcLocomotionRow, type DecidedSelection, type ObservedSelection } from "./support/servedNpcFamilyKeyExpectations";
import { expectedSelectionOfKey, familyKey, type ServedNpcProfile } from "./support/servedNpcFamilyKeys";
import { servedNpcProfilesWithModelsOfStore } from "./support/servedNpcProfilesOfStore";
import { despawnEntity, despawnServedGreaterMusveren, framePawn, withNativeWorldPage } from "./support/spawnedPawnPage";

const servedStoreRoot = resolve("public/l2");
const sitDeathEvidenceDirectory = resolve("artifacts/npc-evidence");
const rw3SitDeathCitation = "rea-deliveries/20261229-sit-death-rw3 q1.json f388d0c2 RW3-1";
const modelLoadTimeout = 120_000;
const obliqueViewRadians = Math.PI / 4;
const handlessWeaponType = 0;
const sitDeathFamilies = ["SitAnimName", "SitWaitAnimName", "SitDeathAnimName", "SitDeathWaitAnimName"] as const;

const bindsEverySitDeathKey = (profile: ServedNpcProfile) => sitDeathFamilies
  .every(family => expectedSelectionOfKey(profile, familyKey(family, handlessWeaponType)).kind === "play");

function servedSitDeathNpc(): ServedNpcProfile | null {
  if (!existsSync(resolve(servedStoreRoot, "catalog.json"))) return null;
  return servedNpcProfilesWithModelsOfStore(servedStoreRoot).find(bindsEverySitDeathKey) ?? null;
}

async function screenshotNpc(page: Page, entityId: string, name: string): Promise<void> {
  await page.getByTestId("dev-sheet-toggle").click();
  await framePawn(page, await spawnedNpc(page, entityId), obliqueViewRadians);
  await page.screenshot({ path: resolve(sitDeathEvidenceDirectory, name) });
  await page.getByTestId("dev-sheet-toggle").click();
}

async function pressWaitPoseSitForNpc(page: Page, entityId: string): Promise<void> {
  await page.getByTestId("sandbox-wait-pose-reread").click();
  await page.getByTestId("sandbox-wait-pose-player").locator("select").selectOption(entityId);
  const sit = page.getByTestId("sandbox-wait-pose-sit");
  await expect(sit).toBeVisible({ timeout: sandboxControlVisibleTimeout });
  await sit.click();
  await expect(page.getByTestId("sandbox-wait-pose-note")).toHaveText(new RegExp(` sent for ${entityId}$`));
}

async function sitThenDie(page: Page, profile: ServedNpcProfile, device: string): Promise<void> {
  const entityId = await spawnNpcFromPicker(page, profile.npcId, 0, modelLoadTimeout);
  await expect.poll(async () => (await npcLocomotionRow(page, entityId))?.weaponType, { timeout: modelLoadTimeout })
    .toEqual({ status: "resolved", weaponType: handlessWeaponType });
  const expectKey = (family: string, playedSelection: ObservedSelection, decidedSelection: DecidedSelection) =>
    expectKeySelection(page, entityId, profile, familyKey(family, handlessWeaponType), playedSelection, decidedSelection, modelLoadTimeout);
  await expectKey("WaitAnimName", "standingWait", "standingWait");
  await pressWaitPoseSitForNpc(page, entityId);
  await expectKey("SitAnimName", "waitTypeTransition", "waitTypeTransition");
  await expectKey("SitWaitAnimName", "playWaiting", "standingWait");
  await pressNpcLocomotion(page, "die", entityId);
  await expectKey("SitDeathAnimName", "waitTypeTransition", "waitTypeTransition");
  await expectKey("SitDeathWaitAnimName", "playWaiting", "standingWait");
  await screenshotNpc(page, entityId, `npc-${profile.npcId}-sit-death-wait-${device}.png`);
  await despawnEntity(page, entityId);
}

test.describe(`a served NPC that sits and then dies plays SitDeathAnimName and SitDeathWaitAnimName (${rw3SitDeathCitation})`, () => {
  for (const [device, options] of [["1440x900", { viewport: desktopViewport }], ["932x430", landscapePhone]] as const) {
    test(`sits, dies at WaitType 0 and loops its sit death wait on the served family keys at ${device}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + modelLoadTimeout * 8);
      const profile = servedSitDeathNpc();
      test.skip(profile === null, "no served NPC profile with a model binds SitAnimName, SitWaitAnimName, SitDeathAnimName and SitDeathWaitAnimName at CurWeaponType 0");
      mkdirSync(sitDeathEvidenceDirectory, { recursive: true });
      await withNativeWorldPage(browser, options, async page => {
        await despawnServedGreaterMusveren(page);
        await showSandboxTab(page);
        await sitThenDie(page, profile!, device);
        if (device === "932x430") await expectNoHorizontalScrollOnPortraitPhone(page);
      });
    });
  }
});
