import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { sandboxStartRoute } from "./nativeSandboxRoute";

const evidenceDirectory = resolve("artifacts/item-evidence");
const worldReadyTimeout = 240_000;
const armorSettleTimeout = 90_000;
const localPlayerId = "local-player";
const servedCatalogPath = "/l2/catalog.json";
const armorMeshTypeUnservedReason = "armor-mesh-type-unserved";
const ffighterClassName = "LineageWarrior.FFighter";
const chestItem = { itemId: 22, bodyPart: 10, renderSlot: 2 } as const;
const bootsItem = { itemId: 1124, bodyPart: 12, renderSlot: 0 } as const;
type ArmorItem = typeof chestItem | typeof bootsItem;

interface ServedArmorCell { readonly element: number; readonly primaryMesh: string | null; readonly primaryTexture: string | null }
interface ServedArmorModel { readonly id: string; readonly armorMeshType?: { readonly cells: readonly ServedArmorCell[] | null } }
interface ArmorSlotOutcome {
  readonly status: string; readonly itemId: number | null; readonly defaultSourceObject: string | null; readonly catalogId: string | null;
  readonly armorSourceObject: string | null; readonly primaryTexture: string | null; readonly materialZeroObject: string | null; readonly gap: string | null;
}

interface DrawnPart { readonly name: string; readonly enabled: boolean; readonly material: string | null }

const objectNameOf = (qualifiedName: string | null) => qualifiedName?.split(".").at(-1)?.toLowerCase() ?? null;
const partNameOf = (sourceObject: string) => sourceObject.split(".").at(-1)!;

async function openWorld(page: Page): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(sandboxStartRoute);
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: worldReadyTimeout });
  return pageErrors;
}

async function servedArmorModels(page: Page, itemId: number, bodyPart: number): Promise<readonly ServedArmorModel[]> {
  const answer = await page.request.get(servedCatalogPath);
  if (!answer.ok()) throw new Error(`The dev server answered ${answer.status()} for ${servedCatalogPath}.`);
  const catalog = await answer.json() as { models?: ServedArmorModel[] };
  if (!Array.isArray(catalog.models)) throw new Error(`The served ${servedCatalogPath} has no models list.`);
  return catalog.models.filter(model => model.id.startsWith(`interlude:item:${itemId}:body-part:${bodyPart}:armor:`));
}

function primaryColumnRecord(models: readonly ServedArmorModel[], meshType: number): ServedArmorModel | null {
  return models.find(model => model.id.endsWith(`:armor:${2 * meshType}`)) ?? null;
}

const meshTypeOfProfile = (sourceEvidence: unknown): number => {
  const families = (sourceEvidence as { animationFamilies?: { meshType?: unknown } }).animationFamilies;
  if (typeof families?.meshType !== "number") throw new Error("The served player profile has no animationFamilies meshType.");
  return families.meshType;
};

const localMeshType = async (page: Page) => meshTypeOfProfile(await page.evaluate(() => window.__nativeSlice!.snapshot().playerProfile?.sourceEvidence));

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
  let outcome: ArmorSlotOutcome | null = null;
  await expect.poll(async () => {
    outcome = await page.evaluate(({ entityId, renderSlot }) => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === entityId)
      ?.armorRenderSlots.find(slot => slot.slot === renderSlot) ?? null, { entityId, renderSlot: item.renderSlot });
    return outcome !== null && outcome.itemId === item.itemId && outcome.status !== "loading";
  }, { timeout: armorSettleTimeout }).toBe(true);
  return outcome!;
}

async function drawnParts(page: Page, entityId: string): Promise<readonly DrawnPart[]> {
  return page.evaluate(id => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === id)!.parts
    .map(part => ({ name: part.name, enabled: part.enabled, material: part.material })), entityId);
}

async function partsNamed(page: Page, entityId: string, partName: string): Promise<readonly DrawnPart[]> {
  return (await drawnParts(page, entityId)).filter(part => part.name === partName);
}

function defaultPartMaterial(partsBeforeEquip: readonly DrawnPart[], partName: string): string {
  const defaults = partsBeforeEquip.filter(part => part.name === partName);
  if (defaults.length !== 1 || !defaults[0]!.enabled || defaults[0]!.material === null) {
    throw new Error(`Before the equip the character draws ${defaults.length} parts named ${partName}, not one enabled default part with a material.`);
  }
  return defaults[0]!.material;
}

async function slotDiagnostic(page: Page, entityId: string): Promise<string> {
  return page.evaluate(id => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === id)?.missingAssetDiagnostic ?? "", entityId);
}

async function expectDefaultDrawnWithGap(page: Page, entityId: string, item: ArmorItem, outcome: ArmorSlotOutcome, gap: string,
  partsBeforeEquip: readonly DrawnPart[]): Promise<void> {
  expect(outcome).toMatchObject({ status: "default", itemId: item.itemId, gap: `item:${item.itemId} gap: ${gap}` });
  expect(await slotDiagnostic(page, entityId)).toContain(`slot ${item.renderSlot} item:${item.itemId} gap: ${gap}`);
  expect(outcome.defaultSourceObject).not.toBeNull();
  const defaultPartName = partNameOf(outcome.defaultSourceObject!);
  expect(await partsNamed(page, entityId, defaultPartName))
    .toEqual([{ name: defaultPartName, enabled: true, material: defaultPartMaterial(partsBeforeEquip, defaultPartName) }]);
}

async function expectBoundCell(page: Page, entityId: string, record: ServedArmorModel, outcome: ArmorSlotOutcome,
  partsBeforeEquip: readonly DrawnPart[]): Promise<void> {
  const cell = record.armorMeshType!.cells!.find(candidate => candidate.element === 0)!;
  expect(outcome).toMatchObject({ status: "bound", catalogId: record.id, primaryTexture: cell.primaryTexture, gap: null });
  expect(objectNameOf(outcome.armorSourceObject)).toBe(objectNameOf(cell.primaryMesh));
  expect(objectNameOf(outcome.materialZeroObject)).toBe(objectNameOf(cell.primaryTexture));
  const defaultPartName = partNameOf(outcome.defaultSourceObject!), armorPartName = partNameOf(outcome.armorSourceObject!);
  const defaultMaterial = defaultPartMaterial(partsBeforeEquip, defaultPartName);
  const parts = [...await partsNamed(page, entityId, defaultPartName), ...defaultPartName === armorPartName ? [] : await partsNamed(page, entityId, armorPartName)];
  const drawn = parts.filter(part => part.enabled), hidden = parts.filter(part => !part.enabled);
  expect(hidden).toEqual([{ name: defaultPartName, enabled: false, material: defaultMaterial }]);
  expect(drawn).toHaveLength(1);
  expect(drawn[0]!.name).toBe(armorPartName);
  expect(drawn[0]!.material).not.toBe(defaultMaterial);
  expect(drawn[0]!.material?.toLowerCase()).toContain(objectNameOf(outcome.materialZeroObject));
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
    await expectDefaultDrawnWithGap(page, entityId, chestItem, outcome, `armor-column-record-absent:${chestItem.itemId}:${2 * meshType}`, partsBeforeEquip);
    return "armor-column-record-absent";
  }
  if (record.armorMeshType === undefined) {
    await expectDefaultDrawnWithGap(page, entityId, chestItem, outcome, armorMeshTypeUnservedReason, partsBeforeEquip);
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
    await expectDefaultDrawnWithGap(page, localPlayerId, bootsItem, outcome, armorMeshTypeUnservedReason, partsBeforeEquip);
    return armorMeshTypeUnservedReason;
  }
  if (outcome.status === "bound") { await expectBoundCell(page, localPlayerId, record, outcome, partsBeforeEquip); return "bound"; }
  expect(outcome.gap).toMatch(new RegExp(`^item:${bootsItem.itemId} gap: `));
  await expectDefaultDrawnWithGap(page, localPlayerId, bootsItem, outcome, outcome.gap!.slice(`item:${bootsItem.itemId} gap: `.length), partsBeforeEquip);
  return outcome.gap!;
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

    test("draws boots 1124 on the MFighter feet field body-part:12 as the texture resolver decides", async ({ page }) => {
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
