import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ENVIRONMENT_ENGINE_CONSTANTS } from "../../src/environment/model/nativeEnvironmentEngineConstants";
import { rebuiltLightmapNotes } from "../../src/scene/world/lighting/composeRebuiltLightmap";
import { serverGameMinutesParameter } from "../../src/world/sandboxWorldEntry";
import { collectBrowserErrors } from "./browserErrors";
import { desktopViewport } from "./browserViewports";
import { environmentTimeTablesRequirement, environmentTimeTablesStaged } from "./stagedEnvironmentTimeTables";

interface TextureSourceReading {
  readonly texture: number;
  readonly source: string;
  readonly builtAtHour?: number;
  readonly notes?: readonly string[];
}
interface WorldEntryReading {
  readonly worldState: string | null;
  readonly lightingGap: string | null;
  readonly textureSources: readonly TextureSourceReading[];
  readonly clock: { readonly hour: number; readonly hourSource: string } | null;
}

const storeName = "world";
const tileId = "20_20";
const serverGameMinutes = 878;
const { minutesPerHour, hoursPerMinute } = ENVIRONMENT_ENGINE_CONSTANTS;
const serverWholeHours = Math.trunc(serverGameMinutes / minutesPerHour.value);
const worldEntryHour = Math.fround((serverGameMinutes - serverWholeHours * minutesPerHour.value) * hoursPerMinute.value + serverWholeHours);
const syncGameMinutes = 0;
const tileLoadTimeout = 300_000;
const storeCatalogPath = resolve("artifacts/lane-store", storeName, "l2/catalog.json");
const storeTileStaged = existsSync(storeCatalogPath)
  && ((JSON.parse(readFileSync(storeCatalogPath, "utf8")) as { tiles?: { id: string }[] }).tiles ?? []).some(record => record.id === tileId);

test.skip(process.env.NATIVE_STORE_ROOT !== storeName, `run with NATIVE_STORE_ROOT=${storeName}`);
test.skip(!storeTileStaged, `the ${storeName} lane catalog has no tiles record ${tileId}`);
test.skip(!environmentTimeTablesStaged(storeName), environmentTimeTablesRequirement);

function readWorldEntry(page: Page): Promise<WorldEntryReading> {
  return page.evaluate(async () => {
    for (let frame = 0; frame < 2; frame += 1) await new Promise(resolveFrame => requestAnimationFrame(resolveFrame));
    const snapshot = window.__nativeSlice?.snapshot();
    const lighting = snapshot?.world?.lighting as { gap?: string | null; textureSources?: unknown } | null | undefined;
    const timeOfDay = snapshot?.environment?.timeOfDay as { snapshot?: { clock: unknown } } | undefined;
    return { worldState: document.body.dataset.worldState ?? null, lightingGap: lighting?.gap ?? null, textureSources: lighting?.textureSources ?? [],
      clock: timeOfDay?.snapshot?.clock ?? null } as unknown;
  }) as Promise<WorldEntryReading>;
}

const rebuiltSources = (reading: WorldEntryReading) => reading.textureSources.filter(source => source.source === "rebuilt");

test.describe("desktop", () => {
  test.use({ viewport: desktopViewport });
  test(`builds the tile ${tileId} sun lightmap composites at the world-entry server time ${serverGameMinutes} and keeps them on a later server time sync at 1440 x 900`,
    async ({ page }) => {
      test.setTimeout(tileLoadTimeout + 60_000);
      const errors = collectBrowserErrors(page);
      await page.goto(`/?map=${tileId}&${serverGameMinutesParameter}=${serverGameMinutes}`);
      await expect.poll(async () => (await readWorldEntry(page)).worldState, { timeout: tileLoadTimeout, intervals: [1_000] }).toBe("ready");
      await expect.poll(async () => (await readWorldEntry(page)).textureSources.some(source => source.source === "rebuild-pending"),
        { timeout: tileLoadTimeout, intervals: [1_000] }).toBe(false);
      const entered = await readWorldEntry(page);
      expect(entered.lightingGap).toBeNull();
      expect(entered.clock).toMatchObject({ hourSource: "server-time" });
      const rebuilt = rebuiltSources(entered);
      expect(rebuilt.length, `tile ${tileId} rebuilds at least one sun lightmap texture`).toBeGreaterThan(0);
      for (const source of rebuilt) {
        expect(Math.trunc(source.builtAtHour!), `texture ${source.texture}`).toBe(serverWholeHours);
        expect(source.builtAtHour!, `texture ${source.texture}`).toBeGreaterThanOrEqual(worldEntryHour);
        expect(source.builtAtHour!, `texture ${source.texture}`).toBeLessThanOrEqual(entered.clock!.hour);
        expect(source.notes, `texture ${source.texture}`).not.toContain(rebuiltLightmapNotes.sunBuiltBeforeServerTime);
      }
      await page.screenshot({ path: `test-results/world-entry-server-time-${tileId}-desktop.png` });
      await page.evaluate(gameMinutes => window.__nativeSlice!.dispatch({ type: "set-server-time", gameMinutes }), syncGameMinutes);
      const synced = await readWorldEntry(page);
      expect(Math.trunc(synced.clock!.hour)).toBe(syncGameMinutes / minutesPerHour.value);
      expect(rebuiltSources(synced)).toEqual(rebuilt);
      expect(errors).toEqual([]);
    });

  test(`refuses a ${serverGameMinutesParameter} value that is not a signed 32-bit integer before loading the world at 1440 x 900`, async ({ page }) => {
    await page.goto(`/?map=${tileId}&${serverGameMinutesParameter}=14.5`);
    await expect(page.locator("#loading-error")).toContainText(`The ${serverGameMinutesParameter} parameter must be one signed 32-bit integer of game minutes`,
      { timeout: 90_000 });
  });
});
