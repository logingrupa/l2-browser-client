import { existsSync, readFileSync } from "node:fs";
import { expect } from "vitest";
import { readAssetPackage, sha256, type AssetPackage } from "../../src/assets/package/readAssetPackage";

interface ServedModelRecord { readonly id: string; readonly archive: string; readonly archiveSha256: string }

const servedCatalogPath = "public/l2/catalog.json";
const servedModelRecords = existsSync(servedCatalogPath)
  ? (JSON.parse(readFileSync(servedCatalogPath, "utf8")) as { models: ServedModelRecord[] }).models : [];

export function servedModelArchivePath(catalogId: string): string | null {
  const records = servedModelRecords.filter(record => record.id === catalogId);
  if (records.length !== 1) return null;
  const archivePath = `public${records[0]!.archive}`;
  return existsSync(archivePath) ? archivePath : null;
}

export async function readServedModelArchive(catalogId: string): Promise<AssetPackage> {
  const record = servedModelRecords.find(candidate => candidate.id === catalogId)!;
  const bytes = new Uint8Array(readFileSync(servedModelArchivePath(catalogId)!));
  expect(await sha256(bytes)).toBe(record.archiveSha256);
  return readAssetPackage(bytes);
}
