import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import type { NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import type { BoneAnchorProfile } from "../../src/assets/native/nativeCharacterBoneAnchor";
import { bodyPartItemGapReason, presentWeaponAttachRoute, weaponRenderSlotSteps, type EquippedItemCharacter,
  type PawnWeaponAttachInputs } from "../../src/assets/native/nativeEquippedItemPresentation";
import type { NativeEquippedItemSource } from "../../src/assets/native/nativeEquippedItemSource";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { BodyPartEquipmentSlot, WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import { servedPlayerCharacterProfile } from "../../src/runtime/sandboxCharacterAppearances";
import { weaponAttachRouteNamedGapsOfIdMode, weaponAttachSelectorRule } from "../../src/assets/native/nativeWeaponAttachSlot";
import { weaponAttachScale, weaponAttachScaleFormula } from "../../src/assets/native/nativeWeaponAttachTransform";
import { servedBastardSwordMeshTransform, servedFFighterCollision, servedMFighterCollision, servedWeapongrpRowOfItem } from "../fixtures/weaponAttachFixture";

const weaponRecordId = (itemId: number, slot: BodyPartEquipmentSlot) => `interlude:item:${itemId}:${slot}:weapon`;
const convertedWeapon = (itemId: number, slot: BodyPartEquipmentSlot, catalogIds = [weaponRecordId(itemId, slot)]): NativeCatalogLookup => ({
  status: "converted", key: `item:${itemId}`, namedGaps: [], record: { itemId, slot, catalogIds, playerProfileIds: [] } });
const weaponLookup = convertedWeapon(1, "body-part:7");
const armorLookup: NativeCatalogLookup = { status: "converted", key: "item:26", namedGaps: [], record: { itemId: 26, slot: "body-part:6",
  catalogIds: ["interlude:item:26:body-part:6:armor:0", "interlude:item:26:body-part:6:armor:2"], playerProfileIds: [] } };
const upperLookup: NativeCatalogLookup = { status: "converted", key: "item:22", namedGaps: [],
  record: { itemId: 22, slot: "upper", catalogIds: ["fighter-equipment:0"], playerProfileIds: ["human-male-fighter"] } };
const classDefaults = { class: "LineageWarrior.Fixture", classPackageSha256: "b".repeat(64), HeadBone: "NativeRoot", RightHandBone: "NativeBone" };
const leftBoneClassDefaults = { ...classDefaults, LeftHandBone: "NativeRoot", LeftArmBone: "NativeRoot", RightArmBone: "NativeBone" };
const boneAnchorProfile: BoneAnchorProfile = { sourceObject: "Fixture.Upper", sourceEvidence: { actorClassDefaults: classDefaults } };
const leftBoneAnchorProfile: BoneAnchorProfile = { sourceObject: "Fixture.Upper", sourceEvidence: { actorClassDefaults: leftBoneClassDefaults } };
const mfighterWeaponAttach: PawnWeaponAttachInputs = { rowOfItem: servedWeapongrpRowOfItem, collision: servedMFighterCollision };

async function presentedSlots(equipment: WorldEntity["equipment"], character: EquippedItemCharacter, lookups: ReadonlyMap<number, NativeCatalogLookup>) {
  return (await weaponRenderSlotSteps(equipment, character)).map(step => step.kind === "gap" ? step.diagnostic
    : { slot: step.route.slot, presentation: presentWeaponAttachRoute(step, lookups.get(step.route.itemId)!, character) });
}

describe("body-part items outside the hand fields", () => {
  it.each([
    ["armor in its body-part slot", armorLookup, "body-part:6", "item:26 gap: equipment-slot-meaning-undecoded:6"],
    ["a weapon record converted for a body part outside the hand fields", convertedWeapon(2505, "body-part:0"), "body-part:0",
      "item:2505 gap: weapon-attach-body-part-route-undecoded:0"],
    ["an item equipped into another body-part slot", weaponLookup, "body-part:3", "item:1 converted for body-part:7, not body-part:3"],
    ["an upper-slot item equipped into a body-part slot", upperLookup, "body-part:10", "item:22 converted for upper, not body-part:10"],
    ["an item not in the catalog", { status: "not-in-catalog", key: "item:9", reason: "not in catalog" }, "body-part:6", "item:9 not in catalog"],
    ["an item with a coverage gap", { status: "gap", key: "item:5", reason: "no-mesh-in-row", coverageStatus: "gap" }, "body-part:6", "item:5 gap: no-mesh-in-row"],
  ] as const)("gives a gap with the reason text for %s", (_label, lookup, slot, reason) => {
    expect(bodyPartItemGapReason(slot, lookup)).toBe(reason);
  });
});

describe("weapon render slot presentation", () => {
  it("routes a local player weapon to slot 10 at the RightHandBone of its class defaults with the attach scale of its collision", async () => {
    const asset = await nativeVisualFixture({ skinned: true });
    expect(await presentedSlots({ "body-part:7": 1 }, { asset, boneAnchorProfile, weaponAttach: { ...mfighterWeaponAttach, idMode: "object-id" } },
      new Map([[1, weaponLookup]]))).toEqual([{ slot: 10, presentation: { kind: "weapon-attach", catalogId: weaponRecordId(1, "body-part:7"),
      sourceObject: "Fixture.Upper", boneName: "NativeBone",
      route: { status: "routed", slot: 10, idMode: "object-id", field: "right-hand", equipmentSlot: "body-part:7", itemId: 1, handness: 1,
        boneProperty: "RightHandBone", meshElement: 0, rule: weaponAttachSelectorRule("object-id", 10), namedGaps: weaponAttachRouteNamedGapsOfIdMode["object-id"] },
      scale: { value: 1, formula: weaponAttachScaleFormula, collisionRadius: 9, collisionHeight: 23 } } }]);
  });

  it("draws element 0 of a converted handness 3 row in B on slot 10 and names the unserved element 1 record on slot 11", async () => {
    const asset = await nativeVisualFixture({ skinned: true }), dual = convertedWeapon(1299, "body-part:14");
    const slots = await presentedSlots({ "body-part:14": 1299 }, { asset, boneAnchorProfile: leftBoneAnchorProfile,
      weaponAttach: { ...mfighterWeaponAttach, idMode: "direct-class-id" } }, new Map([[1299, dual]]));
    expect(slots).toMatchObject([{ slot: 10, presentation: { kind: "weapon-attach", catalogId: weaponRecordId(1299, "body-part:14"), route: { meshElement: 0 } } },
      { slot: 11, presentation: { kind: "gap", reason: "item:1299 gap: weapon-mesh-element-record-unserved:1299:1" } }]);
  });

  it.each([
    ["bow 13 in B", { "body-part:14": 13 }, 13, "body-part:14", 11, "item:13 gap: actor-default-unresolved:LeftHandBone"],
    ["the (8,1) one-hander 5802 in L", { "body-part:8": 5802 }, 5802, "body-part:8", 11, "item:5802 gap: actor-default-unresolved:LeftHandBone"],
    ["shield 20 in L", { "body-part:8": 20 }, 20, "body-part:8", 13, "item:20 gap: actor-default-unresolved:LeftArmBone"],
  ] as const)("names the absent class default bone for %s", async (_label, equipment, itemId, slot, renderSlot, reason) => {
    const asset = await nativeVisualFixture({ skinned: true });
    expect(await presentedSlots(equipment, { asset, boneAnchorProfile, weaponAttach: { ...mfighterWeaponAttach, idMode: "object-id" } },
      new Map([[itemId, convertedWeapon(itemId, slot)]]))).toEqual([{ slot: renderSlot, presentation: { kind: "gap", reason } }]);
  });

  it("names a null class default bone and the served character-0 profile fixture, which carries no actorClassDefaults", async () => {
    const asset = await nativeVisualFixture({ skinned: true }), lookups = new Map([[1, weaponLookup]]);
    const nullRightHand = { sourceObject: "Fixture.Upper", sourceEvidence: { actorClassDefaults: { ...classDefaults, RightHandBone: null } } };
    expect(await presentedSlots({ "body-part:7": 1 }, { asset, boneAnchorProfile: nullRightHand, weaponAttach: { ...mfighterWeaponAttach, idMode: "object-id" } },
      lookups)).toEqual([{ slot: 10, presentation: { kind: "gap", reason: "item:1 gap: actor-default-unresolved:RightHandBone" } }]);
    expect(servedCharacterZeroPlayerProfile.sourceEvidence).not.toHaveProperty("actorClassDefaults");
    const servedPlayer = servedPlayerCharacterProfile(servedCharacterZeroPlayerProfile, asset, servedWeapongrpRowOfItem);
    expect(await presentedSlots({ "body-part:7": 1 }, { asset, boneAnchorProfile: servedPlayer.boneAnchorProfile!,
      weaponAttach: { ...servedPlayer.weaponAttach!, idMode: "object-id" } }, lookups))
      .toEqual([{ slot: 10, presentation: { kind: "gap", reason: "item:1 gap: actor-default-unresolved:RightHandBone" } }]);
  });

  it("prefixes selector gaps with their render slot and names every hand item of a pawn without weapon attach inputs", async () => {
    const asset = await nativeVisualFixture({ skinned: true });
    expect(await presentedSlots({ "body-part:7": 99999 }, { asset, weaponAttach: { ...mfighterWeaponAttach, idMode: "direct-class-id" } }, new Map()))
      .toEqual([10, 11, 12].map(slot => `slot ${slot} item:99999 gap: weapon-attach-row-outside-selector-scope:99999`));
    expect(await presentedSlots({ "body-part:7": 1, "body-part:8": 20 }, { asset, boneAnchorProfile }, new Map()))
      .toEqual(["item:1 gap: weapon-attach-remote-pawn-class-id-path-unwired", "item:20 gap: weapon-attach-remote-pawn-class-id-path-unwired"]);
  });
});

describe("weapon render slots on a native character visual", () => {
  const releases: (() => void)[] = [];
  afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });
  const remote: WorldEntity = { id: "served-character", kind: "remote-player", appearanceId: "fixture", displayName: "Fixture",
    health: 100, maximumHealth: 100, animation: "idle", position: { x: 0, y: 0, z: 0 }, orientationRadians: 0 };
  const local: WorldEntity = { ...remote, id: "local-player", kind: "local-player" };
  const npc: WorldEntity = { ...remote, id: "npc-1", kind: "monster" };

  async function characterVisual(initial: WorldEntity, collision: PawnWeaponAttachInputs["collision"] = servedMFighterCollision) {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    releases.push(() => { scene.dispose(); engine.dispose(); });
    const weapon = await nativeVisualFixture({ skinned: true, parts: ["Sword"], material: "sword",
      provenanceMetadata: { nativeMeshTransform: servedBastardSwordMeshTransform } });
    const lookups = new Map([[1, weaponLookup], [26, armorLookup], [13, convertedWeapon(13, "body-part:14")], [20, convertedWeapon(20, "body-part:8")],
      [2505, convertedWeapon(2505, "body-part:7")]]);
    const loadedCatalogIds: string[] = [];
    const source: NativeEquippedItemSource = {
      lookup: async itemId => lookups.get(itemId) ?? { status: "not-in-catalog", key: `item:${itemId}`, reason: "not in catalog" },
      loadModel: async catalogId => { loadedCatalogIds.push(catalogId); return weapon; },
    };
    const statuses: string[] = [];
    const visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture({ skinned: true }), clips: nativeVisualClips,
      boneAnchorProfile: leftBoneAnchorProfile, weaponAttach: { rowOfItem: servedWeapongrpRowOfItem, collision } }]]), source,
    unlistedActorMaterialPrograms)(scene, initial, message => statuses.push(message));
    releases.push(() => visual.dispose());
    await visual.ready;
    return { scene, visual, statuses, loadedCatalogIds };
  }

  const drawnSlots = (visual: Awaited<ReturnType<typeof characterVisual>>["visual"]) => visual.attachmentSnapshot().map(anchor => anchor.id);

  it("attaches a local player weapon on render slot 10 under the class-default hand bone, shows armor as its gap and removes both on unequip", async () => {
    const { scene, visual, statuses, loadedCatalogIds } = await characterVisual(local);
    const meshesBeforeEquip = scene.meshes.length;
    visual.setEntity({ ...local, equipment: { "body-part:6": 26, "body-part:7": 1 } });
    await vi.waitFor(() => expect(visual.attachmentSnapshot().find(anchor => anchor.id === "render-slot:10")?.attachedMeshNames).toEqual(["Sword"]));
    expect(visual.attachmentSnapshot()).toMatchObject([{ id: "render-slot:10", sourceObject: "Fixture.Upper", boneName: "NativeBone", status: "ready",
      weaponAttach: { slot: 10, idMode: "object-id", field: "right-hand", itemId: 1, boneProperty: "RightHandBone", boneName: "NativeBone", meshElement: 0,
        scale: { value: 1 }, matrix: { originCorrection: { status: "applied", meshOrigin: [0, 0, 0] } } } }]);
    expect(visual.missingAssetDiagnostic).toBe("item:26 gap: equipment-slot-meaning-undecoded:6");
    expect(statuses).toContain("item:26 gap: equipment-slot-meaning-undecoded:6");
    expect(loadedCatalogIds).toEqual([weaponRecordId(1, "body-part:7")]);
    visual.setEntity({ ...local, equipment: {} });
    expect(visual.attachmentSnapshot()).toEqual([]);
    expect(visual.missingAssetDiagnostic).toBeNull();
    expect(scene.meshes.length).toBe(meshesBeforeEquip);
  });

  it.each([
    ["bow 13 in B on slot 11", { "body-part:14": 13 }, "render-slot:11", 11, "LeftHandBone"],
    ["shield 20 in L on slot 13", { "body-part:8": 20 }, "render-slot:13", 13, "LeftArmBone"],
  ] as const)("binds %s to the joint the profile names and reports slot, bone property and mesh element", async (_label, equipment, id, slot, boneProperty) => {
    const { visual } = await characterVisual(local);
    visual.setEntity({ ...local, equipment });
    await vi.waitFor(() => expect(drawnSlots(visual)).toEqual([id]));
    expect(visual.attachmentSnapshot()[0]).toMatchObject({ boneName: leftBoneClassDefaults[boneProperty], status: "ready",
      weaponAttach: { slot, boneProperty, boneName: leftBoneClassDefaults[boneProperty], meshElement: 0 } });
    expect(visual.missingAssetDiagnostic).toBeNull();
  });

  it("draws one handness 0 item on render slots 10 and 12 and removes both when it is unequipped", async () => {
    const { scene, visual, loadedCatalogIds } = await characterVisual(local);
    const meshesBeforeEquip = scene.meshes.length;
    visual.setEntity({ ...local, equipment: { "body-part:7": 2505 } });
    await vi.waitFor(() => expect(drawnSlots(visual)).toEqual(["render-slot:10", "render-slot:12"]));
    expect(visual.attachmentSnapshot().map(anchor => [anchor.boneName, anchor.weaponAttach?.boneProperty]))
      .toEqual([["NativeBone", "RightHandBone"], ["NativeBone", "RightArmBone"]]);
    expect(loadedCatalogIds).toEqual([weaponRecordId(2505, "body-part:7"), weaponRecordId(2505, "body-part:7")]);
    visual.setEntity({ ...local, equipment: {} });
    expect(visual.attachmentSnapshot()).toEqual([]);
    expect(scene.meshes.length).toBe(meshesBeforeEquip);
  });

  it("routes a remote pawn in direct class-id mode with its own profile collision on slots 10 and 13", async () => {
    const { visual } = await characterVisual(remote, servedFFighterCollision);
    visual.setEntity({ ...remote, equipment: { "body-part:7": 1, "body-part:8": 20 } });
    await vi.waitFor(() => expect(drawnSlots(visual)).toEqual(["render-slot:10", "render-slot:13"]));
    const ffighterScale = weaponAttachScale(servedFFighterCollision).value;
    expect(visual.attachmentSnapshot().map(anchor => anchor.weaponAttach)).toMatchObject([
      { slot: 10, idMode: "direct-class-id", itemId: 1, scale: { value: ffighterScale, collisionRadius: 8, collisionHeight: 23.5 },
        namedGaps: expect.not.arrayContaining(["user-info-object-id-path-not-run-live"]) },
      { slot: 13, idMode: "direct-class-id", itemId: 20, boneProperty: "LeftArmBone", scale: { value: ffighterScale } }]);
    expect(visual.missingAssetDiagnostic).toBeNull();
  });

  it("keeps an NPC pawn out of the weapon route and loads no weapon model", async () => {
    const { visual, loadedCatalogIds } = await characterVisual(npc);
    visual.setEntity({ ...npc, equipment: { "body-part:7": 1 } });
    await vi.waitFor(() => expect(visual.missingAssetDiagnostic).toBe("item:1 gap: weapon-attach-remote-pawn-class-id-path-unwired"));
    expect(visual.attachmentSnapshot()).toEqual([]);
    expect(loadedCatalogIds).toEqual([]);
  });
});
