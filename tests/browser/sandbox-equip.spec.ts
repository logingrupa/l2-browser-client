import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatRigaTimestamp } from "../../scripts/check-machine-schedule.mjs";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { servedLaneCatalogSha256, writeLoadCheckRecord } from "./support/loadCheckRecordFile";
import { checkHarnessLoadKey } from "./support/loadCheckRecords";
import { drawnParts, expectArmorSlotOutcomeAsReported, localMeshType, primaryColumnRecord, servedArmorModels, servedCatalogModels, servedCatalogPath,
  settledArmorSlotsOfItem } from "./support/armorSlotOutcomes";
import type { BodyPartEquipmentSlot } from "../../src/world/worldTypes";

interface EquippableItem {
  readonly itemId: number;
  readonly slot: BodyPartEquipmentSlot;
  readonly bodyPart: number;
}

interface ServedCoverageRow { readonly key: string; readonly status: string; readonly reason: string | null }
interface ServedPlayerProfileManifest { readonly profiles: readonly { readonly chargrpIndex?: number }[] }
interface ServedCharacterGap { readonly characterTemplateIndex: number; readonly missingAssetDiagnostic: string }

const laneName = "actors";
const laneCatalogPath = resolve("artifacts/lane-store", laneName, "l2/catalog.json");
const evidenceDirectory = resolve("artifacts/item-evidence");
const worldReadyTimeout = 240_000;
const itemLoadTimeout = 90_000;
const weaponItemId = 1;
const rightHandRenderSlotAttachmentId = "render-slot:10";
const localPlayerId = "local-player";
const itemModelRecordIdPattern = /^interlude:item:(\d+):body-part:(\d+):(weapon|armor:\d+)$/;
const characterCatalogKeyPattern = /^character:(0|[1-9]\d*)$/;
const armorRenderFieldBodyParts: readonly number[] = [9, 10, 11, 12, 15, 16];
const portraitPhone = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };

test.skip(process.env.NATIVE_STORE_ROOT !== laneName, "run with NATIVE_STORE_ROOT=actors DEV_PORT=5175");
test.skip(!existsSync(laneCatalogPath), "the actors lane store has no catalog; run scripts/actors/convert_actors.py --item 1 first");

function itemModelsOfKind(models: readonly { readonly id: string }[], kind: "weapon" | "armor"): readonly EquippableItem[] {
  return models.flatMap((model): EquippableItem[] => {
    const match = itemModelRecordIdPattern.exec(model.id);
    if (!match || !match[3]!.startsWith(kind)) return [];
    const bodyPart = Number(match[2]);
    return [{ itemId: Number(match[1]), slot: `body-part:${bodyPart}`, bodyPart }];
  });
}

function weaponItem(itemId: number): EquippableItem {
  const models = (JSON.parse(readFileSync(laneCatalogPath, "utf8")) as { models: { id: string }[] }).models;
  const matches = itemModelsOfKind(models, "weapon").filter(item => item.itemId === itemId);
  if (matches.length !== 1) throw new Error(`the actors lane catalog holds ${matches.length} weapon records for item ${itemId}`);
  return matches[0]!;
}

async function firstServedArmorRenderFieldItem(page: Page): Promise<EquippableItem> {
  const armor = [...itemModelsOfKind(await servedCatalogModels(page), "armor")].filter(item => armorRenderFieldBodyParts.includes(item.bodyPart))
    .sort((left, right) => left.itemId - right.itemId || left.bodyPart - right.bodyPart)[0];
  if (!armor) throw new Error("the served catalog holds no converted armor record in an armor render field; run the items batch slice");
  return armor;
}

async function servedJson(request: APIRequestContext, path: string): Promise<unknown> {
  const response = await request.get(path);
  if (!response.ok()) throw new Error(`the dev server answered ${response.status()} for ${path}`);
  return response.json();
}

async function servedProfiledCharacterTemplateIndexes(request: APIRequestContext): Promise<ReadonlySet<number>> {
  const catalog = await servedJson(request, servedCatalogPath) as { readonly playerProfiles?: readonly { readonly manifest: string }[] };
  const manifests = await Promise.all((catalog.playerProfiles ?? []).map(record => servedJson(request, record.manifest)));
  return new Set((manifests as ServedPlayerProfileManifest[]).flatMap(manifest => manifest.profiles)
    .flatMap(profile => profile.chargrpIndex === undefined ? [] : [profile.chargrpIndex]));
}

async function firstServedCharacterGap(request: APIRequestContext): Promise<ServedCharacterGap | null> {
  const profiledIndexes = await servedProfiledCharacterTemplateIndexes(request);
  const coverage = await servedJson(request, "/l2/coverage.json") as { readonly rows: readonly ServedCoverageRow[] };
  const gaps = coverage.rows.flatMap((row): ServedCharacterGap[] => {
    const match = characterCatalogKeyPattern.exec(row.key);
    if (!match || row.status === "pass" || profiledIndexes.has(Number(match[1]))) return [];
    return [{ characterTemplateIndex: Number(match[1]), missingAssetDiagnostic: `${row.key} gap: ${row.reason}` }];
  });
  return gaps.sort((left, right) => left.characterTemplateIndex - right.characterTemplateIndex)[0] ?? null;
}

const entities = (page: Page) => page.evaluate(() => {
  if (!window.__nativeSlice) throw new Error("Native slice is not ready.");
  return window.__nativeSlice.snapshot().entities;
});

async function entity(page: Page, entityId: string) {
  const found = (await entities(page)).find(candidate => candidate.id === entityId);
  if (!found) throw new Error(`${entityId} is not in the snapshot`);
  return found;
}

async function openNativeRoute(page: Page): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto("/");
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: worldReadyTimeout });
  return pageErrors;
}

async function equip(page: Page, item: EquippableItem, entityId = localPlayerId): Promise<void> {
  await page.evaluate(command => window.__nativeSlice!.dispatch(command), { type: "equip-item", slot: item.slot, itemId: item.itemId, entityId } as const);
}

async function servedPlayerProfileRightHandBone(page: Page): Promise<string> {
  const classDefaults = await page.evaluate(() => window.__nativeSlice!.snapshot().playerProfile?.sourceEvidence.actorClassDefaults);
  const rightHandBone = typeof classDefaults === "object" && classDefaults !== null ? (classDefaults as Record<string, unknown>).RightHandBone : undefined;
  if (typeof rightHandBone !== "string" || !rightHandBone) throw new Error("the served player profile has no actorClassDefaults RightHandBone");
  return rightHandBone;
}

async function expectWeaponUnderHandAnchor(page: Page): Promise<void> {
  const rightHandBone = await servedPlayerProfileRightHandBone(page);
  await expect.poll(async () => {
    const attachment = (await entity(page, localPlayerId)).attachments.find(candidate => candidate.id === rightHandRenderSlotAttachmentId);
    return attachment ? { status: attachment.status, boneName: attachment.boneName, meshes: attachment.attachedMeshNames.length > 0 } : null;
  }, { timeout: itemLoadTimeout }).toEqual({ status: "ready", boneName: rightHandBone, meshes: true });
}

async function equipWeaponAndArmorOnTheLocalPlayer(page: Page): Promise<EquippableItem> {
  const weapon = weaponItem(weaponItemId), armor = await firstServedArmorRenderFieldItem(page);
  await equip(page, weapon);
  await expectWeaponUnderHandAnchor(page);
  const partsBeforeEquip = await drawnParts(page, localPlayerId);
  const expectedRecord = primaryColumnRecord(await servedArmorModels(page, armor.itemId, armor.bodyPart), await localMeshType(page));
  await equip(page, armor);
  for (const outcome of await settledArmorSlotsOfItem(page, localPlayerId, armor.itemId)) {
    const reported = await expectArmorSlotOutcomeAsReported(page, localPlayerId, armor.itemId, outcome, expectedRecord, partsBeforeEquip);
    test.info().annotations.push({ type: `item ${armor.itemId} ${armor.slot} render slot ${outcome.slot}`, description: reported });
  }
  await expectWeaponUnderHandAnchor(page);
  return armor;
}

test.describe("equip by item id on the native route at 1440 x 900", () => {
  test.use({ viewport: desktopViewport });

  test("equips item 1 on the local player and shows its weapon mesh under the hand anchor", async ({ page, baseURL }) => {
    test.setTimeout(worldReadyTimeout + itemLoadTimeout * 2);
    if (baseURL === undefined) throw new Error("the Playwright project has no baseURL");
    const pageErrors = await openNativeRoute(page);
    const weapon = weaponItem(weaponItemId);
    await equip(page, weapon);
    await expectWeaponUnderHandAnchor(page);
    expect((await entity(page, localPlayerId)).missingAssetDiagnostic).toBeNull();
    expect(pageErrors).toEqual([]);
    const outcome = await checkHarnessLoadKey(page, `item:${weaponItemId}`);
    expect(outcome.status).toBe("pass");
    writeLoadCheckRecord(laneName, await servedLaneCatalogSha256(baseURL), { key: `item:${weaponItemId}`, ...outcome, atRiga: formatRigaTimestamp(new Date()) });
  });

  test("shows converted armor as the armor slot owner reports it and keeps a generated character marker at its character gap", async ({ page, request }) => {
    test.setTimeout(worldReadyTimeout + itemLoadTimeout * 4);
    const characterGap = await firstServedCharacterGap(request);
    test.skip(characterGap === null, "no character key is a gap in the served catalog and coverage, so no generated character marker can be checked");
    const { characterTemplateIndex, missingAssetDiagnostic } = characterGap!;
    const characterEntityIdPrefix = `character-${characterTemplateIndex}-`;
    const spawnedCharacter = async () => (await entities(page)).find(candidate => candidate.id.startsWith(characterEntityIdPrefix));
    const pageErrors = await openNativeRoute(page);
    const armor = await equipWeaponAndArmorOnTheLocalPlayer(page);
    await page.evaluate(index => window.__nativeSlice!.dispatch({ type: "spawn-character", characterTemplateIndex: index }), characterTemplateIndex);
    await expect.poll(async () => (await spawnedCharacter())?.missingAssetDiagnostic ?? null, { timeout: itemLoadTimeout }).toBe(missingAssetDiagnostic);
    const character = (await spawnedCharacter())!;
    await equip(page, armor, character.id);
    expect((await entity(page, character.id)).missingAssetDiagnostic).toBe(character.missingAssetDiagnostic);
    mkdirSync(evidenceDirectory, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDirectory, "equip-weapon-armor-1440x900.png") });
    expect(pageErrors).toEqual([]);
  });
});

test.describe("equip by item id on the native route at 932 x 430 on a landscape touch phone", () => {
  test.use(landscapePhone);

  test("shows the weapon at the hand anchor and the armor as the armor slot owner reports it", async ({ page }) => {
    test.setTimeout(worldReadyTimeout + itemLoadTimeout * 3);
    const pageErrors = await openNativeRoute(page);
    await equipWeaponAndArmorOnTheLocalPlayer(page);
    mkdirSync(evidenceDirectory, { recursive: true });
    await page.screenshot({ path: resolve(evidenceDirectory, "equip-weapon-armor-932x430.png") });
    expect(pageErrors).toEqual([]);
  });
});

test.describe("equip by item id on the native route at 430 x 932 portrait", () => {
  test.use(portraitPhone);

  test("has no horizontal scroll with a weapon and armor equipped", async ({ page }) => {
    test.setTimeout(worldReadyTimeout + itemLoadTimeout * 3);
    await openNativeRoute(page);
    await equipWeaponAndArmorOnTheLocalPlayer(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
