import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { Scene } from "@babylonjs/core/scene";
import { NativeActor } from "../../src/assets/native/NativeActor";
import type { NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import { NativeEquippedBodyPartItems } from "../../src/assets/native/nativeEquippedBodyPartItems";
import type { BoneAnchorProfile } from "../../src/assets/native/nativeCharacterBoneAnchor";
import type { EquippedItemCharacter, PawnWeaponAttachInputs } from "../../src/assets/native/nativeEquippedItemPresentation";
import type { NativeEquippedItemSource } from "../../src/assets/native/nativeEquippedItemSource";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { servedBastardSwordMeshTransform, servedMFighterCollision, servedWeapongrpRowOfItem } from "../fixtures/weaponAttachFixture";
import { linkedSkeletalMeshEquipmentReadPendingReason, type PawnLinkedSkeletalMeshRead } from "../../src/animation/pawnLinkedSkeletalMesh";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";

interface Deferred<Value> {
  readonly promise: Promise<Value>;
  resolve(value: Value): void;
}

function deferred<Value>(): Deferred<Value> {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>(settle => { resolve = settle; });
  return { promise, resolve };
}

const weaponCatalogId = (itemId: number) => `interlude:item:${itemId}:body-part:7:weapon`;
const convertedWeapon = (itemId: number): NativeCatalogLookup => ({ status: "converted", key: `item:${itemId}`, namedGaps: [],
  record: { itemId, slot: "body-part:7", catalogIds: [weaponCatalogId(itemId)] } });
const boneAnchorProfile: BoneAnchorProfile = { sourceObject: "Fixture.Upper", sourceEvidence: { actorClassDefaults: {
  class: "LineageWarrior.Fixture", classPackageSha256: "b".repeat(64), HeadBone: "NativeRoot", RightHandBone: "NativeBone" } } };
const oneHandedWeaponRows: PawnWeaponAttachInputs = { collision: servedMFighterCollision,
  rowOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1, addBone: 0 } }) };

function drainPendingCallbacks(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

const releases: (() => void)[] = [];
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); vi.restoreAllMocks(); });

async function fixture(rowOfItem: WeaponHandnessOfItem = oneHandedWeaponRows.rowOfItem) {
  const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
  const lifetime = new AbortController();
  releases.push(() => { lifetime.abort(); scene.dispose(); engine.dispose(); });
  const characterAsset = await nativeVisualFixture({ skinned: true });
  const character = await NativeActor.create(scene, characterAsset, unlistedActorMaterialPrograms, lifetime.signal);
  const localPlayerCharacter: EquippedItemCharacter = { asset: characterAsset, boneAnchorProfile, weaponAttach: { ...oneHandedWeaponRows, rowOfItem, idMode: "object-id" } };
  releases.push(() => character.dispose());
  const weapon = await nativeVisualFixture({ skinned: true, parts: ["Sword"], material: "sword",
    provenanceMetadata: { nativeMeshTransform: servedBastardSwordMeshTransform } });
  const pendingLookups = new Map<number, Deferred<NativeCatalogLookup>>(), pendingModels = new Map<string, Deferred<AssetPackage>>();
  const lookupRequests: number[] = [], modelRequests: string[] = [];
  const source: NativeEquippedItemSource = {
    lookup(itemId) {
      lookupRequests.push(itemId);
      const lookup = deferred<NativeCatalogLookup>(); pendingLookups.set(itemId, lookup);
      return lookup.promise;
    },
    loadModel(catalogId) {
      modelRequests.push(catalogId);
      const model = deferred<AssetPackage>(); pendingModels.set(catalogId, model);
      return model.promise;
    },
  };
  const diagnostics: string[] = [], linkedSkeletalMeshReads: PawnLinkedSkeletalMeshRead[] = [];
  const items = new NativeEquippedBodyPartItems(source, lifetime.signal, diagnostic => diagnostics.push(diagnostic), () => {},
    read => linkedSkeletalMeshReads.push(read));
  releases.push(() => items.dispose());
  const createdModels = vi.spyOn(character, "createAttachedActor");
  const modelCreationsSettled = async () => { await Promise.allSettled(createdModels.mock.results.map(result => result.value)); await drainPendingCallbacks(); };
  const baseline = { meshes: scene.meshes.length, transformNodes: scene.transformNodes.length };
  return { scene, lifetime, character, weapon, source, items, diagnostics, linkedSkeletalMeshReads, pendingLookups, pendingModels, lookupRequests, modelRequests,
    modelCreationsSettled, baseline, equip: (equipment: Partial<Record<"body-part:6" | "body-part:7" | "body-part:14", number>>) => items.update(character, equipment, localPlayerCharacter),
    lookupRequested: (...itemIds: number[]) => vi.waitFor(() => expect(lookupRequests).toEqual(itemIds)) };
}

describe("native equipped body-part item lifecycle", () => {
  it("RW16-3: reports the fishing rod 6529 add_bone row as a linked skeletal mesh after a pending read, and no linked mesh once unequipped", async () => {
    const f = await fixture(servedWeapongrpRowOfItem);
    const pending: PawnLinkedSkeletalMeshRead = { status: "unresolved", reasons: [linkedSkeletalMeshEquipmentReadPendingReason] };
    f.equip({ "body-part:14": 6529 });
    await vi.waitFor(() => expect(f.linkedSkeletalMeshReads.at(-1)).toEqual({ status: "linked", itemIds: [6529] }));
    expect(f.linkedSkeletalMeshReads).toEqual([{ status: "none" }, pending, { status: "linked", itemIds: [6529] }]);
    f.equip({});
    expect(f.linkedSkeletalMeshReads.at(-1)).toEqual({ status: "none" });
    f.equip({ "body-part:7": 2 });
    await vi.waitFor(() => expect(f.linkedSkeletalMeshReads.at(-1)).toEqual({ status: "none" }));
    expect(f.linkedSkeletalMeshReads.slice(-2)).toEqual([pending, { status: "none" }]);
  });

  it("attaches a converted weapon under the hand anchor on its render slot and disposes the anchor and model on dispose", async () => {
    const f = await fixture();
    f.equip({ "body-part:7": 1 });
    await f.lookupRequested(1);
    f.pendingLookups.get(1)!.resolve(convertedWeapon(1));
    await vi.waitFor(() => expect(f.modelRequests).toEqual([weaponCatalogId(1)]));
    f.pendingModels.get(weaponCatalogId(1))!.resolve(f.weapon);
    await vi.waitFor(() => expect(f.items.anchorSnapshots().map(anchor => anchor.id)).toEqual(["render-slot:10"]));
    expect(f.scene.meshes.length).toBeGreaterThan(f.baseline.meshes);
    f.items.dispose();
    expect(f.items.anchorSnapshots()).toEqual([]);
    expect({ meshes: f.scene.meshes.length, transformNodes: f.scene.transformNodes.length }).toEqual(f.baseline);
  });

  it("never looks up or loads an item unequipped while its render slots resolve or its lookup is pending", async () => {
    const f = await fixture();
    f.equip({ "body-part:7": 1 });
    f.equip({});
    await drainPendingCallbacks();
    expect(f.lookupRequests).toEqual([]);
    f.equip({ "body-part:7": 1 });
    await f.lookupRequested(1);
    f.equip({});
    f.pendingLookups.get(1)!.resolve(convertedWeapon(1));
    await drainPendingCallbacks();
    expect(f.modelRequests).toEqual([]);
    expect(f.items.diagnostic).toBeNull();
    expect(f.diagnostics).toEqual([]);
  });

  it("leaves no model in the scene for an item unequipped while its model loads", async () => {
    const f = await fixture();
    f.equip({ "body-part:7": 1 });
    await f.lookupRequested(1);
    f.pendingLookups.get(1)!.resolve(convertedWeapon(1));
    await vi.waitFor(() => expect(f.modelRequests).toEqual([weaponCatalogId(1)]));
    f.equip({});
    f.pendingModels.get(weaponCatalogId(1))!.resolve(f.weapon);
    await f.modelCreationsSettled();
    expect(f.items.anchorSnapshots()).toEqual([]);
    expect(f.diagnostics).toEqual([]);
    expect({ meshes: f.scene.meshes.length, transformNodes: f.scene.transformNodes.length }).toEqual(f.baseline);
  });

  it("presents only the replacement when one slot swaps items before the first resolves", async () => {
    const f = await fixture();
    f.equip({ "body-part:7": 1 });
    await f.lookupRequested(1);
    f.equip({ "body-part:7": 2 });
    await f.lookupRequested(1, 2);
    f.pendingLookups.get(2)!.resolve(convertedWeapon(2));
    f.pendingLookups.get(1)!.resolve(convertedWeapon(1));
    await vi.waitFor(() => expect(f.modelRequests).toEqual([weaponCatalogId(2)]));
    f.pendingModels.get(weaponCatalogId(2))!.resolve(f.weapon);
    await vi.waitFor(() => expect(f.items.anchorSnapshots().map(anchor => anchor.id)).toEqual(["render-slot:10"]));
    await f.modelCreationsSettled();
    expect(f.modelRequests).toEqual([weaponCatalogId(2)]);
  });

  it("joins body-part gaps in equipment slot order before the render slot gaps whatever order the lookups resolve in", async () => {
    const f = await fixture();
    f.equip({ "body-part:6": 26, "body-part:7": 5 });
    await f.lookupRequested(26, 5);
    f.pendingLookups.get(5)!.resolve({ status: "gap", key: "item:5", reason: "no-mesh-in-row", coverageStatus: "gap" });
    f.pendingLookups.get(26)!.resolve({ status: "not-in-catalog", key: "item:26", reason: "not in catalog" });
    await vi.waitFor(() => expect(f.diagnostics).toHaveLength(2));
    expect(f.diagnostics).toEqual(["slot 10 item:5 gap: no-mesh-in-row", "item:26 not in catalog"]);
    expect(f.items.diagnostic).toBe("item:26 not in catalog; slot 10 item:5 gap: no-mesh-in-row");
    f.equip({ "body-part:7": 5 });
    expect(f.items.diagnostic).toBe("slot 10 item:5 gap: no-mesh-in-row");
  });

  it("names a weapon archive without a native mesh transform and attaches nothing", async () => {
    const f = await fixture();
    f.equip({ "body-part:7": 1 });
    await f.lookupRequested(1);
    f.pendingLookups.get(1)!.resolve(convertedWeapon(1));
    await vi.waitFor(() => expect(f.modelRequests).toEqual([weaponCatalogId(1)]));
    f.pendingModels.get(weaponCatalogId(1))!.resolve(await nativeVisualFixture({ skinned: true, parts: ["Sword"], material: "sword" }));
    await vi.waitFor(() => expect(f.diagnostics).toEqual(["slot 10 item:1 gap: weapon-archive-mesh-transform-missing:fixture:sword"]));
    expect(f.items.anchorSnapshots()).toEqual([]);
    expect({ meshes: f.scene.meshes.length, transformNodes: f.scene.transformNodes.length }).toEqual(f.baseline);
  });

  it("names the unserved pawn DrawScale for a weapon archive whose mesh origin is not zero and attaches nothing", async () => {
    const f = await fixture();
    f.equip({ "body-part:7": 1 });
    await f.lookupRequested(1);
    f.pendingLookups.get(1)!.resolve(convertedWeapon(1));
    await vi.waitFor(() => expect(f.modelRequests).toEqual([weaponCatalogId(1)]));
    f.pendingModels.get(weaponCatalogId(1))!.resolve(await nativeVisualFixture({ skinned: true, parts: ["Sword"], material: "sword",
      provenanceMetadata: { nativeMeshTransform: { ...servedBastardSwordMeshTransform, MeshOrigin: [0, 0, 4] } } }));
    await vi.waitFor(() => expect(f.diagnostics).toEqual(["slot 10 item:1 gap: weapon-attach-origin-correction-draw-scale-unserved"]));
    expect(f.items.anchorSnapshots()).toEqual([]);
  });

  it("presents the hand render slots again when another hand field changes and keeps them when armor changes", async () => {
    const f = await fixture();
    f.equip({ "body-part:7": 1 });
    await f.lookupRequested(1);
    f.equip({ "body-part:7": 1, "body-part:6": 26 });
    expect(f.lookupRequests).toEqual([1, 26]);
    f.equip({ "body-part:7": 1, "body-part:6": 26, "body-part:14": 124 });
    await f.lookupRequested(1, 26, 1);
  });

  it("drops a model that finishes loading after the character is disposed", async () => {
    const f = await fixture();
    f.equip({ "body-part:7": 1 });
    await f.lookupRequested(1);
    f.pendingLookups.get(1)!.resolve(convertedWeapon(1));
    await vi.waitFor(() => expect(f.modelRequests).toEqual([weaponCatalogId(1)]));
    f.items.dispose();
    f.pendingModels.get(weaponCatalogId(1))!.resolve(f.weapon);
    await f.modelCreationsSettled();
    expect(f.items.anchorSnapshots()).toEqual([]);
    expect(f.diagnostics).toEqual([]);
    expect({ meshes: f.scene.meshes.length, transformNodes: f.scene.transformNodes.length }).toEqual(f.baseline);
  });
});
