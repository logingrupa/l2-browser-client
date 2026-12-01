import { expect, type Page } from "@playwright/test";
import type { TerrainLayerInspection } from "../../../src/scene/world/lighting/bindTerrainLayerMaterials";
import type { ServedTerrainMaterials } from "./servedSandboxRecords";

export async function readStartTileTerrainLayers(page: Page): Promise<TerrainLayerInspection> {
  return page.evaluate(() => {
    const lighting = window.__nativeSlice?.snapshot().world?.lighting;
    if (lighting === undefined) throw new Error("The native world reports no tile lighting.");
    if (!("terrainLayers" in lighting)) throw new Error(`The native world tile lighting is a gap: ${lighting.gap}`);
    return lighting.terrainLayers;
  });
}

export function expectTerrainLayersDrawnFromServedListing(terrainLayers: TerrainLayerInspection, listing: ServedTerrainMaterials): void {
  expect(terrainLayers.gap).toBeNull();
  expect(terrainLayers.samplerCount).toBeGreaterThan(0);
  expect(terrainLayers.drawnLayers.length).toBeGreaterThan(0);
  const portedLayerIndexes = listing.layers.filter(layer => layer.rootsPorted).map(layer => layer.index);
  expect(portedLayerIndexes, "every drawn layer has ported roots in the served listing").toEqual(expect.arrayContaining([...terrainLayers.drawnLayers]));
  const undrawnLayerIndexes = listing.layers.map(layer => layer.index).filter(index => !terrainLayers.drawnLayers.includes(index));
  expect(terrainLayers.layerReasons.map(layer => layer.index), "every undrawn served layer names its reasons").toEqual(expect.arrayContaining(undrawnLayerIndexes));
  expect(terrainLayers.quadLayerBits?.sha256).toBe(listing.quadLayerBits.sha256);
}
