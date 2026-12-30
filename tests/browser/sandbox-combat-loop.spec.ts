import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { bindPoseActiveClip } from "../../src/animation/bindPoseActiveClip";
import { npcAnimationFamiliesUnservedGap } from "../../src/assets/native/npcAnimationFamilyGapNames";
import { nativeWindowBoundMaximumAttribute, nativeWindowBoundValueAttribute } from "../../src/ui/nativeWindows/nativeWindowBoundValueAttributes";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { nativeSandboxStaged, nativeSandboxStagingRequirement, sandboxStartRoute } from "./nativeSandboxRoute";
import { pickComboboxRow } from "./support/devSheetComboboxDriver";
import { newestSpawnedNpcEntityId } from "./support/newestSpawnedNpcEntityId";

const evidenceDirectory = resolve("artifacts/combat-evidence");
const gremlinNpcId = 20001;
const gremlinKey = `npc:${gremlinNpcId}`;
const targetWindowId = "TargetStatusWnd";
const targetHealthControlName = "barHP";
const suppliedTargetHealth = 37;
const worldReadyTimeout = 240_000;
const modelLoadTimeout = 90_000;

type MeshPress = (page: Page, x: number, y: number) => Promise<void>;

test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "runs on the served store; unset NATIVE_STORE_ROOT");
test.skip(!nativeSandboxStaged, nativeSandboxStagingRequirement);

const sandboxSnapshot = (page: Page) => page.evaluate(() => {
  if (!window.__nativeSlice) throw new Error("Native slice is not ready.");
  const { entities, attackRecords } = window.__nativeSlice.snapshot();
  return { entities, attackRecords: attackRecords ?? [] };
});

const presentedEntity = async (page: Page, entityId: string) => (await sandboxSnapshot(page)).entities.find(entity => entity.id === entityId) ?? null;

const spawnedPawnGapNames = (page: Page, entityId: string) => page.evaluate(id => (window.__nativeSlice!.snapshot().spawnedPawnLocomotion ?? [])
  .find(row => row.entityId === id)?.namedGaps.map(gap => gap.name) ?? [], entityId);

function collectPageErrors(page: Page): string[] {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  return pageErrors;
}

async function openSandboxTab(page: Page): Promise<void> {
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByTestId("dev-tab-sandbox").click();
}

async function spawnGremlinAndOpenTargetWindow(page: Page): Promise<string> {
  await page.goto(sandboxStartRoute);
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: worldReadyTimeout });
  await openSandboxTab(page);
  await page.getByTestId("sandbox-spawn-npc-npcId").fill(String(gremlinNpcId));
  await page.getByTestId("sandbox-spawn-npc-submit").click();
  await expect(page.getByTestId("sandbox-spawn-note")).toHaveText(`${gremlinKey} converted`);
  const gremlinEntityId = await newestSpawnedNpcEntityId(page, gremlinNpcId);
  await expect.poll(async () => (await presentedEntity(page, gremlinEntityId))?.modelId ?? null, { timeout: modelLoadTimeout }).not.toBeNull();
  await pickComboboxRow(page, "sandbox-window-keys", targetWindowId, `window:${targetWindowId}`);
  await expect(page.getByTestId("sandbox-window-note")).toHaveText(new RegExp(`^window:${targetWindowId} opened`));
  await page.getByTestId("dev-sheet-toggle").click();
  return gremlinEntityId;
}

async function pressGremlinMesh(page: Page, gremlinEntityId: string, pressMesh: MeshPress): Promise<void> {
  const canvasBox = await page.locator("#canvas").boundingBox();
  if (canvasBox === null) throw new Error("The world canvas has no layout box.");
  await expect.poll(() => page.evaluate(entityId => window.__nativeSlice!.entityBodyScreenPoint!(entityId), gremlinEntityId)).not.toBeNull();
  const bodyPoint = await page.evaluate(entityId => window.__nativeSlice!.entityBodyScreenPoint!(entityId), gremlinEntityId);
  await pressMesh(page, canvasBox.x + bodyPoint!.x, canvasBox.y + bodyPoint!.y);
  await expect(page.locator(`.entity-label[data-entity-id="${gremlinEntityId}"]`)).toHaveAttribute("aria-pressed", "true");
}

async function runCombatLoop(page: Page, pressMesh: MeshPress, screenshotName: string): Promise<void> {
  const pageErrors = collectPageErrors(page);
  const gremlinEntityId = await spawnGremlinAndOpenTargetWindow(page);
  await pressGremlinMesh(page, gremlinEntityId, pressMesh);
  await openSandboxTab(page);
  await expect(page.getByTestId("sandbox-attack-flags")).toHaveValue("0");
  await page.getByTestId("sandbox-attack-submit").click();
  await expect.poll(async () => (await sandboxSnapshot(page)).attackRecords)
    .toEqual([{ type: "attack", attackerId: "local-player", targetId: gremlinEntityId, flags: 0, soulshot: false }]);
  expect(await presentedEntity(page, "local-player")).toMatchObject({ animation: "attack", actionTargetId: gremlinEntityId });
  await page.getByTestId("sandbox-target-health-health").fill(String(suppliedTargetHealth));
  await page.getByTestId("sandbox-target-health-submit").click();
  const targetHealthBar = page.locator(`[data-native-window="${targetWindowId}"] [data-native-control="${targetHealthControlName}"]`);
  await expect(targetHealthBar).toHaveAttribute(nativeWindowBoundValueAttribute, String(suppliedTargetHealth));
  const gremlinHealthMeter = page.locator(`.entity-label[data-entity-id="${gremlinEntityId}"] [role="meter"]`);
  await expect(targetHealthBar).toHaveAttribute(nativeWindowBoundMaximumAttribute, (await gremlinHealthMeter.getAttribute("aria-valuemax"))!);
  await expect(targetHealthBar).toHaveAttribute("data-native-gap", /control-type-unsupported:BarCtrl/);
  await page.getByTestId("sandbox-target-health-health").fill("0");
  await page.getByTestId("sandbox-target-health-submit").click();
  await expect(targetHealthBar).toHaveAttribute(nativeWindowBoundValueAttribute, "0");
  expect((await presentedEntity(page, gremlinEntityId))?.playback?.activeClip).toBe(bindPoseActiveClip);
  expect(await spawnedPawnGapNames(page, gremlinEntityId)).toContain(npcAnimationFamiliesUnservedGap);
  await page.evaluate(entityId => window.__nativeSlice!.dispatch({ type: "die", entityId }), gremlinEntityId);
  await expect.poll(async () => (await presentedEntity(page, gremlinEntityId))?.playback?.activeClip ?? null).toBe(bindPoseActiveClip);
  expect(await spawnedPawnGapNames(page, gremlinEntityId)).toContain(npcAnimationFamiliesUnservedGap);
  await page.getByTestId("dev-sheet-toggle").click();
  mkdirSync(evidenceDirectory, { recursive: true });
  await page.screenshot({ path: resolve(evidenceDirectory, screenshotName) });
  expect(pageErrors).toEqual([]);
}

test.describe("sandbox combat loop at 1440 x 900", () => {
  test.use({ viewport: desktopViewport });

  test("selects the spawned npc:20001 by clicking its mesh, attacks it, shows supplied HP in TargetStatusWnd and holds its bind pose, npc-animation-families-unserved on the served store, at HP 0 and on die", async ({ page }) => {
    test.setTimeout(worldReadyTimeout + modelLoadTimeout * 2);
    await runCombatLoop(page, (pressedPage, x, y) => pressedPage.mouse.click(x, y), "sandbox-combat-loop-1440x900.png");
  });
});

test.describe("sandbox combat loop at 932 x 430 on a landscape touch phone", () => {
  test.use(landscapePhone);

  test("selects the spawned npc:20001 by tapping its mesh, attacks it, shows supplied HP in TargetStatusWnd and holds its bind pose, npc-animation-families-unserved on the served store, at HP 0 and on die", async ({ page }) => {
    test.setTimeout(worldReadyTimeout + modelLoadTimeout * 2);
    await runCombatLoop(page, (pressedPage, x, y) => pressedPage.touchscreen.tap(x, y), "sandbox-combat-loop-932x430.png");
    await expectNoHorizontalScrollOnPortraitPhone(page);
  });
});
