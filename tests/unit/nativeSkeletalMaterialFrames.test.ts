import { describe, expect, it, vi } from "vitest";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { readFileSync } from "node:fs";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { bindSkeletalSlotMaterials } from "../../src/assets/native/nativeSkeletalMaterials";
import {
  actorMaterialFrameChainRealTimeDetail, actorMaterialFrameChainRealTimeReason, actorMaterialJitterRandomSequenceReason, actorMaterialLevelClockUnprovidedReason,
  actorMaterialTimeDrivenNodes, driveActorSlotMaterialFrame,
} from "../../src/assets/native/actorMaterialFrameDrive";
import { sceneTexModifierStates } from "../../src/materials/ue2/babylon/sceneTexModifierStates";
import { createNativeMaterial } from "../../src/materials/ue2/babylon/material";
import { textureCoordinateRowUName, textureCoordinateRowVName } from "../../src/materials/ue2/babylon/fragmentChain";
import { provideSceneLevelClock, sceneLevelClockFor } from "../../src/scene/world/sceneLevelClock";
import { enumValue, field, nodeReference, programOf, reviewedNode, swatchTextureNode, syntheticSwatchProgram } from "../support/materialProgramFixture";
import { compiledObject, jitterNode, jitterObject, jitterProgramId, jitterSwatchProgram, loadedProgram, materialPrograms, pannedObject, pannedProgramId,
  pannedSwatchProgram, pannerNode, skinnedBox, swatchImage, useSkeletalSlotContainers, type SkeletalSlotContainer } from "../support/skeletalSlotMaterialFixture";


interface NpcPannerFrame {
  readonly rootFrame: number;
  readonly levelSecondsF32: number;
  readonly levelSecondsBits: string;
  readonly afterShaderBindRowMajor: readonly number[];
}

const rm48 = JSON.parse(readFileSync(new URL("../fixtures/environment/actor-material-clock-rm48-fixtures.json", import.meta.url), "utf8")) as {
  readonly source: { readonly commit: string; readonly manifestSha256: string; readonly files: Record<string, string> };
  readonly answer: { readonly sharing: string; readonly jitter: string; readonly hidden: string }; readonly primeCount: string;
  readonly npcPanner: { readonly skin: string; readonly node: string; readonly panRate: number; readonly panRateBits: string;
    readonly directionPitchYawRoll: readonly number[]; readonly frames: readonly NpcPannerFrame[] } };

function float32OfBits(bits: string): number {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, Number.parseInt(bits, 16));
  return view.getFloat32(0);
}

const { releases, slotContainer } = useSkeletalSlotContainers();

describe("skeletal slot material frames on the scene level clock", () => {
  const renderedWithPausedLevelClock = (f: SkeletalSlotContainer) => {
    const camera = new FreeCamera("rm48 camera", new Vector3(0, 0, -5), f.scene);
    camera.setTarget(Vector3.Zero());
    releases.push(provideSceneLevelClock(f.scene));
    const levelClock = sceneLevelClockFor(f.scene)!;
    levelClock.pause();
    return levelClock;
  };
  const coordinateRowWrites = (material: ShaderMaterial) => {
    const writes = vi.spyOn(material, "setVector3");
    const rowWrites = (name: string) => writes.mock.calls.filter(([written]) => written === name).map(([, value]) => value);
    return { rowU: () => rowWrites(textureCoordinateRowUName(0)), rowV: () => rowWrites(textureCoordinateRowVName(0)) };
  };

  it("reproduces the RM-48 Susceptor Prime TexPanner M[2][0] at both captured level times through a rendered actor slot", async () => {
    expect(rm48.source).toMatchObject({ commit: "132ac70dede2380279d62da69d2371fbe844872a",
      manifestSha256: "98c25219d5b254989210a2b20bd3f74ff37f3c72c3579189c161a819e124a391",
      files: { "rm48.json": "f981f16890b177ee9727a720b2636aebba66ffd8634c58b2cc5f6866a8c4d3d1",
        "npc-panner.json": "f0529d8608ee714f27ae95b3284a8eba72f0d5dea919e20427ed02b4407a30f6" } });
    expect(rm48.answer.sharing).toMatch(/no actor phase or actor random-seed argument/);
    const panner = rm48.npcPanner;
    expect(panner).toMatchObject({ skin: "LineageMonstersTex.susceptor_prime.susceptor_prime_t00", node: "LineageMonstersTex.susceptor_prime.12",
      panRate: 0.5, directionPitchYawRoll: [0, 0, 0] });
    expect(float32OfBits(panner.panRateBits)).toBe(panner.panRate);
    const f = slotContainer([{ name: "Body.Panned", skinned: true }], { [pannedProgramId]: pannedSwatchProgram(panner.panRate) });
    const levelClock = renderedWithPausedLevelClock(f);
    const binding = await f.bind({ kind: "slots", sourceObjects: [pannedObject], exportIndexes: [null] });
    expect(binding.slots[0]).toMatchObject({ status: "library-compiled", reasons: [], materialFrame: { driven: true, timeDrivenNodes: [pannerNode], frameChainNodes: [] } });
    const { rowU, rowV } = coordinateRowWrites(f.meshes[0]!.material as ShaderMaterial);
    for (const frame of panner.frames) {
      expect(float32OfBits(frame.levelSecondsBits)).toBe(frame.levelSecondsF32);
      levelClock.seek(frame.levelSecondsF32);
      f.scene.render();
      expect(rowU().at(-1)).toMatchObject({ x: 1, y: 0, z: frame.afterShaderBindRowMajor[8] });
      expect(rowV().at(-1)).toMatchObject({ x: 0, y: 1, z: frame.afterShaderBindRowMajor[9] });
    }
    expect(panner.frames.map(frame => frame.afterShaderBindRowMajor[8])).toEqual([0.38350406289100647, 0.38775351643562317]);
    binding.dispose();
  });

  it("evaluates nothing for a hidden actor, reuses its uniform vectors and render observer every frame, and releases the observer on dispose", async () => {
    const f = slotContainer([{ name: "Body.Panned", skinned: true }]);
    const levelClock = renderedWithPausedLevelClock(f);
    const mesh = f.meshes[0]!, observersBeforeBind = mesh.onBeforeRenderObservable.observers.length;
    const binding = await f.bind({ kind: "slots", sourceObjects: [pannedObject], exportIndexes: [null] });
    expect(mesh.onBeforeRenderObservable.observers.length).toBe(observersBeforeBind + 1);
    const { rowU } = coordinateRowWrites(mesh.material as ShaderMaterial);
    mesh.setEnabled(false);
    levelClock.seek(1);
    f.scene.render();
    expect(rowU()).toEqual([]);
    mesh.setEnabled(true);
    f.scene.render();
    expect(rowU().map(row => row.z)).toEqual([2]);
    levelClock.seek(2);
    f.scene.render();
    expect(rowU().map(row => row.z)).toEqual([4, 4]);
    expect(rowU()[1]).toBe(rowU()[0]);
    expect(mesh.onBeforeRenderObservable.observers.length).toBe(observersBeforeBind + 1);
    binding.dispose();
    levelClock.seek(3);
    f.scene.render();
    expect(rowU()).toHaveLength(2);
  });

  const twoJitterActors = async (jitterRate: number) => {
    const f = slotContainer([{ name: "Body.Jitter", skinned: true }, { name: "Other.Jitter", skinned: true }], { [jitterProgramId]: jitterSwatchProgram(jitterRate) });
    const levelClock = renderedWithPausedLevelClock(f);
    const firstActor = await f.bind({ kind: "slots", sourceObjects: [jitterObject, null], exportIndexes: [null, null] });
    const secondActor = await bindSkeletalSlotMaterials(f.scene, { materials: [f.meshes[1]!.material!], meshes: [f.meshes[1]!] },
      { lighting: { kind: "unlit" }, sectionKindOf: f.sectionKindOf, loadProgram: f.loadProgram, slotSourceObjects: { kind: "slots", sourceObjects: [null, jitterObject], exportIndexes: [null, null] }, materialPrograms },
      new AbortController().signal);
    releases.push(() => { firstActor.dispose(); secondActor.dispose(); });
    const rolls = vi.spyOn(sceneTexModifierStates(f.scene).randomSource, "nextUint32");
    const [first, second] = f.meshes.map(mesh => coordinateRowWrites(mesh.material as ShaderMaterial));
    const drawnJitter = () => [first!.rowU().at(-1)?.z, second!.rowU().at(-1)?.z];
    return { f, levelClock, firstActor, secondActor, rolls, drawnJitter };
  };

  it("holds one OT_Jitter state per modifier object for every actor: at Rate 0 neither actor ever rolls and both draw CurrentUJitter 0", async () => {
    const { f, firstActor, secondActor, rolls, drawnJitter } = await twoJitterActors(0);
    const drivenJitter = { driven: true, timeDrivenNodes: [jitterNode], frameChainNodes: [], reasons: [actorMaterialJitterRandomSequenceReason], detail: null };
    expect([firstActor.slots[0]!.materialFrame, secondActor.slots[0]!.materialFrame]).toEqual([drivenJitter, drivenJitter]);
    f.scene.render();
    f.scene.render();
    expect(drawnJitter()).toEqual([0, 0]);
    expect(rolls).not.toHaveBeenCalled();
  });

  it("replays the RM-48 coldHiddenReentry and sameTimeMultipleCalls rules through two rendered actors", async () => {
    const { f, levelClock, rolls, drawnJitter } = await twoJitterActors(1);
    levelClock.seek(10.25);
    f.scene.render();
    expect([...drawnJitter(), rolls.mock.calls.length]).toEqual([0, 0, 0]);
    f.meshes[1]!.setEnabled(false);
    levelClock.seek(500.25);
    f.scene.render();
    expect(rolls).toHaveBeenCalledTimes(1);
    const rolled = Math.fround(Math.fround((((rolls.mock.results[0]!.value as number) >>> 16) & 0x7fff) / 32767) * Math.fround(0.3));
    expect(drawnJitter()[0]).toBe(rolled);
    f.meshes[1]!.setEnabled(true);
    f.scene.render();
    expect([...drawnJitter(), rolls.mock.calls.length]).toEqual([rolled, rolled, 1]);
    expect(rolled).toBeGreaterThanOrEqual(0);
    expect(rolled).toBeLessThan(0.3);
  });

  it("evaluates and binds a slot material once per render however many meshes draw it", async () => {
    const f = slotContainer([{ name: "Body.Panned", skinned: true }]);
    const levelClock = renderedWithPausedLevelClock(f);
    const sharedUser = skinnedBox("Body.Panned second mesh", f.scene);
    sharedUser.material = f.meshes[0]!.material;
    const binding = await bindSkeletalSlotMaterials(f.scene, { materials: [f.meshes[0]!.material!], meshes: [f.meshes[0]!, sharedUser] },
      { lighting: { kind: "unlit" }, sectionKindOf: f.sectionKindOf, loadProgram: f.loadProgram, slotSourceObjects: { kind: "slots", sourceObjects: [pannedObject], exportIndexes: [null] }, materialPrograms },
      new AbortController().signal);
    expect(binding.slots[0]!.meshes).toBe(2);
    const { rowU } = coordinateRowWrites(f.meshes[0]!.material as ShaderMaterial);
    levelClock.seek(1);
    f.scene.render();
    expect(rowU()).toHaveLength(1);
    binding.dispose();
  });

  it("names actor-material-level-clock-unprovided and drives nothing on a scene without a level clock", async () => {
    const f = slotContainer([{ name: "Body.Panned", skinned: true }, { name: "Body.Compiled", skinned: true }]);
    const observersBeforeBind = f.meshes[0]!.onBeforeRenderObservable.observers.length;
    const binding = await f.bind({ kind: "slots", sourceObjects: [pannedObject, compiledObject], exportIndexes: [null, null] });
    expect(binding.slots.map(slot => [slot.slot, slot.reasons, slot.materialFrame?.driven ?? null])).toEqual([
      ["Body.Panned", [actorMaterialLevelClockUnprovidedReason], false], ["Body.Compiled", [], null]]);
    expect(f.meshes[0]!.onBeforeRenderObservable.observers.length).toBe(observersBeforeBind);
    binding.dispose();
  });

  it("lists oscillators and triggered oscillators as time-driven, names an animated frame chain by its real-time reason and a still program as nothing", () => {
    const program = parseMaterialProgram(JSON.parse(JSON.stringify(jitterSwatchProgram())));
    const plan = compileMaterialStagePlan(program);
    if (plan.status !== "compiled") throw new Error(`the jitter program did not compile: ${plan.reasons.join(", ")}`);
    expect(actorMaterialTimeDrivenNodes(program, plan)).toEqual({ timeDrivenNodes: [jitterNode], frameChainNodes: [], jitterNodes: [jitterNode] });
    const triggered = "Synthetic.Triggered", texture = "Synthetic.Texture";
    const triggeredProgram = parseMaterialProgram(JSON.parse(JSON.stringify(programOf(triggered, [
      reviewedNode(triggered, "Engine.TexOscillatorTriggered", [field("Material", nodeReference(texture)), field("UOscillationType", enumValue(0, "OT_Pan")),
        field("UOscillationAmplitude", 0), field("UOscillationRate", 0), field("UOscillationPhase", 0), field("VOscillationType", enumValue(0, "OT_Pan")),
        field("VOscillationAmplitude", 0), field("VOscillationRate", 0), field("VOscillationPhase", 0)]),
      swatchTextureNode(texture, swatchImage)]))));
    const triggeredPlan = compileMaterialStagePlan(triggeredProgram);
    if (triggeredPlan.status !== "compiled") throw new Error(`the triggered program did not compile: ${triggeredPlan.reasons.join(", ")}`);
    expect(actorMaterialTimeDrivenNodes(triggeredProgram, triggeredPlan)).toEqual({ timeDrivenNodes: [triggered], frameChainNodes: [], jitterNodes: [] });
    const chainTexture = plan.samplers[0]!.textureNode;
    const animated = { ...plan, samplers: plan.samplers.map(sampler => ({ ...sampler, frameNodes: [sampler.textureNode, `${sampler.textureNode}.Next`] })) };
    expect(actorMaterialTimeDrivenNodes(program, animated)).toEqual({ timeDrivenNodes: [jitterNode, chainTexture], frameChainNodes: [chainTexture],
      jitterNodes: [jitterNode] });
    const f = slotContainer([]);
    renderedWithPausedLevelClock(f);
    const loaded = loadedProgram(jitterProgramId, jitterSwatchProgram());
    const nativeMaterial = createNativeMaterial(f.scene, loaded, { lighting: "unlit" });
    const animatedFrame = driveActorSlotMaterialFrame(f.scene, { program, plan: animated, nativeMaterial });
    expect(animatedFrame?.inspection).toEqual({ driven: true, timeDrivenNodes: [jitterNode, chainTexture], frameChainNodes: [chainTexture],
      reasons: [actorMaterialFrameChainRealTimeReason, actorMaterialJitterRandomSequenceReason], detail: actorMaterialFrameChainRealTimeDetail });
    expect(actorMaterialFrameChainRealTimeDetail).toMatch(/RM-48 actor-material-clock-rm48 132ac70d \(manifest 98c25219, rm48.json f981f168\).*PrimeCount/);
    expect(rm48.primeCount).toMatch(/PrimeCount/);
    nativeMaterial.dispose();
    const still = parseMaterialProgram(JSON.parse(JSON.stringify(syntheticSwatchProgram(swatchImage))));
    const stillPlan = compileMaterialStagePlan(still);
    if (stillPlan.status !== "compiled") throw new Error("the swatch program did not compile");
    expect(actorMaterialTimeDrivenNodes(still, stillPlan)).toBeNull();
  });
});
