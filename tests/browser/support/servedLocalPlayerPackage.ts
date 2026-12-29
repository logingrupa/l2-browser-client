import type { Page } from "@playwright/test";
import { readAssetPackage, type AssetPackage } from "../../../src/assets/package/readAssetPackage";

const servedCatalogPath = "/l2/catalog.json";

interface ServedModelRecord { readonly assetId?: unknown; readonly archive?: unknown }

async function servedBytes(page: Page, path: string): Promise<Buffer> {
  const answer = await page.request.get(path);
  if (!answer.ok()) throw new Error(`The dev server answered ${answer.status()} for ${path}.`);
  return answer.body();
}

async function servedArchivePathOfAsset(page: Page, assetId: string): Promise<string> {
  const catalog = JSON.parse((await servedBytes(page, servedCatalogPath)).toString("utf-8")) as { models?: readonly ServedModelRecord[] };
  if (!Array.isArray(catalog.models)) throw new Error(`The served ${servedCatalogPath} has no models list.`);
  const archive = catalog.models.find(record => record.assetId === assetId)?.archive;
  if (typeof archive !== "string") throw new Error(`The served ${servedCatalogPath} has no archive for ${assetId}.`);
  return archive;
}

export async function readServedLocalPlayerPackage(page: Page): Promise<AssetPackage> {
  const assetId = await page.evaluate(() => window.__nativeSlice!.snapshot().playerProfile?.assetId ?? null);
  if (assetId === null) throw new Error("The native slice snapshot names no local player profile.");
  return readAssetPackage(new Uint8Array(await servedBytes(page, await servedArchivePathOfAsset(page, assetId))));
}
