import { existsSync, readFileSync } from "node:fs";
import { vi } from "vitest";
import { fetchVerifiedNativeResource } from "../../src/assets/native/fetchVerifiedNativeResource";
import { readAssetPackage, type AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { NativeFlamePlan } from "../../src/scene/world/nativeFlameGraphContract";
import { readTileChunkManifests } from "../../src/scene/world/nativeTileChunkContents";
import { prepareNativeTileFlamePlan, tileFlameDeclarations } from "../../src/scene/world/nativeTileFlamePlan";
import { readNativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { sandboxStartTileId } from "../../src/scene/world/selectedNativeTile";

export const servedStoreCatalogPath = "public/l2/catalog.json";
export const servedStoreCatalogPresent = existsSync(servedStoreCatalogPath);
export const servedStoreCatalogAbsentReason = `needs the served native store catalog at ${servedStoreCatalogPath}`;

export interface ServedTileFlameRoute {
  readonly archive: string;
  readonly archiveSha256: string;
  readonly asset: AssetPackage;
  readonly plan: NativeFlamePlan;
  readonly slotProgramIds: readonly [string, string] | null;
}

async function servedStoreResponse(url: string): Promise<Response> {
  const path = `public${url}`;
  return existsSync(path) ? new Response(readFileSync(path)) : new Response("missing", { status: 404 });
}

export async function readServedTileFlameRoute(): Promise<ServedTileFlameRoute> {
  const signal = new AbortController().signal;
  vi.stubGlobal("fetch", servedStoreResponse);
  try {
    const pinnedTile = await readNativeTileManifest(sandboxStartTileId, signal);
    if (pinnedTile === null) throw new Error(`The served catalog lists no tile ${sandboxStartTileId}.`);
    const declarations = tileFlameDeclarations(await readTileChunkManifests(pinnedTile.manifest, signal));
    if (declarations.kind === "gap") throw new Error(declarations.reason);
    if (declarations.flameModelArchive === null) throw new Error(`Served tile ${sandboxStartTileId} lists no flame model.`);
    const { archive, archiveSha256 } = declarations.flameModelArchive;
    const asset = await readAssetPackage(await fetchVerifiedNativeResource(archive, archiveSha256, signal));
    const planResult = await prepareNativeTileFlamePlan(pinnedTile.manifest, declarations.flameModelArchive, signal);
    if (planResult.kind === "gap") throw new Error(planResult.reason);
    return { archive, archiveSha256, asset, plan: planResult.plan, slotProgramIds: planResult.slotProgramIds };
  } finally {
    vi.unstubAllGlobals();
  }
}
