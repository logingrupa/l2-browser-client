import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { sandboxStartRoute } from "./nativeSandboxRoute";
import { drawnParts, expectBoundCell, expectDefaultDrawnWithGap, localMeshType, meshTypeOfProfile, primaryColumnRecord,
  servedArmorModels, settledArmorSlotsOfItem, type ArmorSlotOutcome, type DrawnPart } from "./support/armorSlotOutcomes";
import { loadMaterialOfName, materialExportOfLoad } from "../../src/assets/native/nativeMaterialLoadOfName";

const evidenceDirectory = resolve("artifacts/item-evidence");
const worldReadyTimeout = 240_000;
const armorSettleTimeout = 90_000;
const localPlayerId = "local-player";
const armorMeshTypeUnservedReason = "armor-mesh-type-unserved";
const ffighterClassName = "LineageWarrior.FFighter";
const chestItem = { itemId: 22, bodyPart: 10, renderSlot: 2 } as const;
const bootsItem = { itemId: 1124, bodyPart: 12, renderSlot: 0 } as const;
type ArmorItem = typeof chestItem | typeof bootsItem;

async function openWorld(page: Page): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(sandboxStartRoute);
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: worldReadyTimeout });
  return pageErrors;
}

async function spawnFFighter(page: Page): Promise<{ readonly entityId: string; readonly meshType: number }> {
  const profile = await page.evaluate(className => {
    const served = window.__nativeSlice!.snapshot().servedPlayerProfiles?.find(candidate => candidate.name === className && candidate.chargrpIndex !== undefined);
    if (!served) throw new Error(`The served player profiles hold no ${className} with a chargrp index.`);
    return { chargrpIndex: served.chargrpIndex!, sourceEvidence: served.sourceEvidence };
  }, ffighterClassName);
  const entityIdPrefix = `character-${profile.chargrpIndex}-`;
  await page.evaluate(index => window.__nativeSlice!.dispatch({ type: "spawn-character", characterTemplateIndex: index }), profile.chargrpIndex);
  await expect.poll(async () => page.evaluate(prefix => window.__nativeSlice!.snapshot().entities
    .some(entity => entity.id.startsWith(prefix) && entity.hasNativeModel), entityIdPrefix), { timeout: armorSettleTimeout }).toBe(true);
  const entityId = await page.evaluate(prefix => window.__nativeSlice!.snapshot().entities.find(entity => entity.id.startsWith(prefix))!.id, entityIdPrefix);
  return { entityId, meshType: meshTypeOfProfile(profile.sourceEvidence) };
}

const equipArmor = (page: Page, item: ArmorItem, entityId = localPlayerId) => page.evaluate(({ bodyPart, itemId, entityId }) => {
  window.__nativeSlice!.dispatch({ type: "equip-item", slot: `body-part:${bodyPart}`, itemId, ...entityId === "local-player" ? {} : { entityId } });
}, { bodyPart: item.bodyPart, itemId: item.itemId, entityId });

async function settledArmorSlot(page: Page, item: ArmorItem, entityId = localPlayerId): Promise<ArmorSlotOutcome> {
  const outcome = (await settledArmorSlotsOfItem(page, entityId, item.itemId)).find(candidate => candidate.slot === item.renderSlot);
  if (outcome === undefined) throw new Error(`Render slot ${item.renderSlot} does not carry item ${item.itemId}.`);
  return outcome;
}

async function equipAndSettle(page: Page, item: ArmorItem, entityId = localPlayerId): Promise<{ readonly outcome: ArmorSlotOutcome; readonly partsBeforeEquip: readonly DrawnPart[] }> {
  const partsBeforeEquip = await drawnParts(page, entityId);
  await equipArmor(page, item, entityId);
  return { outcome: await settledArmorSlot(page, item, entityId), partsBeforeEquip };
}

async function expectServedChestOutcome(page: Page, entityId: string, meshType: number): Promise<string> {
  const { outcome, partsBeforeEquip } = await equipAndSettle(page, chestItem, entityId);
  const record = primaryColumnRecord(await servedArmorModels(page, chestItem.itemId, chestItem.bodyPart), meshType);
  if (record === null) {
    await expectDefaultDrawnWithGap(page, entityId, chestItem.itemId, outcome, `armor-column-record-absent:${chestItem.itemId}:${2 * meshType}`, partsBeforeEquip);
    return "armor-column-record-absent";
  }
  if (record.armorMeshType === undefined) {
    await expectDefaultDrawnWithGap(page, entityId, chestItem.itemId, outcome, armorMeshTypeUnservedReason, partsBeforeEquip);
    return armorMeshTypeUnservedReason;
  }
  await expectBoundCell(page, entityId, record, outcome, partsBeforeEquip);
  return "bound";
}

async function expectServedBootsOutcome(page: Page, meshType: number): Promise<string> {
  const { outcome, partsBeforeEquip } = await equipAndSettle(page, bootsItem);
  const record = primaryColumnRecord(await servedArmorModels(page, bootsItem.itemId, bootsItem.bodyPart), meshType);
  if (record === null) throw new Error(`The served catalog holds no item ${bootsItem.itemId} record for mesh type ${meshType}.`);
  if (record.armorMeshType === undefined) {
    await expectDefaultDrawnWithGap(page, localPlayerId, bootsItem.itemId, outcome, armorMeshTypeUnservedReason, partsBeforeEquip);
    return armorMeshTypeUnservedReason;
  }
  const cell = record.armorMeshType.cells?.find(candidate => candidate.element === 0);
  if (cell === undefined || cell.primaryMesh === null || cell.primaryTexture === null) throw new Error(`The served ${record.id} has no element 0 cell with a mesh and a texture.`);
  const textureLoad = loadMaterialOfName(cell.primaryTexture), textureExport = materialExportOfLoad(textureLoad);
  if (textureExport === null) throw new Error(`The resolver loads ${textureLoad.status} for the item ${bootsItem.itemId} texture ${cell.primaryTexture}.`);
  expect(outcome).toMatchObject({ status: "bound", armorSourceObject: cell.primaryMesh, primaryTextureLoad: textureLoad.status });
  expect(outcome.materialZeroObject?.toLowerCase()).toBe(textureExport.object.toLowerCase());
  await expectBoundCell(page, localPlayerId, record, outcome, partsBeforeEquip);
  return `${textureLoad.status} ${textureExport.materialClass} ${textureExport.object} export ${textureExport.exportIndex}`;
}

async function openArmorSheet(page: Page): Promise<void> {
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByTestId("dev-tab-character").click();
  await expect(page.getByTestId("native-armor-slots")).toContainText(`slot ${chestItem.renderSlot} · `);
}

test.describe("armor render slots 0 to 3 on the served store", () => {
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  test.describe("at 1440 x 900", () => {
    test.use({ viewport: desktopViewport });

    test("draws item 22 on the MFighter chest field body-part:10 as the resolver decides, one sheet line per slot", async ({ page }) => {
      test.setTimeout(worldReadyTimeout + armorSettleTimeout * 2);
      const pageErrors = await openWorld(page);
      const chestOutcome = await expectServedChestOutcome(page, localPlayerId, await localMeshType(page));
      test.info().annotations.push({ type: "item 22 MFighter", description: chestOutcome });
      await openArmorSheet(page);
      await expect(page.getByTestId("native-armor-slots")).toContainText("slot 0 · ");
      await expect(page.getByTestId("native-armor-slots")).toContainText("slot 3 · ");
      await page.screenshot({ path: resolve(evidenceDirectory, "armor-22-mfighter-1440x900.png") });
      await expectNoHorizontalScrollOnPortraitPhone(page);
      expect(pageErrors).toEqual([]);
    });

    test("names the absent FFighter column record of item 22 or binds it once served", async ({ page }) => {
      test.setTimeout(worldReadyTimeout + armorSettleTimeout * 3);
      const pageErrors = await openWorld(page);
      const ffighter = await spawnFFighter(page);
      const chestOutcome = await expectServedChestOutcome(page, ffighter.entityId, ffighter.meshType);
      test.info().annotations.push({ type: "item 22 FFighter", description: chestOutcome });
      await page.screenshot({ path: resolve(evidenceDirectory, "armor-22-ffighter-1440x900.png") });
      expect(pageErrors).toEqual([]);
    });

    test("draws boots 1124 on the MFighter feet field body-part:12 with the texture export the resolver loads, the default boots hidden", async ({ page }) => {
      test.setTimeout(worldReadyTimeout + armorSettleTimeout * 2);
      const pageErrors = await openWorld(page);
      const bootsOutcome = await expectServedBootsOutcome(page, await localMeshType(page));
      test.info().annotations.push({ type: "item 1124 MFighter", description: bootsOutcome });
      await page.screenshot({ path: resolve(evidenceDirectory, "armor-1124-mfighter-1440x900.png") });
      expect(pageErrors).toEqual([]);
    });
  });

  test.describe("at 932 x 430 landscape", () => {
    test.use(landscapePhone);

    test("draws item 22 and boots 1124 on the MFighter on the landscape phone", async ({ page }) => {
      test.setTimeout(worldReadyTimeout + armorSettleTimeout * 3);
      const pageErrors = await openWorld(page);
      const meshType = await localMeshType(page);
      await expectServedChestOutcome(page, localPlayerId, meshType);
      await expectServedBootsOutcome(page, meshType);
      await openArmorSheet(page);
      await page.screenshot({ path: resolve(evidenceDirectory, "armor-22-1124-mfighter-932x430.png") });
      expect(pageErrors).toEqual([]);
    });
  });
});
