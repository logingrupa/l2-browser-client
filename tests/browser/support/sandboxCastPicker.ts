import { expect, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { sandboxGreaterMusverenNpcId } from "../../../src/runtime/sandboxTargetNpc";
import { sandboxStartRoute } from "../nativeSandboxRoute";

export const sandboxWorldReadyTimeout = 240_000;
export const sandboxCastNoteTimeout = 120_000;

export interface SandboxSkillChoice { readonly skillId: number; readonly level: number; readonly key: string }

const servedCatalogPath = "/l2/catalog.json";

export async function servedSkillSoundRowCarriesJoin(page: Page, rowKey: string): Promise<boolean> {
  const answer = await page.request.get(servedCatalogPath);
  if (!answer.ok()) throw new Error(`The dev server answered ${answer.status()} for ${servedCatalogPath}.`);
  const catalog = await answer.json() as { combatAudio?: { id: string; skillId?: unknown }[] };
  if (!Array.isArray(catalog.combatAudio)) throw new Error(`The served ${servedCatalogPath} has no combatAudio list.`);
  const row = catalog.combatAudio.find(record => record.id === rowKey);
  if (row === undefined) throw new Error(`The served ${servedCatalogPath} has no ${rowKey} record.`);
  return row.skillId !== undefined;
}

export async function openNativeWorld(page: Page): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(sandboxStartRoute);
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: sandboxWorldReadyTimeout });
  return pageErrors;
}

export async function servedGreaterMusverenEntityId(page: Page): Promise<string> {
  const sandboxTarget = await page.evaluate(() => window.__nativeSlice!.snapshot().sandboxTarget ?? null);
  if (sandboxTarget?.status !== "spawned") throw new Error(`The sandbox spawned no served Greater Musveren target: ${JSON.stringify(sandboxTarget)}`);
  expect(sandboxTarget.npcId).toBe(sandboxGreaterMusverenNpcId);
  expect(await page.evaluate(id => window.__nativeSlice!.snapshot().entities.some(entity => entity.id === id), sandboxTarget.entityId)).toBe(true);
  return sandboxTarget.entityId;
}

export async function showSandboxTab(page: Page): Promise<void> {
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByTestId("dev-tab-sandbox").click();
}

export async function openSandboxTab(page: Page): Promise<string[]> {
  const pageErrors = await openNativeWorld(page);
  await showSandboxTab(page);
  return pageErrors;
}

export async function castFromPicker(page: Page, choice: SandboxSkillChoice): Promise<string> {
  await page.getByTestId("sandbox-cast-skill-skillId").fill(String(choice.skillId));
  await page.getByTestId("sandbox-cast-skill-level").fill(String(choice.level));
  await page.getByTestId("sandbox-cast-skill-submit").click();
  const castNote = page.getByTestId("sandbox-skill-cast-note");
  await expect(castNote).toHaveText(new RegExp(`^${choice.key} `), { timeout: sandboxCastNoteTimeout });
  await castNote.scrollIntoViewIfNeeded();
  const noteText = (await castNote.textContent()) ?? "";
  test.info().annotations.push({ type: "sandbox-skill-cast-note", description: noteText });
  console.log(`sandbox-skill-cast-note: ${noteText}`);
  return noteText;
}

export async function withContext(browser: Browser, contextOptions: BrowserContextOptions, check: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext(contextOptions);
  try { await check(await context.newPage()); } finally { await context.close(); }
}
