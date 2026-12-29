import { expect, test, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pickComboboxRow } from "./support/devSheetComboboxDriver";
import { newestSpawnedNpcEntityId } from "./support/newestSpawnedNpcEntityId";
import { absentWindowName, absentWindowOpenNoteText, servedWindowIds } from "./support/servedWindowCatalog";

const staged = existsSync(resolve("public/l2/catalog.json"));
const targetStatusWindowName = "TargetStatusWnd";

const entities = (page: Page) => page.evaluate(() => {
  if (!window.__nativeSlice) throw new Error("Native slice is not ready.");
  return window.__nativeSlice.snapshot().entities;
});

async function submitIdEntry(page: Page, testId: string, values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) await page.getByTestId(`${testId}-${name}`).fill(value);
  await page.getByTestId(`${testId}-submit`).click();
}

async function zoomCameraOut(page: Page) {
  const canvas = await page.locator("canvas").first().boundingBox();
  if (!canvas) throw new Error("The world canvas is not laid out.");
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  for (let wheelStep = 0; wheelStep < 6; wheelStep++) await page.mouse.wheel(0, 400);
}

test.use({ viewport: { width: 1440, height: 900 } });

test("sandbox pickers spawn and equip by ID, open TargetStatusWnd on one page-wide catalog read, open a typed window and mark missing assets without a stand-in", async ({ page }) => {
  test.skip(!staged, "The native store must be staged at public/l2/catalog.json.");
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let catalogRequestCount = 0;
  page.on("request", request => { if (new URL(request.url()).pathname === "/l2/catalog.json") catalogRequestCount++; });
  await page.goto("/");
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: 240_000 });
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByTestId("dev-tab-sandbox").click();
  const startingCount = (await entities(page)).length;

  await submitIdEntry(page, "sandbox-spawn-npc", { npcId: "12345" });
  await expect(page.getByTestId("sandbox-spawn-note")).toHaveText("npc:12345 not in catalog");
  await expect(page.getByTestId("sandbox-spawn-note")).toHaveAttribute("data-tone", "warning");
  await zoomCameraOut(page);
  const missingEntityId = await newestSpawnedNpcEntityId(page, 12345);
  const marker = page.locator(`.entity-label[data-entity-id="${missingEntityId}"]`);
  await expect(marker).toBeVisible();
  await expect(marker.locator(".entity-diagnostic")).toHaveText("npc:12345 not in catalog");
  const afterMissing = await entities(page);
  expect(afterMissing).toHaveLength(startingCount + 1);
  expect(afterMissing.find(entity => entity.id === missingEntityId)).toMatchObject({
    missingAssetDiagnostic: "npc:12345 not in catalog", meshCount: 0, skeletons: [], modelId: null, hasNativeModel: false });
  await page.screenshot({ path: resolve("test-results/sandbox-missing-asset.png") });

  await submitIdEntry(page, "sandbox-spawn-npc", { npcId: "21622" });
  await expect(page.getByTestId("sandbox-spawn-note")).toHaveText("npc:21622 converted");
  const convertedEntityId = await newestSpawnedNpcEntityId(page, 21622);
  await expect.poll(async () => (await entities(page)).find(entity => entity.id === convertedEntityId)?.modelId ?? null, { timeout: 60_000 }).not.toBeNull();
  const converted = (await entities(page)).find(entity => entity.id === convertedEntityId);
  expect(converted?.missingAssetDiagnostic).toBeNull();
  expect(converted?.skeletons.length).toBeGreaterThan(0);
  await expect(page.locator(`.entity-label[data-entity-id="${convertedEntityId}"] .entity-diagnostic`)).toBeHidden();

  await submitIdEntry(page, "sandbox-equip-item", { itemId: "22" });
  await expect(page.getByTestId("sandbox-equip-note")).toHaveText("item:22 converted");
  await expect(page.getByTestId("sandbox-equip-note")).toHaveAttribute("data-tone", "info");
  await submitIdEntry(page, "sandbox-equip-item", { itemId: "999999" });
  await expect(page.getByTestId("sandbox-equip-note")).toHaveText("item:999999 not in catalog");
  await pickComboboxRow(page, "sandbox-window-keys", targetStatusWindowName, `window:${targetStatusWindowName}`);
  await expect(page.getByTestId("sandbox-window-note")).toHaveText(new RegExp(`^window:${targetStatusWindowName} opened`));
  await expect(page.locator(`[data-native-window="${targetStatusWindowName}"]`)).toBeVisible();
  expect(catalogRequestCount).toBe(1);
  expect(servedWindowIds(JSON.parse(await readFile(resolve("public/l2/catalog.json"), "utf8")))).not.toContain(absentWindowName);
  await pickComboboxRow(page, "sandbox-window-keys", absentWindowName, `window:${absentWindowName}`);
  await expect(page.getByTestId("sandbox-window-note")).toHaveText(absentWindowOpenNoteText);
  await expect(page.locator(`[data-native-window="${absentWindowName}"]`)).toHaveCount(0);

  const countBeforeRejectedInput = (await entities(page)).length;
  await submitIdEntry(page, "sandbox-spawn-npc", { npcId: "abc" });
  await expect(page.getByTestId("sandbox-spawn-npc-message")).toHaveText("NPC ID must be a whole number of at most 9 digits.");
  expect(await entities(page)).toHaveLength(countBeforeRejectedInput);
  expect(errors).toEqual([]);
});
