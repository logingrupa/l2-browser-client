import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import "@babylonjs/core/Materials/standardMaterial";
import { NativeActor } from "../../src/assets/native/NativeActor";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { attack, nativeBoneX, nativeFixture, sceneResourceCounts, upper } from "../fixtures/nativeActorModelFixture";
import { gatedModelLoad, modelLoadGate, openModelLoadGates, resetModelLoadGate } from "../fixtures/nativeModelLoadGate";

vi.mock("@babylonjs/core/Loading/sceneLoader", async importOriginal =>
  (await import("../fixtures/nativeModelLoadGate")).gatedSceneLoader(await importOriginal()));

function templateContentCounts(container: AssetContainer) {
  return { meshes: container.meshes.length, skeletons: container.skeletons.length, animations: container.animationGroups.length,
    materials: container.materials.length, geometries: container.geometries.length };
}

const disposedTemplate = { meshes: 0, skeletons: 0, animations: 0, materials: 0, geometries: 0 };

describe("native model template sharing", () => {
  let engine: NullEngine, scene: Scene;
  let actors: NativeActor[], operations: Promise<unknown>[];
  let sceneBaseline: ReturnType<typeof sceneResourceCounts>;
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine);
    GetEnvironmentBRDFTexture(scene); sceneBaseline = sceneResourceCounts(scene);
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

  it("loads one template for actors of one model, gives each its own rig, pose, skeleton and hand anchor, and frees it with the last actor", async () => {
    const asset = await nativeFixture();
    const [first, second] = await Promise.all([0, 1].map(() => NativeActor.create(scene, asset, unlistedActorMaterialPrograms, new AbortController().signal)));
    actors.push(first!, second!);
    expect(modelLoadGate.loads).toBe(1);
    const template = modelLoadGate.containers[0]!;
    const skeletonsOf = (actor: NativeActor) => new Set(actor.ownedMeshes().map(mesh => mesh.skeleton).filter(skeleton => skeleton !== null));
    expect([...skeletonsOf(first!)].some(skeleton => skeletonsOf(second!).has(skeleton))).toBe(false);
    first!.play(attack, "loop"); first!.seek(.5); second!.play(attack, "loop"); second!.seek(1.25);
    const firstAnchor = first!.createBoneAnchor(upper, "NativeBone"), secondAnchor = second!.createBoneAnchor(upper, "NativeBone");
    expect(firstAnchor.root.parent).not.toBe(secondAnchor.root.parent);
    expect([(firstAnchor.root.parent as TransformNode).position.x, (secondAnchor.root.parent as TransformNode).position.x].map(x => Number(x.toFixed(5)))).toEqual([2, 5]);
    expect([firstAnchor.inspection().gltfNodePointer, secondAnchor.inspection().gltfNodePointer]).toEqual(["/nodes/2", "/nodes/2"]);
    expect(second!.snapshot().parts.map(part => part.material).sort()).toEqual(["base:Lower", "base:Upper"]);
    first!.dispose();
    expect(templateContentCounts(template)).not.toEqual(disposedTemplate);
    second!.update(.25); expect((secondAnchor.root.parent as TransformNode).position.x).toBeCloseTo(6);
    second!.dispose();
    expect(templateContentCounts(template)).toEqual(disposedTemplate);
    expect(sceneResourceCounts(scene)).toEqual(sceneBaseline);
    actors.push(await NativeActor.create(scene, asset, unlistedActorMaterialPrograms, new AbortController().signal));
    expect(modelLoadGate.loads).toBe(2);
  });

  it("lets one spawn abort while the shared template load continues for the other", async () => {
    const asset = await nativeFixture(), gate = gatedModelLoad(), aborted = new AbortController();
    const abortedSpawn = NativeActor.create(scene, asset, unlistedActorMaterialPrograms, aborted.signal).catch(error => error as Error);
    const keptSpawn = NativeActor.create(scene, asset, unlistedActorMaterialPrograms, new AbortController().signal);
    operations.push(abortedSpawn, keptSpawn);
    const template = await gate.ready; aborted.abort(); gate.release();
    expect(await abortedSpawn).toMatchObject({ name: "AbortError" });
    const kept = await keptSpawn; actors.push(kept);
    expect(modelLoadGate.loads).toBe(1);
    expect(templateContentCounts(template)).not.toEqual(disposedTemplate);
    kept.play(attack, "loop"); kept.seek(.75);
    expect(kept.createBoneAnchor(upper, "NativeBone").inspection().status).toBe("ready");
    kept.dispose();
    expect(templateContentCounts(template)).toEqual(disposedTemplate);
    expect(sceneResourceCounts(scene)).toEqual(sceneBaseline);
  });

  it("disposes the template when its only spawn aborts while the load is pending", async () => {
    const asset = await nativeFixture(), aborted = new AbortController(), gate = gatedModelLoad();
    const result = NativeActor.create(scene, asset, unlistedActorMaterialPrograms, aborted.signal).catch(error => error as Error); operations.push(result);
    const template = await gate.ready; aborted.abort();
    expect(templateContentCounts(template)).not.toEqual(disposedTemplate);
    gate.release();
    expect(await result).toMatchObject({ name: "AbortError" });
    expect(templateContentCounts(template)).toEqual(disposedTemplate);
    expect(sceneResourceCounts(scene)).toEqual(sceneBaseline);
  });

  it("disposes leased templates with their scene", async () => {
    const actor = await NativeActor.create(scene, await nativeFixture(), unlistedActorMaterialPrograms, new AbortController().signal);
    const template = modelLoadGate.containers[0]!;
    expect(templateContentCounts(template)).not.toEqual(disposedTemplate);
    scene.dispose();
    expect(templateContentCounts(template)).toEqual(disposedTemplate);
    actor.dispose();
  });

  it("forgets a failed template load so the next spawn of that model loads again", async () => {
    const asset = await nativeFixture();
    modelLoadGate.next = async () => { throw new Error("transient loader failure"); };
    await expect(NativeActor.create(scene, asset, unlistedActorMaterialPrograms, new AbortController().signal)).rejects.toThrow("transient loader failure");
    expect(sceneResourceCounts(scene)).toEqual(sceneBaseline);
    const actor = await create(); actor.dispose();
    actors.push(await NativeActor.create(scene, asset, unlistedActorMaterialPrograms, new AbortController().signal));
    expect(modelLoadGate.loads).toBe(3);
  });

  it("shares one armor template between actors and keeps it for the actor that still wears it", async () => {
    const [first, second] = [await create(), await create()];
    const leather = await nativeFixture({ parts: ["Upper"], material: "leather" });
    const loadsBefore = modelLoadGate.loads;
    await Promise.all([first.bindArmorPartByRawIndex(upper, leather), second.bindArmorPartByRawIndex(upper, leather)]);
    expect(modelLoadGate.loads - loadsBefore).toBe(1);
    const leatherTemplate = modelLoadGate.containers[loadsBefore]!;
    first.restoreDefaultPart(upper);
    expect(templateContentCounts(leatherTemplate)).not.toEqual(disposedTemplate);
    expect(first.snapshot().parts.filter(part => part.enabled).map(part => part.material).sort()).toEqual(["base:Lower", "base:Upper"]);
    expect(second.snapshot().parts.filter(part => part.enabled).map(part => part.material).sort()).toEqual(["base:Lower", "leather:Upper"]);
    second.play(attack, "loop"); second.update(.5); expect(nativeBoneX(scene, "leather:Upper")).toBeCloseTo(2);
    first.dispose(); second.dispose();
    expect(templateContentCounts(leatherTemplate)).toEqual(disposedTemplate);
    expect(sceneResourceCounts(scene)).toEqual(sceneBaseline);
  });
});
