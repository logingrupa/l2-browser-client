import { expect, type Page } from "@playwright/test";

export interface ServedArmorCell { readonly element: number; readonly primaryMesh: string | null; readonly primaryTexture: string | null }
export interface ServedArmorModel { readonly id: string; readonly armorMeshType?: { readonly cells: readonly ServedArmorCell[] | null } }
export interface ArmorSlotOutcome {
  readonly slot: number; readonly status: string; readonly itemId: number | null; readonly defaultSourceObject: string | null;
  readonly catalogId: string | null; readonly element: number | null; readonly armorSourceObject: string | null;
  readonly primaryTexture: string | null; readonly primaryTextureLoad: string | null; readonly materialZeroObject: string | null; readonly gap: string | null;
}
export interface DrawnPart { readonly name: string; readonly enabled: boolean; readonly material: string | null }

const armorSettleTimeout = 90_000;
export const servedCatalogPath = "/l2/catalog.json";

const objectNameOf = (qualifiedName: string | null) => qualifiedName?.split(".").at(-1)?.toLowerCase() ?? null;
const partNameOf = (sourceObject: string) => sourceObject.split(".").at(-1)!;
const itemGapPrefix = (itemId: number) => `item:${itemId} gap: `;

export async function servedCatalogModels(page: Page): Promise<readonly ServedArmorModel[]> {
  const answer = await page.request.get(servedCatalogPath);
  if (!answer.ok()) throw new Error(`The dev server answered ${answer.status()} for ${servedCatalogPath}.`);
  const catalog = await answer.json() as { models?: ServedArmorModel[] };
  if (!Array.isArray(catalog.models)) throw new Error(`The served ${servedCatalogPath} has no models list.`);
  return catalog.models;
}

export async function servedArmorModels(page: Page, itemId: number, bodyPart: number): Promise<readonly ServedArmorModel[]> {
  return (await servedCatalogModels(page)).filter(model => model.id.startsWith(`interlude:item:${itemId}:body-part:${bodyPart}:armor:`));
}

export interface ServedArmorRecordOfItem { readonly itemId: number; readonly bodyPart: number; readonly record: ServedArmorModel }

const armorRenderFieldBodyParts: readonly number[] = [9, 10, 11, 12, 15, 16];
const armorRecordIdPattern = /^interlude:item:(\d+):body-part:(\d+):armor:\d+$/;

const isPrimaryColumnRecord = (model: ServedArmorModel, meshType: number) => model.id.endsWith(`:armor:${2 * meshType}`);

export function primaryColumnRecord(models: readonly ServedArmorModel[], meshType: number): ServedArmorModel | null {
  return models.find(model => isPrimaryColumnRecord(model, meshType)) ?? null;
}

export function firstArmorRecordDrawingAnotherTexture(models: readonly ServedArmorModel[], meshType: number,
  partsBeforeEquip: readonly DrawnPart[]): ServedArmorRecordOfItem {
  const drawnTextureNames = new Set(partsBeforeEquip.filter(part => part.enabled).map(part => objectNameOf(part.material)));
  const candidates = models.flatMap((record): ServedArmorRecordOfItem[] => {
    const match = armorRecordIdPattern.exec(record.id);
    if (!match || !isPrimaryColumnRecord(record, meshType) || !armorRenderFieldBodyParts.includes(Number(match[2]))) return [];
    const textureName = objectNameOf(record.armorMeshType?.cells?.find(cell => cell.element === 0)?.primaryTexture ?? null);
    if (textureName === null || drawnTextureNames.has(textureName)) return [];
    return [{ itemId: Number(match[1]), bodyPart: Number(match[2]), record }];
  }).sort((left, right) => left.itemId - right.itemId || left.bodyPart - right.bodyPart);
  if (candidates[0] === undefined) {
    throw new Error(`The served catalog holds no mesh type ${meshType} primary column armor record in body parts ${armorRenderFieldBodyParts.join(", ")} whose element 0 cell has a primaryTexture other than the drawn default materials ${[...drawnTextureNames].join(", ")}.`);
  }
  return candidates[0];
}

export const meshTypeOfProfile = (sourceEvidence: unknown): number => {
  const families = (sourceEvidence as { animationFamilies?: { meshType?: unknown } }).animationFamilies;
  if (typeof families?.meshType !== "number") throw new Error("The served player profile has no animationFamilies meshType.");
  return families.meshType;
};

export const localMeshType = async (page: Page) => meshTypeOfProfile(await page.evaluate(() => window.__nativeSlice!.snapshot().playerProfile?.sourceEvidence));

export async function drawnParts(page: Page, entityId: string): Promise<readonly DrawnPart[]> {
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

export async function settledArmorSlotsOfItem(page: Page, entityId: string, itemId: number): Promise<readonly ArmorSlotOutcome[]> {
  let outcomes: readonly ArmorSlotOutcome[] = [];
  await expect.poll(async () => {
    outcomes = await page.evaluate(({ entityId, itemId }) => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === entityId)
      ?.armorRenderSlots.filter(slot => slot.itemId === itemId) ?? [], { entityId, itemId });
    return outcomes.length > 0 && outcomes.every(outcome => outcome.status !== "loading");
  }, { timeout: armorSettleTimeout }).toBe(true);
  return outcomes;
}

export async function expectDefaultDrawnWithGap(page: Page, entityId: string, itemId: number, outcome: ArmorSlotOutcome, gap: string,
  partsBeforeEquip: readonly DrawnPart[]): Promise<void> {
  expect(outcome).toMatchObject({ status: "default", itemId, gap: `${itemGapPrefix(itemId)}${gap}` });
  expect(await slotDiagnostic(page, entityId)).toContain(`slot ${outcome.slot} ${itemGapPrefix(itemId)}${gap}`);
  expect(outcome.defaultSourceObject).not.toBeNull();
  const defaultPartName = partNameOf(outcome.defaultSourceObject!);
  expect(await partsNamed(page, entityId, defaultPartName))
    .toEqual([{ name: defaultPartName, enabled: true, material: defaultPartMaterial(partsBeforeEquip, defaultPartName) }]);
}

function servedCellOfOutcome(record: ServedArmorModel, outcome: ArmorSlotOutcome): ServedArmorCell {
  const cell = record.armorMeshType?.cells?.find(candidate => candidate.element === outcome.element);
  if (cell === undefined) throw new Error(`The served ${record.id} has no armor mesh type cell for element ${String(outcome.element)}.`);
  return cell;
}

export async function expectBoundCell(page: Page, entityId: string, record: ServedArmorModel, outcome: ArmorSlotOutcome,
  partsBeforeEquip: readonly DrawnPart[]): Promise<void> {
  const cell = servedCellOfOutcome(record, outcome);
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

async function expectEmptyCell(page: Page, entityId: string, record: ServedArmorModel, outcome: ArmorSlotOutcome,
  partsBeforeEquip: readonly DrawnPart[]): Promise<void> {
  expect(servedCellOfOutcome(record, outcome).primaryMesh).toBeNull();
  const defaultPartName = partNameOf(outcome.defaultSourceObject!);
  expect(await partsNamed(page, entityId, defaultPartName))
    .toEqual([{ name: defaultPartName, enabled: false, material: defaultPartMaterial(partsBeforeEquip, defaultPartName) }]);
}

export async function expectArmorSlotOutcomeAsReported(page: Page, entityId: string, itemId: number, outcome: ArmorSlotOutcome,
  expectedRecord: ServedArmorModel | null, partsBeforeEquip: readonly DrawnPart[]): Promise<string> {
  if (outcome.status === "bound" || outcome.status === "empty") {
    if (expectedRecord === null) throw new Error(`Render slot ${outcome.slot} reports ${outcome.status} for ${String(outcome.catalogId)}, but the served catalog holds no primary column record of item ${itemId}.`);
    expect(outcome.catalogId).toBe(expectedRecord.id);
    if (outcome.status === "bound") await expectBoundCell(page, entityId, expectedRecord, outcome, partsBeforeEquip);
    else await expectEmptyCell(page, entityId, expectedRecord, outcome, partsBeforeEquip);
    return outcome.status;
  }
  expect(outcome.gap).toMatch(new RegExp(`^${itemGapPrefix(itemId)}`));
  const gap = outcome.gap!.slice(itemGapPrefix(itemId).length);
  await expectDefaultDrawnWithGap(page, entityId, itemId, outcome, gap, partsBeforeEquip);
  return gap;
}
