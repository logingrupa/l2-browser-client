import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareHandedLocalPlayerLocomotion } from "./support/nativeVisualPawnLocomotionFixture";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { Scene } from "@babylonjs/core/scene";
import { NativeActor } from "../../src/assets/native/NativeActor";
import { nativeCharacterFactory, type NativeCharacterProfile } from "../../src/assets/native/NativeCharacterVisual";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { WorldEntity } from "../../src/world/worldTypes";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { nativeVisualClips } from "../fixtures/nativeVisualFixture";
import { armorCharacterFixture, armorChestPartFixture, armorEquippedItemSource, chestCell, chestItemLookup, eq4ItemTwentyTwoLoadedTexture,
  eq4ItemTwentyTwoTextureName, fixtureChestCatalogId, maleFighterArmorProfile } from "../fixtures/nativeArmorVisualFixture";

const initial: WorldEntity = { id: "armor-player", kind: "local-player", displayName: "Armor fixture", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };

describe("armor render slots through the character presentation", () => {
  let engine: NullEngine, scene: Scene, visuals: CharacterVisual[];
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); visuals = []; });
  afterEach(() => { for (const visual of visuals) visual.dispose(); scene.dispose(); engine.dispose(); vi.restoreAllMocks(); });

  async function create(lookups: ReadonlyMap<number, NativeCatalogLookup>, packages: ReadonlyMap<string, AssetPackage>,
    profile: Partial<NativeCharacterProfile> = { armorProfile: maleFighterArmorProfile }) {
    const source = armorEquippedItemSource(lookups, packages), status = vi.fn<(message: string) => void>();
    const asset = await armorCharacterFixture();
    const visual = nativeCharacterFactory(new Map([["fixture", { asset, clips: nativeVisualClips, localPlayerLocomotion: bareHandedLocalPlayerLocomotion(asset),
      ...profile }]]), source, unlistedActorMaterialPrograms)(scene, initial, status);
    visuals.push(visual); await visual.ready;
    return { visual, source, status };
  }
  function enabledMaterials() { return scene.meshes.filter(mesh => mesh.getTotalVertices() && mesh.isEnabled()).map(mesh => mesh.material?.name).sort(); }
  const chestSlot = (visual: CharacterVisual) => visual.armorRenderSlots().find(slot => slot.slot === 2)!;
  const resources = () => ({ meshes: scene.meshes.length, transformNodes: scene.transformNodes.length, skeletons: scene.skeletons.length,
    animationGroups: scene.animationGroups.length, materials: scene.materials.length });

  it("binds a served chest cell to the default part by raw index, hides the default and tags the armor meshes for picking", async () => {
    const leather = await armorChestPartFixture("leather");
    const { visual } = await create(new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))]]), new Map([[fixtureChestCatalogId(22), leather]]));
    visual.setEntity({ ...initial, equipment: { "body-part:10": 22 } });
    await vi.waitFor(() => expect(chestSlot(visual).status).toBe("bound"));
    expect(chestSlot(visual)).toEqual({ slot: 2, status: "bound", itemId: 22, defaultSourceObject: "Fixture.Upper", catalogId: fixtureChestCatalogId(22),
      element: 0, armorSourceObject: "Fixture.Upper", primaryTexture: eq4ItemTwentyTwoTextureName, primaryTextureLoad: "survey-single-export",
      materialZeroObject: eq4ItemTwentyTwoLoadedTexture,
      gap: null, namedGaps: [] });
    expect(enabledMaterials()).toEqual(["base:Lower", "leather:Upper"]);
    const armorMeshes = scene.meshes.filter(mesh => mesh.material?.name === "leather:Upper" && mesh.getTotalVertices() > 0);
    const bodyUpper = scene.meshes.find(mesh => mesh.material?.name === "base:Upper")!;
    for (const mesh of armorMeshes) {
      expect(mesh.skeleton).toBe(bodyUpper.skeleton); expect(mesh.isPickable).toBe(true); expect(mesh.metadata?.clientEntityId).toBe(initial.id);
    }
    expect(visual.armorRenderSlots().filter(slot => slot.slot !== 2).map(slot => slot.status)).toEqual(["default", "default", "default"]);
    expect(visual.missingAssetDiagnostic).toBeNull();
  });

  it("hides the default part for an empty cell and shows it again when the item is removed, leaking nothing", async () => {
    const leather = await armorChestPartFixture("leather");
    const { visual } = await create(new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))], [23, chestItemLookup(23, chestCell(null))]]),
      new Map([[fixtureChestCatalogId(22), leather]]));
    const before = resources();
    visual.setEntity({ ...initial, equipment: { "body-part:10": 23 } });
    await vi.waitFor(() => expect(chestSlot(visual).status).toBe("empty"));
    expect(enabledMaterials()).toEqual(["base:Lower"]);
    visual.setEntity({ ...initial, equipment: { "body-part:10": 22 } });
    await vi.waitFor(() => expect(chestSlot(visual).status).toBe("bound"));
    visual.setEntity({ ...initial, equipment: {} });
    await vi.waitFor(() => expect(chestSlot(visual)).toMatchObject({ status: "default", itemId: null, gap: null }));
    expect(enabledMaterials()).toEqual(["base:Lower", "base:Upper"]);
    expect(resources()).toEqual(before);
  });

  it("swaps one chest for another and disposes the first armor without leaking it", async () => {
    const leather = await armorChestPartFixture("leather"), plate = await armorChestPartFixture("plate");
    const { visual } = await create(new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))], [24, chestItemLookup(24, chestCell("Fixture.Upper"))]]),
      new Map([[fixtureChestCatalogId(22), leather], [fixtureChestCatalogId(24), plate]]));
    visual.setEntity({ ...initial, equipment: { "body-part:10": 22 } });
    await vi.waitFor(() => expect(chestSlot(visual).status).toBe("bound"));
    const bound = resources();
    visual.setEntity({ ...initial, equipment: { "body-part:10": 24 } });
    await vi.waitFor(() => expect(chestSlot(visual)).toMatchObject({ status: "bound", itemId: 24 }));
    expect(enabledMaterials()).toEqual(["base:Lower", "plate:Upper"]);
    expect(scene.materials.some(material => material.name === "leather:Upper")).toBe(false);
    expect(resources()).toEqual(bound);
    visual.dispose();
    expect(scene.meshes).toHaveLength(0); expect(scene.transformNodes).toHaveLength(0); expect(scene.skeletons).toHaveLength(0);
  });

  it("keeps the default and names the slot gap for an unserved mesh type, an absent record and another cell mesh, once per equipment change", async () => {
    const leather = await armorChestPartFixture("leather");
    const lookups = new Map([[22, chestItemLookup(22, chestCell("Fixture.Other"))]]);
    const { visual, source } = await create(lookups, new Map([[fixtureChestCatalogId(22), leather]]));
    visual.setEntity({ ...initial, equipment: { "body-part:10": 22 } });
    await vi.waitFor(() => expect(chestSlot(visual).gap).toBe("item:22 gap: armor-element-model-record-unserved:22:0"));
    expect(visual.missingAssetDiagnostic).toBe("slot 2 item:22 gap: armor-element-model-record-unserved:22:0");
    expect(enabledMaterials()).toEqual(["base:Lower", "base:Upper"]);
    for (const x of [1, 2, 3]) visual.setEntity({ ...initial, position: { x, y: 0, z: 0 }, equipment: { "body-part:10": 22 } });
    expect(source.lookups).toEqual([22]); expect(source.loads).toEqual([fixtureChestCatalogId(22)]);
    visual.setEntity({ ...initial, equipment: { "body-part:10": 9 } });
    await vi.waitFor(() => expect(chestSlot(visual).gap).toBe("item:9 gap: not in catalog"));
  });

  it("keeps the survey load kind on a slot whose served material slot 0 refuses the primary texture", async () => {
    const mismatched = await armorChestPartFixture("leather", { provenanceMetadata: { materialSlots: [{ texture: "Fixture.Mismatch.Material", nativeMaterialGraph: [] }] } });
    const { visual } = await create(new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))]]), new Map([[fixtureChestCatalogId(22), mismatched]]));
    visual.setEntity({ ...initial, equipment: { "body-part:10": 22 } });
    await vi.waitFor(() => expect(chestSlot(visual).gap).toContain("material slot 0"));
    expect(chestSlot(visual)).toMatchObject({ status: "default", itemId: 22, primaryTexture: eq4ItemTwentyTwoTextureName,
      primaryTextureLoad: "survey-single-export" });
    expect(chestSlot(visual).gap).toContain("Fixture.Mismatch.Material");
    expect(enabledMaterials()).toEqual(["base:Lower", "base:Upper"]);
  });

  it("names the absent player profile of an NPC pawn and an unserved default part for a slot", async () => {
    const leather = await armorChestPartFixture("leather");
    const lookups = new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))]]), packages = new Map([[fixtureChestCatalogId(22), leather]]);
    const npc = await create(lookups, packages, {});
    npc.visual.setEntity({ ...initial, equipment: { "body-part:10": 22 } });
    await vi.waitFor(() => expect(chestSlot(npc.visual).gap).toBe("item:22 gap: armor-pawn-player-profile-absent"));
    const player = await create(new Map([[34, { status: "converted", key: "item:34", namedGaps: [], record: { itemId: 34, slot: "body-part:12",
      catalogIds: ["interlude:item:34:body-part:12:armor:0"], armorMeshTypeByCatalogId: { "interlude:item:34:body-part:12:armor:0": { status: "served",
        armorMeshType: { meshType: 0, matrix: "primary", cells: [chestCell("Fixture.Boots")], source: "armor visual fixture" } } } } }]]), new Map());
    player.visual.setEntity({ ...initial, equipment: { "body-part:12": 34 } });
    await vi.waitFor(() => expect(player.visual.armorRenderSlots()[0]).toMatchObject({ status: "default", defaultSourceObject: null,
      gap: "item:34 gap: character-body-mesh-slot-unserved:body_mesh4" }));
  });

  it("drops an armor that finishes loading after the character is disposed", async () => {
    const leather = await armorChestPartFixture("leather");
    const { visual } = await create(new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))]]), new Map([[fixtureChestCatalogId(22), leather]]));
    const bind = vi.spyOn(NativeActor.prototype, "bindArmorPartByRawIndex");
    visual.setEntity({ ...initial, equipment: { "body-part:10": 22 } });
    await vi.waitFor(() => expect(bind).toHaveBeenCalledOnce());
    visual.dispose();
    await Promise.allSettled(bind.mock.results.map(result => result.value));
    expect(scene.meshes).toHaveLength(0); expect(scene.transformNodes).toHaveLength(0);
  });
});
