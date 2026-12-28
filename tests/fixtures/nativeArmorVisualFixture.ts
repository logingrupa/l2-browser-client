import type { NativeArmorMeshTypeCell } from "../../src/assets/native/nativeArmorMeshType";
import type { NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import type { ArmorProfile } from "../../src/assets/native/nativeEquippedItemPresentation";
import type { NativeEquippedItemSource } from "../../src/assets/native/nativeEquippedItemSource";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { nativeVisualFixture } from "./nativeVisualFixture";

export const eq4ItemTwentyTwoTextureName = "MFighter.MFighter_m001_t04_u";
export const eq4ItemTwentyTwoLoadedTexture = "MFighter.UpBody.MFighter_m001_t04_u";
export const fixtureChestCatalogId = (itemId: number) => `interlude:item:${itemId}:body-part:10:armor:0`;

export const maleFighterArmorProfile: ArmorProfile = { id: "armor-fixture",
  sourceEvidence: { actorClassDefaults: { class: "LineageWarrior.MFighter" }, animationFamilies: { meshType: 0 } } };

const bodyMeshPart = (sourceObject: string, bodyMeshField: string) => ({ sourceObject,
  sourceBinding: { meshPath: ["Char", 0, "body_mesh", bodyMeshField], meshReference: sourceObject } });

export const armorCharacterFixtureOptions = { skinned: true, nativeSkinWeights: true,
  provenanceMetadata: { parts: [bodyMeshPart("Fixture.Upper", "body_mesh1"), bodyMeshPart("Fixture.Lower", "body_mesh2")] } } as const;

export function armorCharacterFixture(options: Parameters<typeof nativeVisualFixture>[0] = {}): Promise<AssetPackage> {
  return nativeVisualFixture({ ...armorCharacterFixtureOptions, ...options });
}

export const armorChestPartFixtureOptions = { skinned: true, nativeSkinWeights: true, parts: ["Upper"],
  provenanceMetadata: { materialSlots: [{ texture: eq4ItemTwentyTwoLoadedTexture, nativeMaterialGraph: [] }] } };

export function armorChestPartFixture(material: string, options: Parameters<typeof nativeVisualFixture>[0] = {}): Promise<AssetPackage> {
  return nativeVisualFixture({ ...armorChestPartFixtureOptions, material, ...options });
}

export function chestCell(primaryMesh: string | null, primaryTexture: string | null = eq4ItemTwentyTwoTextureName): NativeArmorMeshTypeCell {
  return { element: 0, primaryMesh, primaryTexture: primaryMesh === null ? null : primaryTexture, addMesh: null, addTexture: null };
}

export function chestItemLookup(itemId: number, cell: NativeArmorMeshTypeCell): NativeCatalogLookup {
  const catalogId = fixtureChestCatalogId(itemId);
  return { status: "converted", key: `item:${itemId}`, namedGaps: [], record: { itemId, slot: "body-part:10", catalogIds: [catalogId],
    armorMeshTypeByCatalogId: { [catalogId]: { status: "served", armorMeshType: { meshType: 0, matrix: "primary", cells: [cell], source: "armor visual fixture" } } } } };
}

export interface ArmorEquippedItemSource extends NativeEquippedItemSource {
  readonly lookups: number[];
  readonly loads: string[];
}

export function armorEquippedItemSource(lookups: ReadonlyMap<number, NativeCatalogLookup>, packages: ReadonlyMap<string, AssetPackage>): ArmorEquippedItemSource {
  const lookupRequests: number[] = [], loadRequests: string[] = [];
  return {
    lookups: lookupRequests, loads: loadRequests,
    async lookup(itemId, signal) {
      signal.throwIfAborted(); lookupRequests.push(itemId);
      return lookups.get(itemId) ?? { status: "not-in-catalog", key: `item:${itemId}`, reason: "not in catalog" };
    },
    async loadModel(catalogId, signal) {
      signal.throwIfAborted(); loadRequests.push(catalogId);
      const asset = packages.get(catalogId);
      if (!asset) throw new Error(`model ${catalogId} is not in the served catalog`);
      return asset;
    },
  };
}
