import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { resolveNativeCharacterHandAnchor } from "../../src/assets/native/nativeCharacterHandAnchor";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import type { WorldEntity } from "../../src/world/worldTypes";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";

const releases: (() => void)[] = [];
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });

describe("generated character hand anchor from class defaults", () => {
  const classDefaults = { class: "LineageWarrior.Fixture", classPackageSha256: "b".repeat(64), HeadBone: "NativeRoot", RightHandBone: "NativeBone" };
  const profile = (actorClassDefaults: unknown) => ({ sourceObject: "Fixture.Upper", sourceEvidence: actorClassDefaults === undefined ? {} : { actorClassDefaults } });

  it("binds the right hand to the RightHandBone joint the class defaults name when the model skin holds it", async () => {
    const asset = await nativeVisualFixture({ skinned: true });
    expect(resolveNativeCharacterHandAnchor(profile(classDefaults), asset)).toEqual({ binding: { id: "right-hand", sourceObject: "Fixture.Upper",
      boneName: "NativeBone" }, reason: null, sourceClass: "LineageWarrior.Fixture", modelSha256: asset.manifest.files[0]!.sha256 });
  });

  it.each([
    ["a profile without actorClassDefaults", undefined, "actor-default-unresolved:RightHandBone"],
    ["class defaults that are not a record", "LineageWarrior.Fixture", "class-template-mapping-undecoded"],
    ["class defaults without a class", { ...classDefaults, class: null }, "class-template-mapping-undecoded"],
    ["a null RightHandBone", { ...classDefaults, RightHandBone: null }, "actor-default-unresolved:RightHandBone"],
    ["an empty RightHandBone", { ...classDefaults, RightHandBone: "" }, "actor-default-unresolved:RightHandBone"],
    ["a joint absent from the skin", { ...classDefaults, RightHandBone: "Weapon_R_Bone" }, "actor-default-unresolved:RightHandBone"],
    ["a joint name differing only in case", { ...classDefaults, RightHandBone: "nativebone" }, "actor-default-unresolved:RightHandBone"],
  ])("gives a null binding for %s and never picks a joint by name pattern or index", async (_label, actorClassDefaults, reason) => {
    const asset = await nativeVisualFixture({ skinned: true });
    expect(resolveNativeCharacterHandAnchor(profile(actorClassDefaults), asset)).toEqual({ binding: null, reason, sourceClass: null, modelSha256: null });
  });

  it("names the RightHandBone gap for an actor that has no generated profile", async () => {
    const asset = await nativeVisualFixture({ skinned: true });
    expect(resolveNativeCharacterHandAnchor(undefined, asset)).toEqual({ binding: null, reason: "actor-default-unresolved:RightHandBone",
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
    const asset = await nativeVisualFixture({ skinned: true, nativeParentTranslation: [3, 4, 5] });
    const replacement = await nativeVisualFixture({ skinned: true, parts: ["Upper"], material: "leather", nativeParentTranslation: [3, 4, 5] });
    const visual = nativeCharacterFactory(new Map([["fixture", { asset, clips: nativeVisualClips, boneAnchors: bindings,
      upperItems: new Map([[22, replacement]]), actorScale: new Vector3(1.2, 1.2, 1.2) }]]), itemlessEquippedItemSource, unlistedActorMaterialPrograms)(scene, initial);
    releases.push(() => visual.dispose()); return { visual, scene };
  }

  it("exposes animated base-rig identity through shirt changes without changing source keys", async () => {
    const { visual, scene } = await create(); await visual.ready;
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
    visual.animation.setState("attack"); visual.animation.update(.5);
    const moved = inspect();
    expect(visual.sourceClock()).toMatchObject({ clip: nativeVisualClips.attack, mode: "once", elapsedSeconds: .5 });
    expect(moved.anchorWorldMatrix).toEqual(moved.linkedJointWorldMatrix);
    expect(moved.anchorWorldMatrix).not.toEqual(first.anchorWorldMatrix);
    visual.setEntity({ ...initial, animation: "attack", equipment: { upper: 22 } });
    await vi.waitFor(() => expect(scene.materials.some(material => material.name === "leather:Upper")).toBe(true));
    await vi.waitFor(() => expect(visual.root.getChildMeshes().some(mesh => mesh.material?.name === "leather:Upper" && mesh.isEnabled())).toBe(true));
    expect(inspect()).toMatchObject({ anchorId: first.anchorId, linkedNodeUniqueId: first.linkedNodeUniqueId, status: "ready" });
    expect(inspect().anchorWorldMatrix).toEqual(moved.anchorWorldMatrix);
    expect(scene.animationGroups.slice(0, keys.length).map(group => group.serialize())).toEqual(keys);
    visual.setEntity({ ...initial, animation: "attack", equipment: {} });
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

  it("does not retag or enable picking on borrowed hand attachments when equipment changes", async () => {
    const { visual, scene } = await create(); await visual.ready;
    const effect = MeshBuilder.CreatePlane("Foreign hand component", {}, scene);
    effect.parent = visual.attachmentAnchor("right-hand")!.root;
    effect.isPickable = false; const metadata = { owner: "component-preview" }; effect.metadata = metadata;
    visual.setEntity({ ...initial, equipment: { upper: 22 } });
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
