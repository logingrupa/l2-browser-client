import { afterEach, describe, expect, it, vi } from "vitest";
import { withNativeVisualHandFamilies, bareHandedLocalPlayerAnimationOwners } from "./support/nativeVisualPawnLocomotionFixture";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { resolveNativeCharacterBoneAnchor } from "../../src/assets/native/nativeCharacterBoneAnchor";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { nativeVisualClips, nativeVisualFixture, nativeVisualTweenZeroOneShotSecondsAfterOneUpdate } from "../fixtures/nativeVisualFixture";
import type { WorldEntity } from "../../src/world/worldTypes";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { armorCharacterFixture, armorChestPartFixture, armorEquippedItemSource, chestCell, chestItemLookup, fixtureChestCatalogId, maleFighterArmorProfile }
  from "../fixtures/nativeArmorVisualFixture";

const releases: (() => void)[] = [];
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });

describe("generated character bone anchor from class defaults", () => {
  const classDefaults = { class: "LineageWarrior.Fixture", classPackageSha256: "b".repeat(64), HeadBone: "NativeRoot", RightHandBone: "NativeBone",
    LeftHandBone: "NativeRoot", RightArmBone: null };
  const profile = (actorClassDefaults: unknown) => ({ sourceObject: "Fixture.Upper", sourceEvidence: actorClassDefaults === undefined ? {} : { actorClassDefaults } });

  it.each([["RightHandBone", "NativeBone"], ["LeftHandBone", "NativeRoot"]] as const)(
    "binds %s to the joint the class defaults name when the model skin holds it", async (boneProperty, boneName) => {
      const asset = await nativeVisualFixture({ skinned: true });
      expect(resolveNativeCharacterBoneAnchor(profile(classDefaults), asset, boneProperty)).toEqual({ binding: { boneProperty, sourceObject: "Fixture.Upper",
        boneName }, reason: null, sourceClass: "LineageWarrior.Fixture", modelSha256: asset.manifest.files[0]!.sha256 });
    });

  it.each([
    ["a profile without actorClassDefaults", undefined, "RightHandBone", "actor-default-unresolved:RightHandBone"],
    ["class defaults that are not a record", "LineageWarrior.Fixture", "RightHandBone", "class-template-mapping-undecoded"],
    ["class defaults without a class", { ...classDefaults, class: null }, "RightHandBone", "class-template-mapping-undecoded"],
    ["a null RightHandBone", { ...classDefaults, RightHandBone: null }, "RightHandBone", "actor-default-unresolved:RightHandBone"],
    ["a null RightArmBone", classDefaults, "RightArmBone", "actor-default-unresolved:RightArmBone"],
    ["an absent LeftArmBone, as in today's served pack", classDefaults, "LeftArmBone", "actor-default-unresolved:LeftArmBone"],
    ["an empty RightHandBone", { ...classDefaults, RightHandBone: "" }, "RightHandBone", "actor-default-unresolved:RightHandBone"],
    ["a joint absent from the skin", { ...classDefaults, LeftHandBone: "AbsentBone" }, "LeftHandBone", "actor-default-unresolved:LeftHandBone"],
    ["a joint name differing only in case", { ...classDefaults, RightHandBone: "nativebone" }, "RightHandBone", "actor-default-unresolved:RightHandBone"],
  ] as const)("gives a null binding for %s and never picks a joint by name pattern or index", async (_label, actorClassDefaults, boneProperty, reason) => {
    const asset = await nativeVisualFixture({ skinned: true });
    expect(resolveNativeCharacterBoneAnchor(profile(actorClassDefaults), asset, boneProperty)).toEqual({ binding: null, reason, sourceClass: null, modelSha256: null });
  });

  it("names the bone gap for an actor that has no generated profile", async () => {
    const asset = await nativeVisualFixture({ skinned: true });
    expect(resolveNativeCharacterBoneAnchor(undefined, asset, "LeftHandBone")).toEqual({ binding: null, reason: "actor-default-unresolved:LeftHandBone",
      sourceClass: null, modelSha256: null });
  });
});

describe("rig anchors cross the character presentation boundary", () => {
  const binding = { id: "right-hand", sourceObject: "Fixture.Upper", boneName: "NativeBone" };
  const initial: WorldEntity = { id: "anchor-player", kind: "local-player", appearanceId: "fixture", displayName: "Fixture",
    health: 100, maximumHealth: 100, animation: "idle", position: { x: 0, y: 0, z: 0 }, orientationRadians: 0 };
  async function create(bindings = [binding]) {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    scene.useRightHandedSystem = true;
    releases.push(() => { scene.dispose(); engine.dispose(); });
    const asset = withNativeVisualHandFamilies(await armorCharacterFixture({ nativeParentTranslation: [3, 4, 5] }));
    const armor = await armorChestPartFixture("leather", { nativeParentTranslation: [3, 4, 5] });
    const armorSource = armorEquippedItemSource(new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))]]), new Map([[fixtureChestCatalogId(22), armor]]));
    const visual = nativeCharacterFactory(new Map([["fixture", { asset, boneAnchors: bindings, armorProfile: maleFighterArmorProfile,
      actorScale: new Vector3(1.2, 1.2, 1.2), localPlayerAnimationOwners: bareHandedLocalPlayerAnimationOwners(asset) }]]), armorSource, unlistedActorMaterialPrograms)(scene, initial);
    releases.push(() => visual.dispose()); return { visual, scene };
  }

  it("exposes animated base-rig identity through chest armor changes without changing source keys, each applied at the next OnAttack NActionStop (RW15-1)", async () => {
    const { visual, scene } = await create(); await visual.ready; visual.animation.update(0);
    visual.root.position.set(13, 3, -8); visual.root.rotation.y = .6;
    const inspect = () => visual.attachmentSnapshot()[0]!;
    const first = inspect(), keys = scene.animationGroups.map(group => group.serialize());
    expect(visual.sourceClock()).toMatchObject({ clip: nativeVisualClips.idle, mode: "loop", elapsedSeconds: 0 });
    const borrowed = visual.attachmentAnchor("right-hand");
    expect(borrowed?.isValid()).toBe(true);
    expect(borrowed?.root.uniqueId).toBe(first.anchorUniqueId);
    expect(visual.attachmentAnchor("unknown")).toBeNull();
    expect(first).toMatchObject({ id: "right-hand", sourceObject: "Fixture.Upper", boneName: "NativeBone", status: "ready",
      gltfNodePointer: "/nodes/2", gltfSkinPointer: "/skins/0", jointIndex: 1 });
    expect(first.anchorWorldMatrix).toEqual(first.linkedJointWorldMatrix);
    visual.animation.setState("attack"); visual.animation.update(0); visual.animation.update(.5);
    const moved = inspect();
    expect(visual.sourceClock()).toMatchObject({ clip: nativeVisualClips.attack, mode: "once", elapsedSeconds: nativeVisualTweenZeroOneShotSecondsAfterOneUpdate(.5) });
    expect(moved.anchorWorldMatrix).toEqual(moved.linkedJointWorldMatrix);
    expect(moved.anchorWorldMatrix).not.toEqual(first.anchorWorldMatrix);
    visual.setEntity({ ...initial, animation: "attack", equipment: { "body-part:10": 22 } });
    expect(visual.armorRenderSlots()[2]).toMatchObject({ status: "default", itemId: null });
    visual.animation.setState("attack", true);
    await vi.waitFor(() => expect(scene.materials.some(material => material.name === "leather:Upper")).toBe(true));
    await vi.waitFor(() => expect(visual.root.getChildMeshes().some(mesh => mesh.material?.name === "leather:Upper" && mesh.isEnabled())).toBe(true));
    expect(inspect()).toMatchObject({ anchorId: first.anchorId, linkedNodeUniqueId: first.linkedNodeUniqueId, status: "ready" });
    expect(inspect().anchorWorldMatrix).toEqual(moved.anchorWorldMatrix);
    expect(scene.animationGroups.slice(0, keys.length).map(group => group.serialize())).toEqual(keys);
    visual.setEntity({ ...initial, animation: "attack", equipment: {} });
    expect(visual.armorRenderSlots()[2]).toMatchObject({ status: "bound", itemId: 22 });
    visual.animation.setState("attack", true);
    await vi.waitFor(() => expect(scene.materials.some(material => material.name === "leather:Upper")).toBe(false));
    expect(inspect().linkedNodeUniqueId).toBe(first.linkedNodeUniqueId);
    expect(visual.attachmentAnchor("right-hand")).toBe(borrowed);
    visual.dispose();
    expect(visual.sourceClock()).toBeNull();
    expect(borrowed?.isValid()).toBe(false);
    expect(visual.attachmentAnchor("right-hand")).toBeNull();
    expect(inspect()).toMatchObject({ status: "disposed", anchorWorldMatrix: null, linkedJointWorldMatrix: null });
    expect(scene.transformNodes).toHaveLength(0); expect(scene.meshes).toHaveLength(0);
  });

  it("records on the borrowed anchor the last frame its character drew, and keeps it while the character is not drawn (q1 3c1a05e3 'Actor on a bone': FDynamicActor::Render places)", async () => {
    const { visual, scene } = await create(); await visual.ready; visual.animation.update(0);
    new FreeCamera("bone anchor draw camera", new Vector3(0, 1, -10), scene).setTarget(Vector3.Zero());
    const anchor = visual.attachmentAnchor("right-hand")!;
    scene.render(); scene.render();
    const lastDrawnFrameId = scene.getFrameId();
    expect(anchor.ownerLastDrawnFrameId()).toBe(lastDrawnFrameId);
    visual.root.setEnabled(false);
    scene.render();
    expect(scene.getFrameId()).toBe(lastDrawnFrameId + 1);
    expect(anchor.ownerLastDrawnFrameId()).toBe(lastDrawnFrameId);
  });

  it("does not retag or enable picking on borrowed hand attachments when equipment changes", async () => {
    const { visual, scene } = await create(); await visual.ready;
    const effect = MeshBuilder.CreatePlane("Foreign hand component", {}, scene);
    effect.parent = visual.attachmentAnchor("right-hand")!.root;
    effect.isPickable = false; const metadata = { owner: "component-preview" }; effect.metadata = metadata;
    visual.setEntity({ ...initial, equipment: { "body-part:10": 22 } });
    await vi.waitFor(() => expect(scene.meshes.some(mesh => mesh.material?.name === "leather:Upper" &&
      mesh.isEnabled() && mesh.isPickable && mesh.metadata?.clientEntityId === initial.id)).toBe(true));
    expect(effect.isPickable).toBe(false); expect(effect.metadata).toBe(metadata);
    visual.setEntity({ ...initial, equipment: {} });
    await vi.waitFor(() => expect(scene.materials.some(material => material.name === "leather:Upper")).toBe(false));
    expect(effect.isPickable).toBe(false); expect(effect.metadata).toBe(metadata);
    effect.dispose();
  });

  it.each(["missing", "duplicate"])("rejects %s profile anchors and cleans up startup", async kind => {
    const { visual, scene } = await create(kind === "missing" ? [{ ...binding, boneName: "AbsentBone" }] : [binding, binding]);
    await expect(visual.ready).rejects.toThrow();
    expect(visual.hasNativeModel).toBe(false); expect(scene.meshes).toHaveLength(0); expect(scene.transformNodes).toHaveLength(0);
  });

  it("leaves unselected characters without an attachment", async () => {
    const { visual } = await create([]); await visual.ready;
    expect(visual.attachmentSnapshot()).toEqual([]);
  });
});
