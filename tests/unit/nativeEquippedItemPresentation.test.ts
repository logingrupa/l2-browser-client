import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import { presentEquippedItem, type HandAnchorProfile, type LocalPlayerWeaponAttachInputs } from "../../src/assets/native/nativeEquippedItemPresentation";
import type { NativeEquippedItemSource } from "../../src/assets/native/nativeEquippedItemSource";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import { servedPlayerCharacterProfile } from "../../src/runtime/sandboxCharacterAppearances";
import { weaponAttachRouteNamedGaps, weaponAttachSlotRule } from "../../src/assets/native/nativeWeaponAttachSlot";
import { weaponAttachScaleFormula } from "../../src/assets/native/nativeWeaponAttachTransform";
import { servedBastardSwordMeshTransform, servedMFighterCollision, servedWeapongrpRowOfItem } from "../fixtures/weaponAttachFixture";

const weaponRecordId = "interlude:item:1:body-part:7:weapon";
const weaponLookup: NativeCatalogLookup = { status: "converted", key: "item:1", namedGaps: [],
  record: { itemId: 1, slot: "body-part:7", catalogIds: [weaponRecordId], playerProfileIds: [] } };
const armorLookup: NativeCatalogLookup = { status: "converted", key: "item:26", namedGaps: [], record: { itemId: 26, slot: "body-part:6",
  catalogIds: ["interlude:item:26:body-part:6:armor:0", "interlude:item:26:body-part:6:armor:2"], playerProfileIds: [] } };
const upperLookup: NativeCatalogLookup = { status: "converted", key: "item:22", namedGaps: [],
  record: { itemId: 22, slot: "upper", catalogIds: ["fighter-equipment:0"], playerProfileIds: ["human-male-fighter"] } };
const classDefaults = { class: "LineageWarrior.Fixture", classPackageSha256: "b".repeat(64), HeadBone: "NativeRoot", RightHandBone: "NativeBone" };
const handAnchorProfile: HandAnchorProfile = { sourceObject: "Fixture.Upper", sourceEvidence: { actorClassDefaults: classDefaults } };

const localPlayerWeaponAttach: LocalPlayerWeaponAttachInputs = { rowOfItem: servedWeapongrpRowOfItem, collision: servedMFighterCollision };
const bowLookup: NativeCatalogLookup = { status: "converted", key: "item:13", namedGaps: [],
  record: { itemId: 13, slot: "body-part:14", catalogIds: ["interlude:item:13:body-part:14:weapon"], playerProfileIds: [] } };

describe("presentEquippedItem", () => {
  it("routes a weapon of the local player to slot 10 at the RightHandBone of its class defaults with the attach scale of its collision", async () => {
    expect(await presentEquippedItem("body-part:7", weaponLookup, { "body-part:7": 1 }, { asset: await nativeVisualFixture({ skinned: true }), handAnchorProfile,
      localPlayerWeaponAttach })).toEqual({ kind: "weapon-attach", catalogId: weaponRecordId, sourceObject: "Fixture.Upper", boneName: "NativeBone",
      route: { status: "routed", slot: 10, equipmentSlot: "body-part:7", field: "right-hand", itemId: 1, handness: 1, boneProperty: "RightHandBone",
        meshElement: 0, rule: weaponAttachSlotRule, namedGaps: weaponAttachRouteNamedGaps },
      scale: { value: 1, formula: weaponAttachScaleFormula, collisionRadius: 9, collisionHeight: 23 } });
  });

  it.each([
    ["a weapon on a remote pawn, whose class-id path is not wired", weaponLookup, "body-part:7", undefined, "item:1 gap: weapon-attach-remote-pawn-class-id-path-unwired"],
    ["a local player weapon on an actor without a player profile", weaponLookup, "body-part:7", localPlayerWeaponAttach, "item:1 gap: actor-default-unresolved:RightHandBone"],
    ["a local player bow", bowLookup, "body-part:14", localPlayerWeaponAttach, "item:13 gap: weapon-attach-bow-slot-11-unported:13"],
    ["armor in its body-part slot", armorLookup, "body-part:6", localPlayerWeaponAttach, "item:26 gap: equipment-slot-meaning-undecoded:6"],
    ["an item equipped into another body-part slot", weaponLookup, "body-part:3", localPlayerWeaponAttach, "item:1 converted for body-part:7, not body-part:3"],
    ["an upper-slot item equipped into a body-part slot", upperLookup, "body-part:10", localPlayerWeaponAttach, "item:22 converted for upper, not body-part:10"],
    ["an item not in the catalog", { status: "not-in-catalog", key: "item:9", reason: "not in catalog" }, "body-part:7", localPlayerWeaponAttach, "item:9 not in catalog"],
    ["an item with a coverage gap", { status: "gap", key: "item:5", reason: "no-mesh-in-row", coverageStatus: "gap" }, "body-part:7", localPlayerWeaponAttach,
      "item:5 gap: no-mesh-in-row"],
  ] as const)("gives a gap with the reason text for %s", async (_label, lookup, slot, weaponAttach, reason) => {
    const equipment = { [slot]: "record" in lookup && "itemId" in lookup.record ? lookup.record.itemId : 1 };
    expect(await presentEquippedItem(slot, lookup, equipment, { asset: await nativeVisualFixture({ skinned: true }),
      ...weaponAttach ? { localPlayerWeaponAttach: weaponAttach } : {} })).toEqual({ kind: "gap", reason });
  });

  it("gives the class defaults reason for a served character whose class names no RightHandBone", async () => {
    const asset = await nativeVisualFixture({ skinned: true }), equipment = { "body-part:7": 1 };
    expect(await presentEquippedItem("body-part:7", weaponLookup, equipment, { asset, handAnchorProfile: { ...handAnchorProfile, sourceEvidence: {} }, localPlayerWeaponAttach }))
      .toEqual({ kind: "gap", reason: "item:1 gap: actor-default-unresolved:RightHandBone" });
    expect(await presentEquippedItem("body-part:7", weaponLookup, equipment, { asset, localPlayerWeaponAttach,
      handAnchorProfile: { ...handAnchorProfile, sourceEvidence: { actorClassDefaults: { ...classDefaults, RightHandBone: null } } } }))
      .toEqual({ kind: "gap", reason: "item:1 gap: actor-default-unresolved:RightHandBone" });
  });

  it("names the RightHandBone gap for the served character-0 profile fixture, which carries no actorClassDefaults", async () => {
    expect(servedCharacterZeroPlayerProfile.sourceEvidence).not.toHaveProperty("actorClassDefaults");
    const servedPlayer = servedPlayerCharacterProfile(servedCharacterZeroPlayerProfile, await nativeVisualFixture({ skinned: true }));
    expect(await presentEquippedItem("body-part:7", weaponLookup, { "body-part:7": 1 }, { asset: servedPlayer.asset as AssetPackage,
      handAnchorProfile: servedPlayer.handAnchorProfile!, localPlayerWeaponAttach }))
      .toEqual({ kind: "gap", reason: "item:1 gap: actor-default-unresolved:RightHandBone" });
  });
});

describe("body-part items on a native character visual", () => {
  const releases: (() => void)[] = [];
  afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });
  const remote: WorldEntity = { id: "served-character", kind: "remote-player", appearanceId: "fixture", displayName: "Fixture",
    health: 100, maximumHealth: 100, animation: "idle", position: { x: 0, y: 0, z: 0 }, orientationRadians: 0 };
  const local: WorldEntity = { ...remote, id: "local-player", kind: "local-player" };

  async function characterVisual(initial: WorldEntity) {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    releases.push(() => { scene.dispose(); engine.dispose(); });
    const weapon = await nativeVisualFixture({ skinned: true, parts: ["Sword"], material: "sword",
      provenanceMetadata: { nativeMeshTransform: servedBastardSwordMeshTransform } });
    const lookups = new Map([[1, weaponLookup], [26, armorLookup]]);
    const loadedCatalogIds: string[] = [];
    const source: NativeEquippedItemSource = {
      lookup: async itemId => lookups.get(itemId) ?? { status: "not-in-catalog", key: `item:${itemId}`, reason: "not in catalog" },
      loadModel: async catalogId => { loadedCatalogIds.push(catalogId); return weapon; },
    };
    const statuses: string[] = [];
    const visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture({ skinned: true }), clips: nativeVisualClips,
      handAnchorProfile, localPlayerWeaponAttach }]]), source, unlistedActorMaterialPrograms)(scene, initial, message => statuses.push(message));
    releases.push(() => visual.dispose());
    await visual.ready;
    return { scene, visual, statuses, loadedCatalogIds };
  }

  it("attaches a local player weapon on slot 10 under the class-default hand bone, shows armor as its gap and removes both on unequip", async () => {
    const { scene, visual, statuses, loadedCatalogIds } = await characterVisual(local);
    const meshesBeforeEquip = scene.meshes.length;
    visual.setEntity({ ...local, equipment: { "body-part:6": 26, "body-part:7": 1 } });
    await vi.waitFor(() => expect(visual.attachmentSnapshot().find(anchor => anchor.id === "body-part:7")?.attachedMeshNames).toEqual(["Sword"]));
    expect(visual.attachmentSnapshot()).toMatchObject([{ id: "body-part:7", sourceObject: "Fixture.Upper", boneName: "NativeBone", status: "ready",
      weaponAttach: { slot: 10, field: "right-hand", itemId: 1, boneProperty: "RightHandBone", boneName: "NativeBone", scale: { value: 1 },
        matrix: { originCorrection: { status: "applied", meshOrigin: [0, 0, 0] } } } }]);
    expect(visual.missingAssetDiagnostic).toBe("item:26 gap: equipment-slot-meaning-undecoded:6");
    expect(statuses).toContain("item:26 gap: equipment-slot-meaning-undecoded:6");
    expect(loadedCatalogIds).toEqual([weaponRecordId]);
    visual.setEntity({ ...local, equipment: {} });
    expect(visual.attachmentSnapshot()).toEqual([]);
    expect(visual.missingAssetDiagnostic).toBeNull();
    expect(scene.meshes.length).toBe(meshesBeforeEquip);
  });

  it("names the remote pawn weapon attach gap and loads no weapon model", async () => {
    const { visual, loadedCatalogIds } = await characterVisual(remote);
    visual.setEntity({ ...remote, equipment: { "body-part:7": 1 } });
    await vi.waitFor(() => expect(visual.missingAssetDiagnostic).toBe("item:1 gap: weapon-attach-remote-pawn-class-id-path-unwired"));
    expect(visual.attachmentSnapshot()).toEqual([]);
    expect(loadedCatalogIds).toEqual([]);
  });
});
