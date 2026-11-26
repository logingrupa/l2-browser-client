import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport } from "./browserViewports";
import { environmentTimeTablesRequirement, environmentTimeTablesStaged } from "./stagedEnvironmentTimeTables";

interface TileCatalogRecord { readonly id: string; readonly manifest: string }
interface TileManifest { readonly resources: readonly { readonly kind: string; readonly manifest: string }[] }
interface StaticMeshSlot {
  readonly sourceObject: string | null;
  readonly status: string;
  readonly programMaterialId: string | null;
  readonly reasons: readonly string[];
  readonly meshes: number;
}
interface StaticMeshPlacementLighting {
  readonly litPlacements: number;
  readonly litMeshes: number;
  readonly unlitPlacementReasons: Record<string, number>;
  readonly rebuildTrigger: { readonly status: string; readonly reason: string };
}
interface StaticMeshSlotsInspection {
  readonly gap: string | null;
  readonly lighting: StaticMeshPlacementLighting;
  readonly meshCount: number;
  readonly statusCounts: Record<string, number>;
  readonly slots: readonly StaticMeshSlot[];
  readonly sectionCullReasons: Record<string, number>;
  readonly placementCulls: readonly { readonly sourceActor: string; readonly sectionCulls: readonly string[] | null;
    readonly withinSortedDistance: boolean | null; readonly reason: string | null }[];
}
interface TerrainLayersInspection {
  readonly gap: string | null;
  readonly lighting: { readonly litMeshCount: number; readonly unlitMeshCount: number; readonly composition: { readonly status: string; readonly reasons: readonly string[] } };
  readonly drawnLayers: readonly number[];
  readonly layerReasons: readonly { readonly index: number; readonly reasons: readonly string[] }[];
  readonly samplerCount: number;
  readonly quadLayerBits: { readonly sha256: string; readonly unresolvedSha256: string; readonly hosts: readonly { readonly byte: string }[] } | null;
  readonly quadClasses: { readonly withoutConvertedLayer: number; readonly drawnOnUndecidedUnion: number } | null;
  readonly quadClassReasons: readonly string[];
  readonly meshCount: number;
  readonly statusCounts: Record<string, number>;
}
interface CameraEnvironmentInspection { readonly fog: { readonly source: string; readonly enabled: boolean }; readonly gaps: readonly string[] }
interface LightingInspection {
  readonly gap: string | null;
  readonly staticMeshSlots?: StaticMeshSlotsInspection;
  readonly terrainLayers?: TerrainLayersInspection;
  readonly cameraEnvironment?: CameraEnvironmentInspection;
}
interface TerrainMaterialsListing {
  readonly layers: readonly { readonly index: number; readonly rootsPorted: boolean; readonly gapReasons: readonly string[]; readonly unresolvedQuads: number }[];
  readonly quadLayerBits: { readonly sha256: string };
  readonly unresolvedQuadLayerBits: { readonly sha256: string };
}

const laneName = "world";
const tileId = "20_21";
const swampTreeActor = "20_21.StaticMeshActor2583";
const laneFolder = resolve("artifacts/lane-store", laneName);
const laneStoreFile = (manifest: string) => resolve(laneFolder, "l2", manifest.replace(/^\/l2\//, ""));
const readJson = <Value>(path: string): Value => JSON.parse(readFileSync(path, "utf8")) as Value;
const laneCatalogPath = resolve(laneFolder, "l2/catalog.json");
const laneCatalog: { tiles?: TileCatalogRecord[] } | null = existsSync(laneCatalogPath) ? readJson(laneCatalogPath) : null;
const tileManifestOf = (id: string) => {
  const record = laneCatalog?.tiles?.find(entry => entry.id === id) ?? null;
  return record ? readJson<TileManifest>(laneStoreFile(record.manifest)) : null;
};
const tileResource = (id: string, kind: string) => tileManifestOf(id)?.resources.find(resource => resource.kind === kind) ?? null;
const staticMeshMaterialsResource = tileResource(tileId, "static-mesh-materials");
const terrainTileIds = ["20_21", "15_22"] as const;
const terrainGateTileIds = ["22_14", "18_17", "16_24"] as const;
const webGpuDefaultSampledTexturesPerStage = 16;
const terrainSamplerBudgetTileId = "22_14";
const fogInfoUnresolvedGaps = ["fog-info-terrain-clip-range-unresolved", "fog-info-reference-position-unresolved", "fog-info-list-producer-unresolved"];
const lightingRecordsArrayName = "RECS.canonicalJson";
const horizonDragPixels = -320;

const terrainSectorLightingArrayNames = ["TSEC.offset", "TSLV.nativeNormal"];

function lightingAsset(id: string) {
  return readJson<{ arrays: readonly { name: string; byteOffset: number; byteLength: number }[] }>(laneStoreFile(tileResource(id, "lighting")!.manifest));
}

function terrainSectorLightingStaged(id: string): boolean {
  const arrayNames = lightingAsset(id).arrays.map(array => array.name);
  return terrainSectorLightingArrayNames.every(name => arrayNames.includes(name));
}

function lightingFogInfoCount(id: string): number {
  const resource = tileResource(id, "lighting")!;
  const asset = lightingAsset(id);
  const records = asset.arrays.find(array => array.name === lightingRecordsArrayName)!;
  const payload = readFileSync(laneStoreFile(resource.manifest).replace(/asset\.json$/, "payload.bin"));
  const document = JSON.parse(payload.subarray(records.byteOffset, records.byteOffset + records.byteLength).toString("utf8")) as { fogInfos: unknown[] };
  return document.fogInfos.length;
}
const evidenceFolder = resolve("artifacts/ui-evidence");
const tileLoadTimeout = 300_000;

test.skip(process.env.NATIVE_STORE_ROOT !== laneName, "run with NATIVE_STORE_ROOT=world");
test.skip(!environmentTimeTablesStaged(laneName), environmentTimeTablesRequirement);

function expectTerrainLayersFollowTheListing(terrain: TerrainLayersInspection, listing: TerrainMaterialsListing): void {
  expect(terrain.drawnLayers.length + terrain.layerReasons.filter(layer => !terrain.drawnLayers.includes(layer.index)).length).toBe(listing.layers.length);
  expect(terrain.quadLayerBits).toMatchObject({ sha256: listing.quadLayerBits.sha256, unresolvedSha256: listing.unresolvedQuadLayerBits.sha256 });
  expect(terrain.quadLayerBits!.hosts[0]!.byte).toBe("low");
  for (const layer of listing.layers) {
    const reasons = terrain.layerReasons.find(entry => entry.index === layer.index)?.reasons ?? [];
    if (!layer.rootsPorted) expect(reasons).toEqual(expect.arrayContaining([...layer.gapReasons]));
    const drawnOnUndecidedUnion = `terrain-layer-quads-drawn-on-undecided-union:${layer.index}:${layer.unresolvedQuads}`;
    if (layer.unresolvedQuads > 0 && terrain.gap === null && terrain.drawnLayers.includes(layer.index)) expect(reasons).toContain(drawnOnUndecidedUnion);
    else expect(reasons).not.toContain(drawnOnUndecidedUnion);
  }
  const undecidedLayers = listing.layers.filter(layer => layer.unresolvedQuads > 0 && terrain.drawnLayers.includes(layer.index));
  if (undecidedLayers.length === 0) expect(terrain.quadClasses!.drawnOnUndecidedUnion).toBe(0);
  else expect(terrain.quadClasses!.drawnOnUndecidedUnion).toBeGreaterThan(0);
}

const staticMeshSlots = (page: Page) => page.evaluate(() => {
  const lighting = window.__nativeSlice?.snapshot().world?.lighting as LightingInspection | undefined;
  return lighting === undefined ? null : lighting;
});

test.describe("desktop", () => {
  test.use({ viewport: desktopViewport });
  test("draws tile 20_21 static mesh slots through the UE2 material library and lists every other slot with its reasons at 1440 x 900", async ({ page }) => {
    test.skip(staticMeshMaterialsResource === null,
      "the world lane store has no tile 20_21 with a static-mesh-materials resource; run convert_tile.py --map 20_21 --step static-mesh-materials, then --step manifest");
    test.setTimeout(tileLoadTimeout + 60_000);
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(`/?map=${tileId}`);
    await expect.poll(async () => (await staticMeshSlots(page))?.staticMeshSlots?.meshCount ?? 0, { timeout: tileLoadTimeout, intervals: [1_000] })
      .toBeGreaterThan(0);
    const lighting = (await staticMeshSlots(page))!;
    expect(lighting.gap).toBeNull();
    const slots = lighting.staticMeshSlots!;
    expect(slots.gap).toBeNull();
    expect(slots.lighting.rebuildTrigger).toEqual({ status: "unresolved", reason: "static-mesh-hourly-rebuild-trigger-unresolved" });
    const unlitPlacements = Object.values(slots.lighting.unlitPlacementReasons).reduce((sum, count) => sum + count, 0);
    expect(slots.lighting.litPlacements + unlitPlacements, "every placement is lit or names why it is not").toBeGreaterThan(0);
    for (const reason of Object.keys(slots.lighting.unlitPlacementReasons)) expect(reason).toMatch(/^[a-z0-9][a-z0-9:._-]+$/);
    expect(Object.values(slots.statusCounts).reduce((sum, count) => sum + count, 0)).toBe(slots.meshCount);
    expect(slots.slots.reduce((sum, slot) => sum + slot.meshes, 0)).toBe(slots.meshCount);
    expect(slots.statusCounts["library-compiled"], "a 20_21 static mesh slot draws through the UE2 material library").toBeGreaterThan(0);
    for (const slot of slots.slots) {
      if (slot.status === "library-compiled") expect(slot.programMaterialId).toMatch(/^[a-f0-9]{64}$/);
      else expect(slot.reasons.length, `${slot.sourceObject} names why it keeps its texture material`).toBeGreaterThan(0);
    }
    for (const reason of Object.keys(slots.sectionCullReasons)) expect(reason).toMatch(/^[a-z0-9][a-z0-9:._-]+$/);
    const swampTree = slots.placementCulls.find(placement => placement.sourceActor === swampTreeActor);
    expect(swampTree, "the RM-37 primary fixture placement StaticMeshActor2583 is bound, lit or unlit").toBeDefined();
    expect(swampTree!.reason, "RM-37 StaticMeshActor2583 culls the same near and far").toBeNull();
    expect(swampTree!.withinSortedDistance, "RM-38 StaticMeshActor2583 follows no sorted distance when its near and far culls agree").toBeNull();
    expect(swampTree!.sectionCulls, "RM-37 StaticMeshActor2583 keeps the actor winding on its two bark and three TreatAsTwoSided leaf sections")
      .toEqual(["clockwise", "clockwise", "clockwise", "clockwise", "clockwise"]);
    mkdirSync(evidenceFolder, { recursive: true });
    await page.screenshot({ path: resolve(evidenceFolder, "world-static-mesh-materials-20_21-desktop.png") });
    writeFileSync(resolve(evidenceFolder, "world-static-mesh-materials-20_21-inspection.json"), JSON.stringify(slots, null, 2));
    expect(pageErrors).toEqual([]);
  });

  for (const terrainTileId of terrainTileIds) {
    test(`draws tile ${terrainTileId} terrain layers through the UE2 library and names the open L2FogInfo inputs at 1440 x 900`, async ({ page }) => {
      const resource = tileResource(terrainTileId, "terrain-materials");
      test.skip(resource === null, `the world lane store has no tile ${terrainTileId} with a terrain-materials resource; run the tile batch`);
      test.setTimeout(tileLoadTimeout + 60_000);
      const listing = readJson<TerrainMaterialsListing>(laneStoreFile(resource!.manifest));
      const pageErrors: string[] = [];
      page.on("pageerror", error => pageErrors.push(error.message));
      await page.goto(`/?map=${terrainTileId}`);
      await expect.poll(async () => (await staticMeshSlots(page))?.terrainLayers?.meshCount ?? 0, { timeout: tileLoadTimeout, intervals: [1_000] })
        .toBeGreaterThan(0);
      const lighting = (await staticMeshSlots(page))!;
      const terrain = lighting.terrainLayers!;
      expect(terrain.gap).toBeNull();
      if (terrainSectorLightingStaged(terrainTileId)) expect(terrain.lighting.litMeshCount, "lit after the lighting step 15 restage").toBeGreaterThan(0);
      else expect(terrain.lighting.litMeshCount, `tile ${terrainTileId} lighting predates lighting step 15; restage --step lighting for lit terrain`).toBe(0);
      expect(terrain.lighting.composition).toMatchObject({ status: "measured-fixed-function", path: "fixed-function path",
        reasons: ["terrain-layer-pass-store-rounding-unmeasured", "terrain-sector-visible-rebuild-order-unmodelled"] });
      expectTerrainLayersFollowTheListing(terrain, listing);
      expect(terrain.samplerCount).toBeLessThanOrEqual(webGpuDefaultSampledTexturesPerStage);
      expect(terrain.quadClasses!.withoutConvertedLayer).toBe(0);
      expect(terrain.statusCounts["library-terrain-layers"]).toBe(terrain.meshCount);
      const environment = lighting.cameraEnvironment!;
      if (lightingFogInfoCount(terrainTileId) > 0) expect(environment.gaps).toEqual(expect.arrayContaining(fogInfoUnresolvedGaps));
      else expect(environment.gaps.filter(gap => fogInfoUnresolvedGaps.includes(gap))).toEqual([]);
      expect(["camera-zone", "zone-without-fog", "none"]).toContain(environment.fog.source);
      mkdirSync(evidenceFolder, { recursive: true });
      await page.screenshot({ path: resolve(evidenceFolder, `world-terrain-layers-${terrainTileId}-desktop.png`) });
      writeFileSync(resolve(evidenceFolder, `world-terrain-layers-${terrainTileId}-inspection.json`), JSON.stringify({ terrainLayers: terrain, cameraEnvironment: environment }, null, 2));
      const centre = { x: desktopViewport.width * 0.25, y: desktopViewport.height * 0.5 };
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.down({ button: "right" });
      await page.mouse.move(centre.x, centre.y + horizonDragPixels, { steps: 12 });
      await page.mouse.up({ button: "right" });
      await page.screenshot({ path: resolve(evidenceFolder, `world-terrain-layers-${terrainTileId}-horizon-desktop.png`) });
      expect(pageErrors).toEqual([]);
    });
  }

  for (const terrainTileId of terrainGateTileIds) {
    test(`gates tile ${terrainTileId} terrain layers by the quad layer bits and names its sampler, unconverted and undecided layers at 1440 x 900`, async ({ page }) => {
      const resource = tileResource(terrainTileId, "terrain-materials");
      test.skip(resource === null, `the world lane store has no tile ${terrainTileId} with a terrain-materials resource; run the tile batch`);
      test.setTimeout(tileLoadTimeout + 60_000);
      const listing = readJson<TerrainMaterialsListing>(laneStoreFile(resource!.manifest));
      const pageErrors: string[] = [];
      page.on("pageerror", error => pageErrors.push(error.message));
      await page.goto(`/?map=${terrainTileId}`);
      await expect.poll(async () => (await staticMeshSlots(page))?.terrainLayers?.meshCount ?? 0, { timeout: tileLoadTimeout, intervals: [1_000] })
        .toBeGreaterThan(0);
      const terrain = (await staticMeshSlots(page))!.terrainLayers!;
      expectTerrainLayersFollowTheListing(terrain, listing);
      if (terrainTileId === terrainSamplerBudgetTileId) expect(terrain.gap).toBe(`terrain-layer-sampler-budget:${terrain.samplerCount}`);
      else expect([terrain.gap, terrain.samplerCount <= webGpuDefaultSampledTexturesPerStage]).toEqual([null, true]);
      mkdirSync(evidenceFolder, { recursive: true });
      writeFileSync(resolve(evidenceFolder, `world-terrain-quad-gate-${terrainTileId}-inspection.json`), JSON.stringify(terrain, null, 2));
      expect(pageErrors).toEqual([]);
    });
  }
});
