import { expect, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { skillCastAgentFlyingTimeUnservedGap, type SkillCastHitOffsetAgent } from "../../../src/animation/skillCastHitOffset";
import { buildCastSkillIndex, lookupCastSkill } from "../../../src/effects/castSkillIndex";
import { readServedSkillEffectAgent } from "../../../src/effects/servedSkillEffectAgent";
import { sandboxGreaterMusverenNpcId } from "../../../src/runtime/sandboxTargetNpc";
import { sandboxStartRoute } from "../nativeSandboxRoute";
import { fetchServedJson, servedCatalogPath } from "./servedSandboxRecords";

export const sandboxWorldReadyTimeout = 240_000;
export const sandboxCastNoteTimeout = 120_000;

export interface SandboxSkillChoice { readonly skillId: number; readonly level: number; readonly key: string }

const integrationStoreRoot = "integration";

interface ServedCombatAudioRecord { readonly id: string; readonly skillId?: unknown; readonly manifest?: unknown }
interface ServedCombatSelection { readonly id?: unknown; readonly numeric?: { readonly soundVolume?: unknown; readonly soundRadius?: unknown } }

export function skipUnlessSharedOrIntegrationStore(heldRecords: string): void {
  const storeRoot = process.env.NATIVE_STORE_ROOT;
  test.skip(storeRoot !== undefined && storeRoot !== integrationStoreRoot,
    `run without NATIVE_STORE_ROOT or with NATIVE_STORE_ROOT=${integrationStoreRoot} so /l2 serves a store that holds ${heldRecords}`);
}

async function servedCombatAudioRecord(page: Page, rowKey: string): Promise<ServedCombatAudioRecord> {
  const catalog = await fetchServedJson(page.request, servedCatalogPath) as { combatAudio?: ServedCombatAudioRecord[] };
  if (!Array.isArray(catalog.combatAudio)) throw new Error(`The served ${servedCatalogPath} has no combatAudio list.`);
  const row = catalog.combatAudio.find(record => record.id === rowKey);
  if (row === undefined) throw new Error(`The served ${servedCatalogPath} has no ${rowKey} record.`);
  return row;
}

export async function servedSkillSoundRowCarriesJoin(page: Page, rowKey: string): Promise<boolean> {
  return (await servedCombatAudioRecord(page, rowKey)).skillId !== undefined;
}

export async function servedSkillSoundSelectionStagesNumeric(page: Page, rowKey: string, selectionIdSuffix: string): Promise<boolean> {
  const manifestPath = (await servedCombatAudioRecord(page, rowKey)).manifest;
  if (typeof manifestPath !== "string") throw new Error(`The served ${rowKey} record names no manifest.`);
  const manifest = await fetchServedJson(page.request, manifestPath) as { selections?: ServedCombatSelection[] };
  if (!Array.isArray(manifest.selections)) throw new Error(`The served ${manifestPath} has no selections list.`);
  const selection = manifest.selections.find(candidate => typeof candidate.id === "string" && candidate.id.endsWith(selectionIdSuffix));
  if (selection === undefined) throw new Error(`The served ${manifestPath} has no selection ending ${selectionIdSuffix}.`);
  return typeof selection.numeric?.soundVolume === "number" && typeof selection.numeric.soundRadius === "number";
}

export async function servedHitOffsetAgentOfSkill(page: Page, skillId: number, level: number): Promise<SkillCastHitOffsetAgent | null> {
  const catalog = await fetchServedJson(page.request, servedCatalogPath) as { effectComponents?: unknown[] };
  if (!Array.isArray(catalog.effectComponents)) throw new Error(`The served ${servedCatalogPath} has no effectComponents list.`);
  const record = lookupCastSkill(buildCastSkillIndex(catalog.effectComponents), skillId, level);
  return record === null ? null : readServedSkillEffectAgent(record)?.hitOffsetAgent ?? null;
}

export function castWaitsOnUnservedFlyingTime(agent: SkillCastHitOffsetAgent | null): agent is Extract<SkillCastHitOffsetAgent, { status: "unserved" }> | null {
  return agent === null || agent.status === "unserved";
}

export async function expectUnservedFlyingTimeGapOfFirstCast(page: Page, agent: SkillCastHitOffsetAgent | null): Promise<void> {
  await expect.poll(() => page.evaluate(() => {
    const animation = window.__nativeSlice?.snapshot().skillCast?.animation;
    return animation?.casts === 1 ? animation.schedule?.status ?? null : null;
  }), { timeout: sandboxCastNoteTimeout }).toBe("gap");
  const animation = await page.evaluate(() => window.__nativeSlice!.snapshot().skillCast!.animation);
  const reason = animation.schedule?.status === "gap" ? animation.schedule.reason : null;
  expect(animation.played).toBe(0);
  if (agent?.status === "unserved") expect(reason).toBe(`${skillCastAgentFlyingTimeUnservedGap}:${agent.agent}`);
  else expect(reason?.startsWith(`${skillCastAgentFlyingTimeUnservedGap}:`)).toBe(true);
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
