import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { SceneSerializer } from "@babylonjs/core/Misc/sceneSerializer";
import "@babylonjs/core/Materials/standardMaterial";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { armorMeshOriginDiffersFromBodySkinReasonPrefix, armorPartRawBoneIndexRule, NativeActor } from "../../src/assets/native/NativeActor";
import { actorSkinnedLightingUnportedReason } from "../../src/assets/native/skinnedActorLightingDrive";
import type { SkeletalSlotMaterialBinding } from "../../src/assets/native/nativeSkeletalMaterials";
import { createSceneViewFog, provideSceneViewFog } from "../../src/scene/world/sceneViewFog";
import { startWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { frameInZone } from "../support/fogWorkedCaseFixture";
import { tileLightingModel } from "../support/tileLightingFixture";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { nativeClipStartSource } from "../../src/assets/package/nativeClipPlayback";
import { attack, nativeBoneX, nativeFixture, nativeFixtureAttackBoneXAtSeconds, nativeFixtureOneShotEndSeconds, nativeFixtureTweenZeroOneShotSecondsAfterOneUpdate,
  nativeFixtureTweenZeroOneShotStartSeconds, sceneResourceCounts, upper } from "../fixtures/nativeActorModelFixture";
import { gatedModelLoad, openModelLoadGates, resetModelLoadGate } from "../fixtures/nativeModelLoadGate";

vi.mock("@babylonjs/core/Loading/sceneLoader", async importOriginal =>
  (await import("../fixtures/nativeModelLoadGate")).gatedSceneLoader(await importOriginal()));

const boundSlotMaterials = vi.hoisted(() => [] as SkeletalSlotMaterialBinding[]);
vi.mock("../../src/assets/native/nativeSkeletalMaterials", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/assets/native/nativeSkeletalMaterials")>();
  return { ...original, bindSkeletalSlotMaterials: async (...parameters: Parameters<typeof original.bindSkeletalSlotMaterials>) => {
    const binding = await original.bindSkeletalSlotMaterials(...parameters);
    vi.spyOn(binding, "setFog");
    boundSlotMaterials.push(binding);
    return binding;
  } };
});

describe("native actor part assembly", () => {
  let engine: NullEngine, scene: Scene;
  let actors: NativeActor[], operations: Promise<unknown>[];
  let sceneBaseline: ReturnType<typeof resources>;
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine);
    GetEnvironmentBRDFTexture(scene); sceneBaseline = resources();
    actors = []; operations = []; resetModelLoadGate();
  });
  afterEach(async () => {
    openModelLoadGates();
    await Promise.allSettled(operations);
    for (const actor of actors) actor.dispose();
    scene.dispose(); engine.dispose(); vi.restoreAllMocks();
  });
  async function create(options: Parameters<typeof nativeFixture>[0] = {}) {
    const actor = await NativeActor.create(scene, await nativeFixture(options), unlistedActorMaterialPrograms, new AbortController().signal);
    actors.push(actor); return actor;
  }
  function resources() {
    return sceneResourceCounts(scene);
  }
  function boneX(material: string) {
    return nativeBoneX(scene, material);
  }

  function armorMeshOf(material: string) {
    const mesh = scene.meshes.find(candidate => candidate.material?.name === material && candidate.getTotalVertices() > 0);
    if (!mesh) throw new Error(`Missing fixture armor mesh ${material}`);
    return mesh;
  }
  function bodySkinZeroSkeleton() {
    return armorMeshOf("base:Upper").skeleton!;
  }

  it("binds an armor part to body skin 0 by raw index, keeps it on the character clock and hides the default part", async () => {
    const actor = await create(); actor.play(attack, "loop"); actor.update(2.25);
    const binding = await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "leather", omitAttack: true }));
    expect(binding).toEqual({ status: "bound" });
    expect(actor.snapshot().armorParts).toEqual([{ defaultSourceObject: upper, armorSourceObject: upper }]);
    expect(armorMeshOf("leather:Upper").skeleton).toBe(bodySkinZeroSkeleton());
    expect(actor.snapshot().parts.filter(part => part.enabled).map(part => part.material).sort()).toEqual(["base:Lower", "leather:Upper"]);
    expect(scene.skeletons).toHaveLength(2);
    expect(boneX("leather:Upper")).toBeCloseTo(1);
    actor.update(.5); expect(boneX("base:Lower")).toBeCloseTo(3); expect(boneX("leather:Upper")).toBeCloseTo(3);
    expect(actor.snapshot().parts.every(part => part.nativeSkin?.applied === true)).toBe(true);
  });

  it("binds every primitive of a part and keeps the native float joints and weights of the armor, not the standard WEIGHTS_0", async () => {
    const actor = await create({ primitives: 2 });
    await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "leather", primitives: 2 }));
    const armorMeshes = scene.meshes.filter(mesh => mesh.material?.name === "leather:Upper" && mesh.getTotalVertices() > 0);
    expect(armorMeshes).toHaveLength(2);
    for (const mesh of armorMeshes) {
      expect(mesh.skeleton).toBe(bodySkinZeroSkeleton());
      expect(Array.from(mesh.getVerticesData(VertexBuffer.MatricesIndicesKind)!)).toEqual([0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0]);
      expect(Array.from(mesh.getVerticesData(VertexBuffer.MatricesWeightsKind)!)).toEqual(Array.from(new Float32Array([.600001, .39997, 0, 0, .2, .3, .5, 0, .6, .39997, 0, 0])));
    }
    expect(scene.meshes.filter(mesh => mesh.material?.name === "base:Upper").every(mesh => !mesh.isEnabled())).toBe(true);
  });

  it("hides the default part for an empty cell and restores it, leaving the scene as it was", async () => {
    const actor = await create(), before = resources();
    actor.hideDefaultPart(upper);
    expect(actor.snapshot().parts.filter(part => part.enabled).map(part => part.material)).toEqual(["base:Lower"]);
    expect(actor.snapshot().armorParts).toEqual([{ defaultSourceObject: upper, armorSourceObject: null }]);
    actor.restoreDefaultPart(upper);
    expect(actor.snapshot().parts.every(part => part.enabled)).toBe(true);
    expect(actor.snapshot().armorParts).toEqual([]);
    await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "leather" }));
    actor.restoreDefaultPart(upper);
    expect(actor.snapshot().parts.map(part => part.material).sort()).toEqual(["base:Lower", "base:Upper"]);
    expect(actor.snapshot().parts.every(part => part.enabled)).toBe(true);
    expect(resources()).toEqual(before);
  });

  it("swaps one bound armor for another and leaks no mesh, skeleton, animation group or material", async () => {
    const actor = await create(); actor.play(attack, "loop");
    await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "leather" }));
    const bound = resources();
    await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "plate" }));
    expect(resources()).toEqual(bound);
    expect(scene.meshes.some(mesh => mesh.material?.name === "leather:Upper")).toBe(false);
    expect(armorMeshOf("plate:Upper").skeleton).toBe(bodySkinZeroSkeleton());
    actor.dispose(); actors.length = 0;
    expect(resources()).toEqual(sceneBaseline);
  });

  it("refuses an armor for an undeclared part and a malformed native skin without leaving resources", async () => {
    const actor = await create(), before = resources();
    await expect(actor.bindArmorPartByRawIndex("Fixture.Unknown", await nativeFixture({ parts: ["Upper"] }))).rejects.toThrow("declared native body part");
    expect(() => actor.hideDefaultPart("Fixture.Unknown")).toThrow("declared native body part");
    await expect(actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], invalidJoint: true }))).rejects.toThrow("invalid weight or joint");
    expect(resources()).toEqual(before); expect(actor.snapshot().parts.every(part => part.enabled)).toBe(true);
  });

  it("keeps the default and names an armor mesh placed by another mesh origin than body skin 0", async () => {
    const actor = await create(), before = resources();
    expect(await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "leather", meshOriginTranslation: [0, 0, 1] })))
      .toEqual({ status: "gap", reason: `${armorMeshOriginDiffersFromBodySkinReasonPrefix}${upper}` });
    expect(resources()).toEqual(before); expect(actor.snapshot().parts.every(part => part.enabled)).toBe(true);
    expect(armorPartRawBoneIndexRule).toContain("never by joint name and never through JOINTS_0 and WEIGHTS_0");
  });

  it("cancels a pending armor load on restore and disposes its late-loaded model", async () => {
    const actor = await create(), before = resources();
    const armor = await nativeFixture({ parts: ["Upper"], material: "late" });
    const gate = gatedModelLoad(), result = actor.bindArmorPartByRawIndex(upper, armor).catch(error => error as Error); operations.push(result);
    const container = await gate.ready;
    actor.restoreDefaultPart(upper); gate.release();
    expect(await result).toMatchObject({ name: "AbortError" });
    expect(container.meshes).toHaveLength(0);
    expect(resources()).toEqual(before);
    expect(actor.snapshot().armorParts).toEqual([]); expect(actor.snapshot().parts.every(part => part.enabled)).toBe(true);
  });

  it("makes the latest armor win even when the older load resolves last", async () => {
    const actor = await create(); actor.play(attack, "loop"); actor.update(.75);
    const oldAsset = await nativeFixture({ parts: ["Upper"], material: "old" });
    const newAsset = await nativeFixture({ parts: ["Upper"], material: "new" });
    const gate = gatedModelLoad(), oldResult = actor.bindArmorPartByRawIndex(upper, oldAsset).catch(error => error as Error); operations.push(oldResult);
    await gate.ready;
    await actor.bindArmorPartByRawIndex(upper, newAsset);
    gate.release(); expect(await oldResult).toMatchObject({ name: "AbortError" });
    expect(actor.snapshot().parts.filter(part => part.enabled).map(part => part.material).sort()).toEqual(["base:Lower", "new:Upper"]);
    expect(scene.meshes.some(mesh => mesh.material?.name === "old:Upper")).toBe(false);
    expect(boneX("new:Upper")).toBeCloseTo(3);
  });

  it("disposes late pending loads without resurrecting the actor or disposing an unrelated actor", async () => {
    const survivor = await create({ material: "survivor" }), survivorResources = resources();
    const actor = await create();
    expect(actor.root.id).not.toBe(survivor.root.id);
    expect([actor.root.name, survivor.root.name]).toEqual(["Native actor", "Native actor"]);
    const armor = await nativeFixture({ parts: ["Upper"], material: "late" });
    const gate = gatedModelLoad(), result = actor.bindArmorPartByRawIndex(upper, armor).catch(error => error as Error); operations.push(result);
    await gate.ready; actor.dispose(); actor.dispose(); gate.release();
    expect(await result).toMatchObject({ name: "AbortError" });
    expect(resources()).toEqual(survivorResources);
    survivor.play(attack, "loop"); survivor.update(.5);
    expect(boneX("survivor:Upper")).toBeCloseTo(2);
    survivor.dispose();
    expect(resources()).toEqual(sceneBaseline);
  });

  it("holds one-shot final keys across a stall and an armor bind, then retriggers the character clock explicitly", async () => {
    const actor = await create(); actor.play(attack, "once"); actor.update(10);
    expect(actor.snapshot()).toMatchObject({ timeSeconds: nativeFixtureOneShotEndSeconds, completed: true, playing: false });
    expect(boneX("base:Upper")).toBe(6); expect(boneX("base:Lower")).toBe(6);
    await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "leather" }));
    expect(boneX("leather:Upper")).toBe(6);
    actor.update(1);
    expect(actor.snapshot()).toMatchObject({ timeSeconds: nativeFixtureOneShotEndSeconds, completed: true, playing: false });
    expect(actor.play(attack, "once")).toBe(true);
    expect(actor.snapshot()).toMatchObject({ timeSeconds: nativeFixtureTweenZeroOneShotStartSeconds, completed: false, playing: true });
    const startBoneX = nativeFixtureAttackBoneXAtSeconds(nativeFixtureTweenZeroOneShotStartSeconds);
    expect(boneX("base:Lower")).toBeCloseTo(startBoneX, 12); expect(boneX("leather:Upper")).toBeCloseTo(startBoneX, 12);
    const boneXAfterUpdate = nativeFixtureAttackBoneXAtSeconds(nativeFixtureTweenZeroOneShotSecondsAfterOneUpdate(.75));
    actor.update(.75); expect(boneX("base:Lower")).toBeCloseTo(boneXAfterUpdate, 12); expect(boneX("leather:Upper")).toBeCloseTo(boneXAfterUpdate, 12);
  });

  it("holds the first frame through the tween, then advances the clip at the requested rate, and refuses a non-positive rate", async () => {
    const actor = await create(); actor.play(attack, "once", { rate: 2, tweenSeconds: .25 });
    actor.update(.25); expect(actor.clock()).toMatchObject({ elapsedSeconds: 0, playing: true }); expect(boneX("base:Lower")).toBe(0);
    actor.update(.25); expect(actor.clock().elapsedSeconds).toBeCloseTo(.5); expect(boneX("base:Lower")).toBeCloseTo(2);
    expect(() => actor.play(attack, "once", { rate: 0, tweenSeconds: 0 })).toThrow("rate must be finite and positive");
  });

  it(`keeps the position of a loop PlayAnim asks for again while it loops and only takes the new rate, and restarts a one-shot asked for again (${nativeClipStartSource})`, async () => {
    const actor = await create();
    expect(actor.play(attack, "loop")).toBe(true);
    actor.update(.25);
    const loopedSeconds = actor.clock().elapsedSeconds;
    expect(actor.play(attack, "loop", { rate: 2, tweenSeconds: .2 })).toBe(false);
    expect(actor.clock()).toMatchObject({ clip: attack, mode: "loop", elapsedSeconds: loopedSeconds, playing: true });
    expect(actor.playRate).toBe(2);
    actor.update(.25);
    expect(actor.clock().elapsedSeconds).toBeGreaterThan(loopedSeconds);
    expect(actor.play(attack, "once")).toBe(true);
    expect(actor.play(attack, "once")).toBe(true);
    expect(actor.clock().elapsedSeconds).toBe(nativeFixtureTweenZeroOneShotStartSeconds);
  });

  it("rejects an aborted create and malformed custom skin without leaving presentation resources", async () => {
    const aborted = new AbortController(); aborted.abort();
    await expect(NativeActor.create(scene, await nativeFixture(), unlistedActorMaterialPrograms, aborted.signal)).rejects.toHaveProperty("name", "AbortError");
    expect(resources()).toEqual(sceneBaseline);
    await expect(NativeActor.create(scene, await nativeFixture({ invalidJoint: true }), unlistedActorMaterialPrograms, new AbortController().signal)).rejects.toThrow("invalid weight or joint");
    expect(resources()).toEqual(sceneBaseline);
  });

  it("anchors by declared part and exact joint despite duplicate names across independent rigs", async () => {
    const actor = await create({ primitives: 2 });
    const anchor = actor.createBoneAnchor(upper, "NativeBone"), lowerAnchor = actor.createBoneAnchor("Fixture.Lower", "NativeBone");
    const upperMesh = scene.meshes.find(mesh => mesh.material?.name === "base:Upper")!;
    const lowerMesh = scene.meshes.find(mesh => mesh.material?.name === "base:Lower")!;
    expect(anchor.root.parent).toBe(upperMesh.skeleton!.bones[1]!.getTransformNode());
    expect(lowerAnchor.root.parent).toBe(lowerMesh.skeleton!.bones[1]!.getTransformNode());
    expect(anchor.root.doNotSerialize).toBe(true); expect(lowerAnchor.root.doNotSerialize).toBe(true);
    expect(upperMesh.skeleton!.bones[1]!.getTransformNode()!.doNotSerialize).toBe(false);
    const serialized = SceneSerializer.Serialize(scene) as { transformNodes: { id: string; uniqueId: number }[] };
    expect(serialized.transformNodes.some(node => node.id === anchor.root.id || node.id === lowerAnchor.root.id)).toBe(false);
    const linked = upperMesh.skeleton!.bones[1]!.getTransformNode()!;
    expect(serialized.transformNodes).toContainEqual(expect.objectContaining({ id: linked.id, uniqueId: linked.uniqueId }));
    expect(anchor.root.parent).not.toBe(lowerAnchor.root.parent);
    expect(anchor.root.id).not.toBe(lowerAnchor.root.id);
    expect(anchor.inspection()).toMatchObject({ sourceObject: upper, boneName: "NativeBone", status: "ready", ownershipIntact: true,
      gltfMeshPointer: "/meshes/0", gltfMeshNodePointer: "/nodes/0", gltfSkinPointer: "/skins/0", gltfNodePointer: "/nodes/2", jointIndex: 1,
      anchorLocalMatrix: Array.from(Matrix.Identity().asArray()) });
    expect(lowerAnchor.inspection()).toMatchObject({ gltfSkinPointer: "/skins/1", gltfNodePointer: "/nodes/5", jointIndex: 1 });
  });

  it("inherits animated source and transformed actor parents exactly once with synchronous clock diagnostics", async () => {
    const actor = await create();
    const parent = new TransformNode("placement", scene); parent.position.set(11, -3, 7);
    parent.rotationQuaternion = Quaternion.FromEulerAngles(.2, .4, -.1); parent.scaling.set(2, 3, 4);
    actor.root.parent = parent; actor.root.position.set(1, 2, -1); actor.root.rotationQuaternion = Quaternion.FromEulerAngles(.1, -.2, .3);
    actor.root.scaling.setAll(.75);
    const anchor = actor.createBoneAnchor(upper, "NativeBone");
    actor.play(attack, "loop"); actor.seek(.75); actor.pause();
    const result = anchor.inspection(), joint = anchor.root.parent as TransformNode;
    expect(result.clock).toMatchObject({ clip: attack, timeSeconds: .75, elapsedSeconds: .75, playing: false });
    expect(result.anchorWorldMatrix).toEqual(result.linkedJointWorldMatrix);
    expect(result.anchorWorldMatrix).toEqual(Array.from(joint.getWorldMatrix().asArray()));
    expect(result.anchorLocalMatrix).toEqual(Array.from(Matrix.Identity().asArray()));
    const modelRoot = scene.transformNodes.find(node => node.uniqueId === result.baseModelRootUniqueId)!;
    const expected = Vector3.TransformCoordinates(new Vector3(3, 0, 0), joint.parent!.getWorldMatrix());
    expect(anchor.root.getAbsolutePosition().subtract(expected).length()).toBeLessThan(1e-5);
    expect(result.baseModelRootWorldMatrix).toEqual(Array.from(modelRoot.computeWorldMatrix(true).asArray()));
    actor.seek(1.25);
    expect(anchor.inspection().anchorWorldMatrix).not.toEqual(result.anchorWorldMatrix);
    expect(joint.position.x).toBeCloseTo(5);
    actor.dispose(); parent.dispose();
  });

  it("retains the animated original anchor across an armor bind and restore", async () => {
    const actor = await create(); actor.play(attack, "loop"); actor.seek(.5);
    const anchor = actor.createBoneAnchor(upper, "NativeBone"), linked = anchor.root.parent;
    const before = anchor.inspection();
    await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "leather" }));
    expect(anchor.root.parent).toBe(linked);
    expect(anchor.inspection().anchorWorldMatrix).toEqual(before.anchorWorldMatrix);
    expect(armorMeshOf("leather:Upper").skeleton!.bones[1]!.getTransformNode()).toBe(linked);
    actor.update(.5);
    expect(anchor.inspection()).toMatchObject({ status: "ready", clock: { timeSeconds: 1 } });
    expect((linked as TransformNode).position.x).toBeCloseTo(4);
    actor.restoreDefaultPart(upper);
    expect(anchor.root.parent).toBe(linked); expect(anchor.inspection().status).toBe("ready");
  });

  it("fails closed for unknown part, case-mismatched/missing bone and ambiguous loaded names", async () => {
    const actor = await create(), before = resources();
    expect(() => actor.createBoneAnchor("Fixture.Unknown", "NativeBone")).toThrow("declared native body part");
    expect(() => actor.createBoneAnchor(upper, "nativebone")).toThrow("missing or ambiguous");
    expect(() => actor.createBoneAnchor(upper, "")).toThrow("exact bone name");
    const skin = scene.meshes.find(mesh => mesh.material?.name === "base:Upper")!.skeleton!;
    const originalName = skin.bones[0]!.name; skin.bones[0]!.name = "NativeBone";
    expect(() => actor.createBoneAnchor(upper, "NativeBone")).toThrow("missing or ambiguous");
    skin.bones[0]!.name = originalName;
    expect(resources()).toEqual(before);
  });

  it("refuses mixed primitive skeletons, missing skeletons and foreign or incorrectly identified linked nodes", async () => {
    const actor = await create({ primitives: 2 }), before = resources();
    const meshes = scene.meshes.filter(mesh => mesh.material?.name === "base:Upper"), own = meshes[0]!.skeleton!;
    const other = scene.meshes.find(mesh => mesh.material?.name === "base:Lower")!.skeleton!;
    meshes[1]!.skeleton = other;
    expect(() => actor.createBoneAnchor(upper, "NativeBone")).toThrow("unique owned skeleton");
    meshes[1]!.skeleton = null;
    expect(() => actor.createBoneAnchor(upper, "NativeBone")).toThrow("unique owned skeleton");
    meshes[1]!.skeleton = own;
    const bone = own.bones[1]!, linked = bone.getTransformNode()!;
    bone.linkTransformNode(other.bones[1]!.getTransformNode());
    expect(() => actor.createBoneAnchor(upper, "NativeBone")).toThrow("owned source hierarchy");
    bone.linkTransformNode(linked);
    const metadata = linked._internalMetadata; linked._internalMetadata = { gltf: { pointers: ["/nodes/999"] } };
    expect(() => actor.createBoneAnchor(upper, "NativeBone")).toThrow("owned source hierarchy");
    linked._internalMetadata = metadata;
    expect(resources()).toEqual(before);
  });

  it("rejects a linked node moved outside the base container hierarchy without modifying it", async () => {
    const actor = await create(), mesh = scene.meshes.find(mesh => mesh.material?.name === "base:Upper")!;
    const linked = mesh.skeleton!.bones[1]!.getTransformNode()!, originalParent = linked.parent;
    const foreign = new TransformNode("foreign", scene); linked.parent = foreign;
    expect(() => actor.createBoneAnchor(upper, "NativeBone")).toThrow("owned source hierarchy");
    expect(linked.parent).toBe(foreign);
    linked.parent = originalParent; foreign.dispose();
  });

  it("disposes only owned anchors, keeps the rig usable and cleans remaining handles with the actor", async () => {
    const actor = await create(), before = resources();
    const anchor = actor.createBoneAnchor(upper, "NativeBone"), linked = anchor.root.parent as TransformNode;
    anchor.dispose(); anchor.dispose();
    expect(anchor.root.isDisposed()).toBe(true); expect(linked.isDisposed()).toBe(false);
    expect(anchor.inspection()).toMatchObject({ status: "disposed", ownershipIntact: false, anchorWorldMatrix: null });
    expect(resources()).toEqual(before);
    actor.play(attack, "once"); actor.update(.5); expect(linked.position.x).toBeCloseTo(nativeFixtureAttackBoneXAtSeconds(nativeFixtureTweenZeroOneShotSecondsAfterOneUpdate(.5)));
    const remaining = actor.createBoneAnchor(upper, "NativeBone"); actor.dispose();
    expect(remaining.root.isDisposed()).toBe(true); expect(remaining.inspection().status).toBe("disposed");
    expect(() => actor.createBoneAnchor(upper, "NativeBone")).toThrow("disposed native actor");
    expect(resources()).toEqual(sceneBaseline);
  });

  it("relinquishes an externally reparented anchor without mutating its new hierarchy or foreign children", async () => {
    const actor = await create(), anchor = actor.createBoneAnchor(upper, "NativeBone");
    const foreign = new TransformNode("foreign", scene), child = new TransformNode("foreign child", scene);
    anchor.root.parent = foreign; child.parent = anchor.root; child.position.set(1, 2, 3);
    const matrix = Array.from(child.computeWorldMatrix(true).asArray());
    expect(anchor.inspection()).toMatchObject({ status: "ownership-lost", ownershipIntact: false, anchorWorldMatrix: null });
    anchor.dispose(); actor.dispose();
    expect(anchor.root.isDisposed()).toBe(false); expect(child.isDisposed()).toBe(false);
    expect(anchor.root.parent).toBe(foreign); expect(child.parent).toBe(anchor.root);
    expect(Array.from(child.computeWorldMatrix(true).asArray())).toEqual(matrix);
    foreign.dispose(); expect(resources()).toEqual(sceneBaseline);
  });
});

describe("native actor view fog and lighting gaps", () => {
  it("names actor-skinned-lighting-unported with actor-lighting-profile-fields-unstaged on a spawned actor and takes the scene view fog once at spawn and once per change", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const viewFog = createSceneViewFog(scene, startWorldTimeOfDay(scene, dayNightTimeTables(), () => 0), { position: () => null });
    const releaseViewFog = provideSceneViewFog(scene, viewFog);
    let cameraZone = 1;
    viewFog.registerTile({ tileId: "20_21", role: "view-tile", records: { ...tileLightingModel().records, fogInfos: [] },
      visibility: { frame: () => frameInZone(cameraZone), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } });
    const setFog = vi.spyOn(NativeActor.prototype, "setFog");
    const actor = await NativeActor.create(scene, await nativeFixture(), unlistedActorMaterialPrograms, new AbortController().signal);
    expect(actor.snapshot()).toMatchObject({ lighting: { status: "unported", reason: actorSkinnedLightingUnportedReason, gaps: ["actor-lighting-profile-fields-unstaged"],
      unstagedFields: ["maxLights", "ambientGlow", "unlit", "useDynamicLights", "unlitCheck", "culledSunlight", "specialLit", "useLightingFromBase", "skeletalBounds"] },
      materialFrameUndrivenSlotCount: 0 });
    expect(setFog).toHaveBeenCalledTimes(1);
    viewFog.advance(1);
    viewFog.advance(1);
    expect(setFog).toHaveBeenCalledTimes(2);
    expect(setFog.mock.calls[1]![0]).toMatchObject({ enabled: true, source: "camera-zone" });
    cameraZone = 2;
    viewFog.advance(1);
    expect(setFog).toHaveBeenCalledTimes(3);
    actor.dispose();
    cameraZone = 1;
    viewFog.advance(1);
    expect(setFog).toHaveBeenCalledTimes(3);
    releaseViewFog(); setFog.mockRestore();
    scene.dispose(); engine.dispose();
  });

  it("gives a bound armor part the current view fog at once, before any further fog change", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const viewFog = createSceneViewFog(scene, startWorldTimeOfDay(scene, dayNightTimeTables(), () => 0), { position: () => null });
    const releaseViewFog = provideSceneViewFog(scene, viewFog);
    viewFog.registerTile({ tileId: "20_21", role: "view-tile", records: { ...tileLightingModel().records, fogInfos: [] },
      visibility: { frame: () => frameInZone(1), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } });
    const actor = await NativeActor.create(scene, await nativeFixture(), unlistedActorMaterialPrograms, new AbortController().signal);
    viewFog.advance(1);
    const currentFog = viewFog.environment().fog;
    expect(currentFog).toMatchObject({ enabled: true, source: "camera-zone" });
    const boundBefore = boundSlotMaterials.length;
    await actor.bindArmorPartByRawIndex(upper, await nativeFixture({ parts: ["Upper"], material: "leather" }));
    const replacementSlots = boundSlotMaterials.slice(boundBefore);
    expect(replacementSlots).toHaveLength(1);
    expect(replacementSlots[0]!.setFog).toHaveBeenCalledExactlyOnceWith(currentFog);
    actor.dispose(); releaseViewFog();
    scene.dispose(); engine.dispose();
  });
});

describe("native actor section lighting routes (DB-26 rigid sections, RM-49 smooth sections)", () => {
  it("routes each part by the staged native-weights-source section kind and names a model without one", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const routed = await NativeActor.create(scene, await nativeFixture({ sectionKinds: { Upper: "softSections", Lower: "rigidSections" } }), unlistedActorMaterialPrograms,
      new AbortController().signal);
    expect(routed.snapshot().slotMaterials.map(slot => [slot.slot, slot.sectionLighting])).toEqual([
      ["base:Upper", { route: "skinning-vertex-shader" }], ["base:Lower", { route: "fixed-function" }]]);
    const unstaged = await NativeActor.create(scene, await nativeFixture(), unlistedActorMaterialPrograms, new AbortController().signal);
    expect(unstaged.snapshot().slotMaterials.map(slot => slot.sectionLighting)).toEqual(Array(2).fill({ route: "unresolved", reason: "actor-section-kind-unstaged" }));
    routed.dispose(); unstaged.dispose();
    scene.dispose(); engine.dispose();
  });

  it("lights an attached item model from its owner's drive, since it draws under the owner actor, and refuses an owner already disposed", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const owner = await NativeActor.create(scene, await nativeFixture(), unlistedActorMaterialPrograms, new AbortController().signal);
    const attached = await owner.createAttachedActor(await nativeFixture({ parts: ["Sword"], material: "sword", sectionKinds: { Sword: "rigidSections" } }),
      new AbortController().signal);
    expect(attached.snapshot().lighting).toBe(owner.snapshot().lighting);
    expect(attached.snapshot().slotMaterials.map(slot => slot.sectionLighting)).toEqual([{ route: "fixed-function" }]);
    attached.dispose(); owner.dispose();
    await expect(owner.createAttachedActor(await nativeFixture(), new AbortController().signal)).rejects.toThrow("disposed native actor");
    scene.dispose(); engine.dispose();
  });
});
