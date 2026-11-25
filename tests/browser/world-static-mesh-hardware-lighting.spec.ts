import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DayPart } from "../../src/environment/model/nativeEnvironmentManager";
import { movableSunState } from "../../src/scene/world/lighting/movableSunState";
import { desktopViewport } from "./browserViewports";
import { environmentTimeTablesRequirement, environmentTimeTablesStaged } from "./stagedEnvironmentTimeTables";

interface TileCatalogRecord { readonly id: string; readonly manifest: string }
interface HardwareProbe { readonly slots: readonly number[]; readonly gaps: readonly string[]; readonly reason: string | null }
interface BoundHardwareSun { readonly direction: readonly number[]; readonly diffuse: readonly number[] }
interface PlacementProbe {
  readonly exportIndex: number;
  readonly vertexZeroRgb: readonly number[];
  readonly hardware: HardwareProbe;
  readonly boundHardwareSuns: readonly (BoundHardwareSun | null)[];
}
interface HardwareSunProbe {
  readonly exportIndex: number;
  readonly hour: number;
  readonly dayPart: DayPart;
  readonly direction: readonly number[];
  readonly diffuse: readonly number[];
}
interface StaticMeshSlotsInspection {
  readonly lighting: { readonly litPlacements: number; readonly hardwareDynamicLeafSet: string; readonly probes: readonly PlacementProbe[];
    readonly hardwareSun: { readonly status: "resolved"; readonly value: HardwareSunProbe } | { readonly status: "unresolved"; readonly reason: string } | null };
}
interface HardwareFixtures { readonly liveSlots: readonly { readonly actorExportIndex: number; readonly slots: readonly { readonly exportIndex: number }[] }[] }
interface MovableSunSetup { readonly setup: { readonly slopeSunAngle: number; readonly celestialPhiDegrees: number } }

const laneName = "world";
const tileId = "20_20";
const wallExportIndex = 5383;
const laneFolder = resolve("artifacts/lane-store", laneName);
const laneCatalogPath = resolve(laneFolder, "l2/catalog.json");
const readJson = <Value>(path: string): Value => JSON.parse(readFileSync(path, "utf8")) as Value;
const laneCatalog: { tiles?: TileCatalogRecord[] } | null = existsSync(laneCatalogPath) ? readJson(laneCatalogPath) : null;
const tileStaged = laneCatalog?.tiles?.some(entry => entry.id === tileId) === true;
const fixtures = readJson<HardwareFixtures>(resolve("tests/fixtures/environment/static-mesh-hardware-lighting-rm28-fixtures.json"));
const { setup } = readJson<MovableSunSetup>(resolve("tests/fixtures/environment/movable-sun-rm32-fixtures.json"));
const liveWallSlots = fixtures.liveSlots.find(sample => sample.actorExportIndex === wallExportIndex)!.slots.map(slot => slot.exportIndex);
const evidenceFolder = resolve("artifacts/ui-evidence");
const tileLoadTimeout = 300_000;

test.skip(process.env.NATIVE_STORE_ROOT !== laneName, "run with NATIVE_STORE_ROOT=world");
test.skip(!environmentTimeTablesStaged(laneName), environmentTimeTablesRequirement);

const staticMeshSlots = (page: Page) => page.evaluate(() =>
  (window.__nativeSlice?.snapshot().world?.lighting as { staticMeshSlots?: StaticMeshSlotsInspection } | undefined)?.staticMeshSlots ?? null);

test.describe("desktop", () => {
  test.use({ viewport: desktopViewport });
  test("draws wall 5383 of tile 20_20 with its live hardware slots, binds the movable sun of the frame hour on its materials, and names the cache and culling-off gaps at 1440 x 900",
    async ({ page }) => {
      test.skip(!tileStaged, "the world lane store has no tile 20_20; restage its world steps after lighting step 13");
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
      expect(wall.hardware.gaps).toEqual(expect.arrayContaining(["static-mesh-hardware-light-attenuation-cache", "static-mesh-hardware-dynamic-leaves-culling-off"]));
      expect(wall.hardware.gaps).not.toContain("static-mesh-hardware-sun-hourly-unresolved");
      expect(slots.lighting.hardwareDynamicLeafSet).toBe("every-leaf-culling-off");
      const sun = slots.lighting.hardwareSun;
      if (sun === null) throw new Error("no frame bound the hardware sun");
      if (sun.status !== "resolved") throw new Error(sun.reason);
      expect(sun.value.exportIndex).toBe(liveWallSlots.at(-1));
      const expected = movableSunState({ hour: sun.value.hour, dayPart: sun.value.dayPart, celestialPhiDegrees: setup.celestialPhiDegrees,
        slopeSunAngle: setup.slopeSunAngle, frozen: { value: false, verified: false } });
      expect(wall.boundHardwareSuns.length).toBeGreaterThan(0);
      for (const bound of wall.boundHardwareSuns) expect(bound).toEqual({ direction: Array.from(expected.direction), diffuse: sun.value.diffuse });
      mkdirSync(evidenceFolder, { recursive: true });
      await page.screenshot({ path: resolve(evidenceFolder, "world-static-mesh-hardware-lighting-20_20-desktop.png") });
      writeFileSync(resolve(evidenceFolder, "world-static-mesh-hardware-lighting-20_20-inspection.json"), JSON.stringify({ wall, sun: sun.value }, null, 2));
      expect(pageErrors).toEqual([]);
    });
});
