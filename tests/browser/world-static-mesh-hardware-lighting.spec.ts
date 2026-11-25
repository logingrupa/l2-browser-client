import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport } from "./browserViewports";
import { environmentTimeTablesRequirement, environmentTimeTablesStaged } from "./stagedEnvironmentTimeTables";

interface TileCatalogRecord { readonly id: string; readonly manifest: string }
interface HardwareProbe { readonly slots: readonly number[]; readonly gaps: readonly string[]; readonly reason: string | null }
interface PlacementProbe { readonly exportIndex: number; readonly vertexZeroRgb: readonly number[]; readonly hardware: HardwareProbe }
interface StaticMeshSlotsInspection {
  readonly lighting: { readonly litPlacements: number; readonly hardwareDynamicLeafSet: string; readonly probes: readonly PlacementProbe[] };
}
interface HardwareFixtures { readonly liveSlots: readonly { readonly actorExportIndex: number; readonly slots: readonly { readonly exportIndex: number }[] }[] }

const laneName = "world";
const tileId = "20_20";
const wallExportIndex = 5383;
const laneFolder = resolve("artifacts/lane-store", laneName);
const laneCatalogPath = resolve(laneFolder, "l2/catalog.json");
const readJson = <Value>(path: string): Value => JSON.parse(readFileSync(path, "utf8")) as Value;
const laneCatalog: { tiles?: TileCatalogRecord[] } | null = existsSync(laneCatalogPath) ? readJson(laneCatalogPath) : null;
const tileStaged = laneCatalog?.tiles?.some(entry => entry.id === tileId) === true;
const fixtures = readJson<HardwareFixtures>(resolve("tests/fixtures/environment/static-mesh-hardware-lighting-rm28-fixtures.json"));
const liveWallSlots = fixtures.liveSlots.find(sample => sample.actorExportIndex === wallExportIndex)!.slots.map(slot => slot.exportIndex);
const evidenceFolder = resolve("artifacts/ui-evidence");
const tileLoadTimeout = 300_000;

test.skip(process.env.NATIVE_STORE_ROOT !== laneName, "run with NATIVE_STORE_ROOT=world");
test.skip(!environmentTimeTablesStaged(laneName), environmentTimeTablesRequirement);

const staticMeshSlots = (page: Page) => page.evaluate(() =>
  (window.__nativeSlice?.snapshot().world?.lighting as { staticMeshSlots?: StaticMeshSlotsInspection } | undefined)?.staticMeshSlots ?? null);

test.describe("desktop", () => {
  test.use({ viewport: desktopViewport });
  test("draws wall 5383 of tile 20_20 with its live hardware slots and names the cache, sun and culling-off gaps at 1440 x 900", async ({ page }) => {
    test.skip(!tileStaged, "the world lane store has no tile 20_20; restage its world steps after lighting step 12");
    test.setTimeout(tileLoadTimeout + 60_000);
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(`/?map=${tileId}`);
    await expect.poll(async () => (await staticMeshSlots(page))?.lighting.probes.some(probe => probe.exportIndex === wallExportIndex) ?? false,
      { timeout: tileLoadTimeout, intervals: [1_000] }).toBe(true);
    const slots = (await staticMeshSlots(page))!;
    const wall = slots.lighting.probes.find(probe => probe.exportIndex === wallExportIndex)!;
    expect(wall.hardware.reason).toBeNull();
    expect(wall.hardware.slots).toEqual(liveWallSlots);
    expect(wall.vertexZeroRgb).toEqual([0, 0, 0]);
    expect(wall.hardware.gaps).toEqual(expect.arrayContaining(["static-mesh-hardware-light-attenuation-cache", "static-mesh-hardware-sun-hourly-unresolved",
      "static-mesh-hardware-dynamic-leaves-culling-off"]));
    expect(slots.lighting.hardwareDynamicLeafSet).toBe("every-leaf-culling-off");
    mkdirSync(evidenceFolder, { recursive: true });
    await page.screenshot({ path: resolve(evidenceFolder, "world-static-mesh-hardware-lighting-20_20-desktop.png") });
    writeFileSync(resolve(evidenceFolder, "world-static-mesh-hardware-lighting-20_20-inspection.json"), JSON.stringify(wall, null, 2));
    expect(pageErrors).toEqual([]);
  });
});
