import { expect, type Page } from "@playwright/test";
import { newestSpawnedNpcEntityId } from "./newestSpawnedNpcEntityId";
import type { FramedPawn } from "./spawnedPawnPage";

export const sandboxControlVisibleTimeout = 10_000;

export interface SpawnedNpc extends FramedPawn {
  readonly modelId: string | null;
  readonly missingAssetDiagnostic: string | null;
}

export const spawnedNpc = (page: Page, entityId: string) => page.evaluate(id => {
  const entity = window.__nativeSlice!.snapshot().entities.find(candidate => candidate.id === id);
  if (entity === undefined) throw new Error(`${id} is not in the snapshot`);
  return entity as unknown as SpawnedNpc;
}, entityId);

export async function spawnNpcFromPicker(page: Page, npcId: number, rightHandItemId: number, modelLoadTimeout: number): Promise<string> {
  await expect(page.getByTestId("sandbox-spawn-npc-move-type-option-walk")).toBeVisible({ timeout: sandboxControlVisibleTimeout });
  await page.getByTestId("sandbox-spawn-npc-move-type-option-walk").click();
  await page.getByTestId("sandbox-spawn-npc-npcId").fill(String(npcId));
  await page.getByTestId("sandbox-spawn-npc-rightHandItemId").fill(String(rightHandItemId));
  await page.getByTestId("sandbox-spawn-npc-leftHandItemId").fill("0");
  await page.getByTestId("sandbox-spawn-npc-submit").click();
  await expect(page.getByTestId("sandbox-spawn-note")).toHaveText(`npc:${npcId} converted`);
  const entityId = await newestSpawnedNpcEntityId(page, npcId);
  await expect.poll(async () => (await spawnedNpc(page, entityId)).modelId, { timeout: modelLoadTimeout }).not.toBeNull();
  await page.getByTestId("sandbox-npc-locomotion-reread").click();
  await page.getByTestId("sandbox-npc-locomotion-npc").locator("select").selectOption(entityId);
  return entityId;
}

export async function pressNpcLocomotion(page: Page, action: string, entityId: string): Promise<void> {
  const control = page.getByTestId(`sandbox-npc-locomotion-${action}`);
  await expect(control).toBeVisible({ timeout: sandboxControlVisibleTimeout });
  await control.click();
  await expect(page.getByTestId("sandbox-npc-locomotion-note")).toHaveText(new RegExp(` sent for ${entityId}$`));
}
