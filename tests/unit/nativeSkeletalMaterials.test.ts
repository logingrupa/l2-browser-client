import { afterEach, describe, expect, it, vi } from "vitest";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { BLEND_CONSTANTS } from "../../src/materials/ue2/model/constants/blendConstants";
import { bindSkeletalSlotMaterials, type SkeletalSlotLighting } from "../../src/assets/native/nativeSkeletalMaterials";
import { createSkinningVertexShaderRegisters } from "../../src/environment/model/skinningVertexShaderRegisters";
import { skinnedLightUniformNames } from "../../src/materials/ue2/babylon/skinnedVertexLighting";
import type { ActorMaterialPrograms, ActorModelSlotSourceObjects, ActorSlotProgramJoin } from "../../src/assets/native/actorMaterialPrograms";
import { alphaTestedHairFinalBlendProgram, alphaTestedHairFinalBlendRoot, enumValue, field, nodeReference, programOf, rawStruct, reviewedNode, swatchTextureNode,
  swatchTexturePng, syntheticSwatchProgram, syntheticUnportedProgram, textureImageFor, type FixtureProgram } from "../support/materialProgramFixture";
import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  actorMaterialFrameChainRealTimeDetail, actorMaterialFrameChainRealTimeReason, actorMaterialJitterRandomSequenceReason, actorMaterialLevelClockUnprovidedReason,
  actorMaterialTimeDrivenNodes, driveActorSlotMaterialFrame,
} from "../../src/assets/native/actorMaterialFrameDrive";
import { sceneTexModifierStates } from "../../src/materials/ue2/babylon/sceneTexModifierStates";
import { createNativeMaterial } from "../../src/materials/ue2/babylon/material";
import { fogUniformNames, textureCoordinateRowUName, textureCoordinateRowVName } from "../../src/materials/ue2/babylon/fragmentChain";
import { provideSceneLevelClock, sceneLevelClockFor } from "../../src/scene/world/sceneLevelClock";
import { createSceneViewFog } from "../../src/scene/world/sceneViewFog";
import { startWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { frameInZone } from "../support/fogWorkedCaseFixture";
import { tileLightingModel } from "../support/tileLightingFixture";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";
import { loadedNativeMaterialOf } from "../support/loadedNativeMaterialFixture";

const compiledProgramId = "ab".repeat(32), unportedProgramId = "cd".repeat(32), hairProgramId = "ef".repeat(32), pannedProgramId = "12".repeat(32);
const jitterProgramId = "34".repeat(32);
const compiledObject = "Npc.Body.Compiled", unportedObject = "Npc.Body.Unported", gapObject = "Npc.Body.Gap", pannedObject = "Npc.Body.Panned";
const jitterObject = "Npc.Body.Jitter";
const pannerNode = "SyntheticSwatch.Panner", jitterNode = "SyntheticSwatch.Jitter";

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
const swatchImage = textureImageFor(swatchTexturePng());

function float32OfBits(bits: string): number {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, Number.parseInt(bits, 16));
  return view.getFloat32(0);
}

function swatchProgramWithDiffuseModifier(modifier: ReturnType<typeof reviewedNode>): FixtureProgram {
  const program = syntheticSwatchProgram(swatchImage);
  program.nodes[1]!.fields[0] = field("Diffuse", nodeReference(modifier.id));
  program.nodes.push(modifier);
  return program;
}

function pannedSwatchProgram(panRate = 2): FixtureProgram {
  return swatchProgramWithDiffuseModifier(reviewedNode(pannerNode, "Engine.TexPanner", [field("Material", nodeReference("SyntheticSwatch.SwatchTexture")),
    field("PanRate", panRate), field("PanDirection", rawStruct("Rotator", "000000000000000000000000"), "authored", "raw")]));
}

function jitterSwatchProgram(jitterRate = 0): FixtureProgram {
  return swatchProgramWithDiffuseModifier(reviewedNode(jitterNode, "Engine.TexOscillator", [field("Material", nodeReference("SyntheticSwatch.SwatchTexture")),
    field("UOscillationType", enumValue(3, "OT_Jitter")), field("UOscillationAmplitude", 0.3), field("UOscillationRate", jitterRate), field("UOscillationPhase", 0),
    field("VOscillationType", enumValue(0, "OT_Pan")), field("VOscillationAmplitude", 0), field("VOscillationRate", 0), field("VOscillationPhase", 0)]));
}
const unlitSlotLighting: SkeletalSlotLighting = { kind: "unlit" };
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

const loadedProgram = (materialId: string, program: FixtureProgram) => loadedNativeMaterialOf(materialId, program, swatchImage);

const joins: Readonly<Record<string, ActorSlotProgramJoin>> = {
  [compiledObject]: { kind: "program", sourceObject: compiledObject, programMaterialId: compiledProgramId },
  [unportedObject]: { kind: "program", sourceObject: unportedObject, programMaterialId: unportedProgramId },
  [gapObject]: { kind: "gap", sourceObject: gapObject, reasons: ["material-class-unported:Engine.GlowModifier"] },
  [alphaTestedHairFinalBlendRoot]: { kind: "program", sourceObject: alphaTestedHairFinalBlendRoot, programMaterialId: hairProgramId },
  [pannedObject]: { kind: "program", sourceObject: pannedObject, programMaterialId: pannedProgramId },
  [jitterObject]: { kind: "program", sourceObject: jitterObject, programMaterialId: jitterProgramId },
};

const materialPrograms: ActorMaterialPrograms = {
  async joinSlot(sourceObject) {
    return sourceObject === null ? { kind: "gap", sourceObject, reasons: ["actor-slot-material-none"] } : joins[sourceObject]!;
  },
};

function skinnedBox(name: string, scene: Scene) {
  const mesh = MeshBuilder.CreateBox(name, { size: 1 }, scene);
  const skeleton = new Skeleton(`${name} skeleton`, `${name} skeleton`, scene);
  new Bone("root", skeleton, null, Matrix.Identity());
  const vertices = mesh.getTotalVertices();
  mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, new Array<number>(vertices * 4).fill(0), false, 4);
  mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, Array.from({ length: vertices * 4 }, (_, index) => index % 4 === 0 ? 1 : 0), false, 4);
  mesh.numBoneInfluencers = 4;
  mesh.skeleton = skeleton;
  return mesh;
}

function slotContainer(slots: readonly { name: string; skinned?: boolean; pointer?: string | null }[], replacedPrograms: Readonly<Record<string, FixtureProgram>> = {}) {
  const engine = new NullEngine(), scene = new Scene(engine), container = new AssetContainer(scene);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const meshes = slots.map((slot, index) => {
    const material = new PBRMaterial(slot.name, scene);
    if (slot.pointer !== null) material._internalMetadata = { gltf: { pointers: [slot.pointer ?? `/materials/${index}`] } };
    const mesh = slot.skinned ? skinnedBox(`${slot.name} mesh`, scene) : MeshBuilder.CreateBox(`${slot.name} mesh`, { size: 1 }, scene);
    mesh.material = material;
    container.materials.push(material); container.meshes.push(mesh);
    return mesh;
  });
  const programsById: Readonly<Record<string, FixtureProgram>> = { [compiledProgramId]: syntheticSwatchProgram(swatchImage),
    [unportedProgramId]: syntheticUnportedProgram(), [hairProgramId]: alphaTestedHairFinalBlendProgram(swatchImage), [pannedProgramId]: pannedSwatchProgram(),
    [jitterProgramId]: jitterSwatchProgram(), ...replacedPrograms };
  const loadProgram = vi.fn(async (materialId: string) => loadedProgram(materialId, programsById[materialId]!));
  const bind = (slotSourceObjects: ActorModelSlotSourceObjects, lighting: SkeletalSlotLighting = unlitSlotLighting) =>
    bindSkeletalSlotMaterials(scene, container, { lighting, loadProgram, slotSourceObjects, materialPrograms }, new AbortController().signal);
  return { scene, meshes, loadProgram, bind };
}

describe("skeletal slot materials through the UE2 material library", () => {
  it("draws a skinned slot whose plan compiles through a library material whose vertex stage takes the mesh's bone influences, and keeps the texture material of a diagnostic plan", async () => {
    const f = slotContainer([{ name: "Body.Compiled", skinned: true }, { name: "Body.Unported", skinned: true }]);
    const textureMaterialOfTheDiagnosticSlot = f.meshes[1]!.material;
    const binding = await f.bind({ kind: "slots", sourceObjects: [compiledObject, unportedObject] });
    expect(binding.slots[0]).toEqual({ slot: "Body.Compiled", sourceObject: compiledObject, status: "library-compiled", programMaterialId: compiledProgramId, reasons: [],
      materialFrame: null, meshes: 1 });
    expect(binding.slots[1]).toMatchObject({ slot: "Body.Unported", sourceObject: unportedObject, status: "library-diagnostic", programMaterialId: unportedProgramId, meshes: 1 });
    expect(binding.slots[1]!.reasons.length).toBeGreaterThan(0);
    const libraryMaterial = f.meshes[0]!.material as ShaderMaterial;
    expect(libraryMaterial.name).toBe("UE2 material: SyntheticSwatch.SwatchFinalBlend");
    expect(f.meshes[1]!.material).toBe(textureMaterialOfTheDiagnosticSlot);
    expect(f.scene.materials.filter(material => material.name.startsWith("UE2 diagnostic: "))).toEqual([]);
    for (const texture of f.scene.textures) {
      const uploadedOnTheNullEngine = texture.getInternalTexture();
      if (uploadedOnTheNullEngine) uploadedOnTheNullEngine.isReady = true;
    }
    let createdEffectDefines = "";
    libraryMaterial.onEffectCreatedObservable.add(created => { createdEffectDefines = created.effect.defines; });
    expect(libraryMaterial.isReady(f.meshes[0]!)).toBe(true);
    expect(createdEffectDefines).toContain("#define NUM_BONE_INFLUENCERS 4");
    expect((libraryMaterial.shaderPath as { vertexSource: string }).vertexSource).toMatch(/#include<bonesDeclaration>[\s\S]*mat4 finalWorld = world;\n#include<bonesVertex>/);
    binding.dispose(); binding.dispose();
    expect(f.scene.materials.filter(material => material.getClassName() === "ShaderMaterial")).toEqual([]);
  });

  it("binds an alpha-tested two-sided FinalBlend hair slot through the library with the current FB_AlphaBlend pair and an AlphaRef 5 discard", async () => {
    const f = slotContainer([{ name: "Hair.Front", skinned: true }]);
    const binding = await f.bind({ kind: "slots", sourceObjects: [alphaTestedHairFinalBlendRoot] });
    expect(binding.slots[0]).toEqual({ slot: "Hair.Front", sourceObject: alphaTestedHairFinalBlendRoot, status: "library-compiled", programMaterialId: hairProgramId,
      reasons: [], materialFrame: null, meshes: 1 });
    const material = f.meshes[0]!.material as ShaderMaterial;
    expect(material.name).toBe(`UE2 material: ${alphaTestedHairFinalBlendRoot}`);
    expect(material.transparencyMode).toBe(Material.MATERIAL_ALPHATESTANDBLEND);
    expect(material.backFaceCulling).toBe(false);
    expect((material.shaderPath as { fragmentSource: string }).fragmentSource).toContain(`.a < ${5 / 255}) { discard; }`);
    const plan = compileMaterialStagePlan(parseMaterialProgram(JSON.parse(JSON.stringify(alphaTestedHairFinalBlendProgram(swatchImage)))));
    if (plan.status !== "compiled") throw new Error(`the hair program did not compile: ${plan.reasons.join(", ")}`);
    expect(plan.blend).toMatchObject({ status: "resolved", source: "final-blend", modeName: "FB_AlphaBlend", alphaTest: true, alphaReference: 5, twoSided: true,
      pair: BLEND_CONSTANTS.finalBlendPairs.runtimeDefault[2]!.pair });
    expect(plan.blend.constantIds).toEqual(expect.arrayContaining([BLEND_CONSTANTS.finalBlendPairs.id, BLEND_CONSTANTS.depthWriteRule.id]));
    expect([BLEND_CONSTANTS.finalBlendPairs.status, BLEND_CONSTANTS.depthWriteRule.status]).toEqual(["confirmed-interlude", "unconfirmed"]);
    binding.dispose();
  });

  it("keeps the converted texture material of a slot whose program is a gap, of a slot without an object and of a model without slot provenance, and names the reasons", async () => {
    const f = slotContainer([{ name: "Body.Gap", skinned: true }, { name: "Body.None" }]);
    const before = f.meshes.map(mesh => mesh.material);
    const binding = await f.bind({ kind: "slots", sourceObjects: [gapObject, null] });
    expect(binding.slots.map(slot => [slot.status, slot.sourceObject, slot.reasons])).toEqual([
      ["program-gap", gapObject, ["material-class-unported:Engine.GlowModifier"]], ["program-gap", null, ["actor-slot-material-none"]]]);
    expect(f.meshes.map(mesh => mesh.material)).toEqual(before);
    const absent = await f.bind({ kind: "absent" });
    expect(absent.slots.map(slot => [slot.status, slot.reasons])).toEqual([["program-gap", ["actor-slot-provenance-absent"]], ["program-gap", ["actor-slot-provenance-absent"]]]);
    expect(f.loadProgram).not.toHaveBeenCalled();
  });

  it("joins each slot by its glTF material index, not by its order in the container", async () => {
    const f = slotContainer([{ name: "Second", pointer: "/materials/1" }, { name: "First", pointer: "/materials/0" }]);
    const binding = await f.bind({ kind: "slots", sourceObjects: [gapObject, compiledObject] });
    expect(binding.slots.map(slot => [slot.slot, slot.sourceObject])).toEqual([["Second", compiledObject], ["First", gapObject]]);
  });

  it.each([
    ["a slot without a glTF material pointer", null, "has no glTF material index"],
    ["a slot beyond the provenance slot list", "/materials/4", "beyond the 1 slots of its provenance"],
  ])("refuses %s and releases what it created", async (_description, pointer, message) => {
    const f = slotContainer([{ name: "Body.Compiled", pointer: "/materials/0" }, { name: "Body.Broken", pointer }]);
    await expect(f.bind({ kind: "slots", sourceObjects: [compiledObject] })).rejects.toThrow(message);
    expect(f.scene.materials.filter(material => material.getClassName() === "ShaderMaterial")).toEqual([]);
  });
});

describe("skeletal slot fog", () => {
  it("binds the scene view fog to a compiled slot material once per change and writes nothing on an unchanged frame", async () => {
    const f = slotContainer([{ name: "Body.Compiled", skinned: true }]);
    const binding = await f.bind({ kind: "slots", sourceObjects: [compiledObject] });
    const material = f.meshes[0]!.material as ShaderMaterial;
    const fogWrites = vi.spyOn(material, "setColor4");
    const rangeWriteCount = () => fogWrites.mock.calls.filter(([name]) => name === fogUniformNames.range).length;
    const viewFog = createSceneViewFog(f.scene, startWorldTimeOfDay(f.scene, dayNightTimeTables(), () => 0), { position: () => null });
    let cameraZone = 1;
    viewFog.registerTile({ tileId: "20_21", role: "view-tile", records: { ...tileLightingModel().records, fogInfos: [] },
      visibility: { frame: () => frameInZone(cameraZone), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } });
    viewFog.observeFog(fog => binding.setFog(fog));
    expect(rangeWriteCount()).toBe(0);
    viewFog.advance(1);
    expect(rangeWriteCount()).toBe(1);
    viewFog.advance(1);
    viewFog.advance(1);
    expect(rangeWriteCount()).toBe(1);
    cameraZone = 2;
    viewFog.advance(1);
    expect(rangeWriteCount()).toBe(2);
    binding.dispose();
  });

});

describe("skeletal slot material frames on the scene level clock", () => {
  const renderedWithPausedLevelClock = (f: ReturnType<typeof slotContainer>) => {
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
    const binding = await f.bind({ kind: "slots", sourceObjects: [pannedObject] });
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
    const binding = await f.bind({ kind: "slots", sourceObjects: [pannedObject] });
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
    const firstActor = await f.bind({ kind: "slots", sourceObjects: [jitterObject, null] });
    const secondActor = await bindSkeletalSlotMaterials(f.scene, { materials: [f.meshes[1]!.material!], meshes: [f.meshes[1]!] },
      { lighting: { kind: "unlit" }, loadProgram: f.loadProgram, slotSourceObjects: { kind: "slots", sourceObjects: [null, jitterObject] }, materialPrograms },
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
      { lighting: { kind: "unlit" }, loadProgram: f.loadProgram, slotSourceObjects: { kind: "slots", sourceObjects: [pannedObject] }, materialPrograms },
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
    const binding = await f.bind({ kind: "slots", sourceObjects: [pannedObject, compiledObject] });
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

describe("skinned actor slot lighting (RM-49 FSkinningVertexShader, MODULATE2X after, DB-11b view fog)", () => {
  it("builds skinned-vertex-modulate2x slots that take the shared register snapshot once per mesh render and never while hidden", async () => {
    const f = slotContainer([{ name: "Body.Compiled", skinned: true }]);
    new FreeCamera("rm49 camera", new Vector3(0, 0, -5), f.scene).setTarget(Vector3.Zero());
    const registers = createSkinningVertexShaderRegisters();
    registers.pointDiffuse[2]!.splice(0, 4, 0.25, 0.5, 0.75, 1);
    const renderedRegisters = vi.fn(() => registers);
    const arrayBinds = vi.spyOn(ShaderMaterial.prototype, "setArray4");
    const binding = await f.bind({ kind: "slots", sourceObjects: [compiledObject] }, { kind: "skinned", renderedRegisters });
    const boundPointDiffuse = arrayBinds.mock.calls.find(([name]) => name === skinnedLightUniformNames.pointDiffuse)![1];
    arrayBinds.mockClear();
    f.scene.render();
    expect(renderedRegisters).toHaveBeenCalledTimes(1);
    expect(boundPointDiffuse.slice(8, 12)).toEqual([0.25, 0.5, 0.75, 1]);
    expect(arrayBinds).not.toHaveBeenCalled();
    arrayBinds.mockRestore();
    f.meshes[0]!.setEnabled(false);
    f.scene.render();
    expect(renderedRegisters).toHaveBeenCalledTimes(1);
    binding.dispose();
    f.meshes[0]!.setEnabled(true);
    f.scene.render();
    expect(renderedRegisters).toHaveBeenCalledTimes(1);
  });
});
