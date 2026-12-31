import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { servesAnimationFamilyClips, type ServedNpcProfile } from "./servedNpcFamilyKeys";

interface ServedCatalog {
  readonly models: readonly { readonly id: string }[];
  readonly npcProfiles?: readonly { readonly manifest: string }[];
}

export function servedNpcProfilesWithModelsOfStore(storeRoot: string): readonly ServedNpcProfile[] {
  const catalog = JSON.parse(readFileSync(resolve(storeRoot, "catalog.json"), "utf8")) as ServedCatalog;
  const modelIds = new Set(catalog.models.map(model => model.id));
  return (catalog.npcProfiles ?? [])
    .flatMap(pack => (JSON.parse(readFileSync(resolve(storeRoot, pack.manifest.slice("/l2/".length)), "utf8")) as { profiles: ServedNpcProfile[] }).profiles)
    .filter(profile => servesAnimationFamilyClips(profile) && profile.modelCatalogId !== undefined && modelIds.has(profile.modelCatalogId))
    .sort((first, second) => first.npcId - second.npcId);
}
