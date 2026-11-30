import { expect, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { sandboxStartTileId } from "../../src/scene/world/selectedNativeTile";

export const nativeSandboxStaged = existsSync(resolve("public/l2/catalog.json"));
export const nativeSandboxStagingRequirement = "Requires the locally staged native catalog.";
export const sandboxStartRoute = `/?map=${sandboxStartTileId}`;
export const localPlayerAndServedTargetEntityCount = "2";

export async function openNativeSandbox(page: Page): Promise<void> {
  await page.goto(sandboxStartRoute);
  await expect(page.locator("#loading")).toHaveCount(0, { timeout: 150_000 });
  await expect(page.locator("#canvas")).toBeVisible();
  await expect(page.getByTestId("entity-count")).toHaveText(localPlayerAndServedTargetEntityCount, { timeout: 60_000 });
}
