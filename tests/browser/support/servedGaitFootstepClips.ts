import type { Page } from "@playwright/test";
import { parseActorClipEvents } from "../../../src/assets/native/actorClipEvents";
import { readAssetPackage } from "../../../src/assets/package/readAssetPackage";

const servedCatalogPath = "/l2/catalog.json";
const animationFamiliesFileName = "animation-families.json";
const gaitAnimationFields = ["WalkAnimName", "RunAnimName"] as const;
const notifySoundType = "AnimNotify_Sound";
const unnamedNotifySounds: ReadonlySet<string | null> = new Set([null, "", "None"]);

interface ServedModelRecord { readonly assetId?: unknown; readonly archive?: unknown }
interface ServedAnimationFamily { readonly fields?: Readonly<Record<string, { readonly value?: unknown }>> }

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

function gaitClipNamesOfFamilies(familiesDocument: unknown): ReadonlySet<string> {
  const families = (familiesDocument as { families?: readonly ServedAnimationFamily[] }).families;
  if (!Array.isArray(families)) throw new Error(`The served ${animationFamiliesFileName} has no families list.`);
  return new Set(families.flatMap(family => gaitAnimationFields.flatMap(field => {
    const value = family.fields?.[field]?.value;
    return typeof value === "string" ? [value.toLowerCase()] : [];
  })));
}

export async function servedLocalPlayerGaitClipsCarryingFootstepNotifies(page: Page): Promise<readonly string[]> {
  const assetId = await page.evaluate(() => window.__nativeSlice!.snapshot().playerProfile?.assetId ?? null);
  if (assetId === null) throw new Error("The native slice snapshot names no local player profile.");
  const archive = await readAssetPackage(new Uint8Array(await servedBytes(page, await servedArchivePathOfAsset(page, assetId))));
  const familiesFile = archive.files.get(animationFamiliesFileName);
  if (familiesFile === undefined) throw new Error(`The served archive of ${assetId} has no ${animationFamiliesFileName}.`);
  const gaitClipNames = gaitClipNamesOfFamilies(JSON.parse(new TextDecoder().decode(familiesFile)));
  const footstepClips = parseActorClipEvents(archive.manifest.animationEvents)
    .filter(event => event.type === notifySoundType && unnamedNotifySounds.has(event.sound) && gaitClipNames.has(event.clip.toLowerCase()))
    .map(event => event.clip);
  return [...new Set(footstepClips)].sort();
}
