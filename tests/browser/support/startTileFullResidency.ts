import { expect, type Page } from "@playwright/test";
import { nativeTileCollisionCellId } from "../../../src/scene/world/movement/nativeTileCollisionCellId";
import { sandboxStartTileId } from "../../../src/scene/world/selectedNativeTile";
import type { ServedStartTile } from "./servedSandboxRecords";

const fullResidencyTimeout = 120_000;
const residencyPollingMilliseconds = 250;

export async function waitForFullStartTileResidency(page: Page, startTile: ServedStartTile): Promise<void> {
  const requiredCellIds = startTile.chunkIds.map(chunkId => nativeTileCollisionCellId(sandboxStartTileId, chunkId));
  await page.waitForFunction(requiredCellIds => {
    const residency = window.__nativeSlice?.snapshot().world?.residency;
    if (residency === undefined) return false;
    const settledCellIds = new Set([...residency.loadedCellIds, ...residency.failedChunks.map(chunk => chunk.cellId)]);
    return requiredCellIds.every(cellId => settledCellIds.has(cellId));
  }, requiredCellIds, { timeout: fullResidencyTimeout, polling: residencyPollingMilliseconds });
  const residency = await page.evaluate(() => window.__nativeSlice!.snapshot().world!.residency!);
  expect(residency.failedChunks.filter(chunk => requiredCellIds.includes(chunk.cellId)), `every ${sandboxStartTileId} chunk loads`).toEqual([]);
  expect(requiredCellIds.filter(cellId => !residency.loadedCellIds.includes(cellId)), `all ${requiredCellIds.length} ${sandboxStartTileId} chunks are resident`).toEqual([]);
}
