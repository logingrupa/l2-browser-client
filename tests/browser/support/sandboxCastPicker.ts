import { expect, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";

export const sandboxWorldReadyTimeout = 240_000;
export const sandboxCastNoteTimeout = 120_000;
export const greaterMusverenId = "native-musveren";

export interface SandboxSkillChoice { readonly skillId: number; readonly level: number; readonly key: string }

export async function openNativeWorld(page: Page): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto("/");
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: sandboxWorldReadyTimeout });
  return pageErrors;
}

export async function openSandboxTab(page: Page): Promise<string[]> {
  const pageErrors = await openNativeWorld(page);
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByTestId("dev-tab-sandbox").click();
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
