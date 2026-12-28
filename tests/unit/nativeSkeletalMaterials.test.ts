import { describe, expect, it, vi } from "vitest";
import { Material } from "@babylonjs/core/Materials/material";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { BLEND_CONSTANTS } from "../../src/materials/ue2/model/constants/blendConstants";
import { createSkinningVertexShaderRegisters } from "../../src/environment/model/skinningVertexShaderRegisters";
import { skinnedLightUniformNames } from "../../src/materials/ue2/babylon/skinnedVertexLighting";
import { fogUniformNames } from "../../src/materials/ue2/babylon/fragmentChain";
import { createSceneViewFog } from "../../src/scene/world/sceneViewFog";
import { startWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { fillDirect3dDirectionalLightRecord } from "../../src/environment/model/direct3dLightRecordFill";
import type { FixedFunctionActorLights } from "../../src/environment/model/fixedFunctionActorLighting";
import { actorSectionLightingRoute, actorSectionMaterialLighting, bindSkeletalSlotMaterials } from "../../src/assets/native/nativeSkeletalMaterials";
import { actorSectionKindReasons, type ActorSectionKind } from "../../src/assets/native/nativeSectionKinds";
import { fixedFunctionActorLightUniformNames } from "../../src/materials/ue2/babylon/fixedFunctionActorVertexLighting";
import { alphaTestedHairFinalBlendProgram, alphaTestedHairFinalBlendRoot } from "../support/materialProgramFixture";
import { compiledObject, compiledProgramId, gapObject, hairProgramId, materialPrograms, rigidSection, skinnedBox, smoothSection, swatchImage, unportedObject,
  unportedProgramId, useSkeletalSlotContainers } from "../support/skeletalSlotMaterialFixture";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { frameInZone } from "../support/fogWorkedCaseFixture";
import { tileLightingModel } from "../support/tileLightingFixture";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";

const { slotContainer } = useSkeletalSlotContainers();

describe("skeletal slot materials through the UE2 material library", () => {
  it("draws a skinned slot whose plan compiles through a library material whose vertex stage takes the mesh's bone influences, and keeps the texture material of a diagnostic plan", async () => {
    const f = slotContainer([{ name: "Body.Compiled", skinned: true }, { name: "Body.Unported", skinned: true }]);
    const textureMaterialOfTheDiagnosticSlot = f.meshes[1]!.material;
    const binding = await f.bind({ kind: "slots", sourceObjects: [compiledObject, unportedObject], exportIndexes: [null, null] });
    expect(binding.slots[0]).toEqual({ slot: "Body.Compiled", sourceObject: compiledObject, status: "library-compiled", programMaterialId: compiledProgramId, reasons: [],
      materialFrame: null, sectionLighting: { route: "skinning-vertex-shader" }, meshes: 1 });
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
    const binding = await f.bind({ kind: "slots", sourceObjects: [alphaTestedHairFinalBlendRoot], exportIndexes: [null] });
    expect(binding.slots[0]).toEqual({ slot: "Hair.Front", sourceObject: alphaTestedHairFinalBlendRoot, status: "library-compiled", programMaterialId: hairProgramId,
      reasons: [], materialFrame: null, sectionLighting: { route: "skinning-vertex-shader" }, meshes: 1 });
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
    const binding = await f.bind({ kind: "slots", sourceObjects: [gapObject, null], exportIndexes: [null, null] });
    expect(binding.slots.map(slot => [slot.status, slot.sourceObject, slot.reasons])).toEqual([
      ["program-gap", gapObject, ["material-class-unported:Engine.GlowModifier"]], ["program-gap", null, ["actor-slot-material-none"]]]);
    expect(f.meshes.map(mesh => mesh.material)).toEqual(before);
    const absent = await f.bind({ kind: "absent" });
    expect(absent.slots.map(slot => [slot.status, slot.reasons])).toEqual([["program-gap", ["actor-slot-provenance-absent"]], ["program-gap", ["actor-slot-provenance-absent"]]]);
    expect(f.loadProgram).not.toHaveBeenCalled();
  });

  it("joins each slot by its glTF material index, not by its order in the container", async () => {
    const f = slotContainer([{ name: "Second", pointer: "/materials/1" }, { name: "First", pointer: "/materials/0" }]);
    const binding = await f.bind({ kind: "slots", sourceObjects: [gapObject, compiledObject], exportIndexes: [null, null] });
    expect(binding.slots.map(slot => [slot.slot, slot.sourceObject])).toEqual([["Second", compiledObject], ["First", gapObject]]);
  });

  it.each([
    ["a slot without a glTF material pointer", null, "has no glTF material index"],
    ["a slot beyond the provenance slot list", "/materials/4", "beyond the 1 slots of its provenance"],
  ])("refuses %s and releases what it created", async (_description, pointer, message) => {
    const f = slotContainer([{ name: "Body.Compiled", pointer: "/materials/0" }, { name: "Body.Broken", pointer }]);
    await expect(f.bind({ kind: "slots", sourceObjects: [compiledObject], exportIndexes: [null] })).rejects.toThrow(message);
    expect(f.scene.materials.filter(material => material.getClassName() === "ShaderMaterial")).toEqual([]);
  });
});

describe("skeletal slot fog", () => {
  it("binds the scene view fog to a compiled slot material once per change and writes nothing on an unchanged frame", async () => {
    const f = slotContainer([{ name: "Body.Compiled", skinned: true }]);
    const binding = await f.bind({ kind: "slots", sourceObjects: [compiledObject], exportIndexes: [null] });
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

describe("skinned actor slot lighting (RM-49 FSkinningVertexShader, MODULATE2X after, DB-11b view fog)", () => {
  it("builds skinned-vertex-modulate2x slots that take the shared register snapshot once per mesh render and never while hidden", async () => {
    const f = slotContainer([{ name: "Body.Compiled", skinned: true }]);
    new FreeCamera("rm49 camera", new Vector3(0, 0, -5), f.scene).setTarget(Vector3.Zero());
    const registers = createSkinningVertexShaderRegisters();
    registers.pointDiffuse[2]!.splice(0, 4, 0.25, 0.5, 0.75, 1);
    const renderedRegisters = vi.fn(() => registers);
    const arrayBinds = vi.spyOn(ShaderMaterial.prototype, "setArray4");
    const renderedFixedFunctionLights = vi.fn(() => { throw new Error("a smooth slot read the fixed-function lights"); });
    const binding = await f.bind({ kind: "slots", sourceObjects: [compiledObject], exportIndexes: [null] }, { kind: "actor-lit", renderedRegisters, renderedFixedFunctionLights });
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

describe("rigid actor section lighting (DB-26 null VS, D3DRS_LIGHTING 1, the committed light slots)", () => {
  const rigidLights: FixedFunctionActorLights = { committedSlots: Array.from({ length: 8 }, (_, slot) => slot === 0 ? fillDirect3dDirectionalLightRecord(
    { direction: [0, 0, -1], colour: [0.5, 0.5, 0.5, 1] }, 0, true) : null), ambient: [75, 75, 75, 255] };
  const vertexSourceOf = (mesh: AbstractMesh) => ((mesh.material as ShaderMaterial).shaderPath as { vertexSource: string }).vertexSource;

  it("splits one slot into a skinned material for its smooth users and a fixed-function material for its rigid users, each fed once per render", async () => {
    const f = slotContainer([{ name: "Body.Compiled", skinned: true }]);
    new FreeCamera("db26 camera", new Vector3(0, 0, -5), f.scene).setTarget(Vector3.Zero());
    const rigidUser = skinnedBox("Body.Compiled rigid mesh", f.scene);
    rigidUser.material = f.meshes[0]!.material;
    const sections = new Map<AbstractMesh, ActorSectionKind>([[rigidUser, rigidSection]]);
    const renderedRegisters = vi.fn(() => createSkinningVertexShaderRegisters()), renderedFixedFunctionLights = vi.fn(() => rigidLights);
    const binding = await bindSkeletalSlotMaterials(f.scene, { materials: [f.meshes[0]!.material!], meshes: [f.meshes[0]!, rigidUser] },
      { lighting: { kind: "actor-lit", renderedRegisters, renderedFixedFunctionLights }, sectionKindOf: mesh => sections.get(mesh) ?? f.sectionKindOf(mesh),
        loadProgram: f.loadProgram, slotSourceObjects: { kind: "slots", sourceObjects: [compiledObject], exportIndexes: [null] }, materialPrograms }, new AbortController().signal);
    expect(binding.slots.map(slot => [slot.sectionLighting, slot.meshes])).toEqual([[{ route: "skinning-vertex-shader" }, 1], [{ route: "fixed-function" }, 1]]);
    expect(f.meshes[0]!.material).not.toBe(rigidUser.material);
    expect(vertexSourceOf(f.meshes[0]!)).toContain(skinnedLightUniformNames.sunDiffuse);
    expect(vertexSourceOf(rigidUser)).toContain(`uniform vec4 ${fixedFunctionActorLightUniformNames.coneType}[8];`);
    expect(vertexSourceOf(rigidUser)).not.toContain(skinnedLightUniformNames.sunDiffuse);
    f.scene.render();
    expect([renderedRegisters.mock.calls.length, renderedFixedFunctionLights.mock.calls.length]).toEqual([1, 1]);
    binding.dispose();
  });

  it("still selects the fixed-function route for a rigid section of an unlit actor and draws it unlit, and names an unresolved section kind", async () => {
    const f = slotContainer([{ name: "Face.Compiled", skinned: true, section: rigidSection },
      { name: "Hair.Compiled", skinned: true, section: { kind: "unresolved", reason: actorSectionKindReasons.unstaged } }]);
    const binding = await f.bind({ kind: "slots", sourceObjects: [compiledObject, compiledObject], exportIndexes: [null, null] });
    expect(binding.slots.map(slot => slot.sectionLighting)).toEqual([{ route: "fixed-function" }, { route: "unresolved", reason: "actor-section-kind-unstaged" }]);
    expect(f.meshes.map(mesh => vertexSourceOf(mesh).includes(fixedFunctionActorLightUniformNames.coneType))).toEqual([false, false]);
    expect(actorSectionMaterialLighting({ kind: "unlit" }, { route: "fixed-function" })).toBe("unlit");
    const lit = { kind: "actor-lit" as const, renderedRegisters: createSkinningVertexShaderRegisters, renderedFixedFunctionLights: () => rigidLights };
    expect([smoothSection, rigidSection, { kind: "unresolved" as const, reason: "actor-section-kind-unmapped" }]
      .map(section => actorSectionMaterialLighting(lit, actorSectionLightingRoute(section))))
      .toEqual(["skinned-vertex-modulate2x", "actor-fixed-function-vertex-modulate2x", "unlit"]);
    binding.dispose();
  });
});
