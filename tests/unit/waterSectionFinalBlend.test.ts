import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { createNativeMaterial } from "../../src/materials/ue2/babylon/material";
import { MaterialProgramError, parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan, type CompiledMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { WATER_SECTION_FINAL_BLEND, wrapProgramInWaterSectionFinalBlend } from "../../src/materials/ue2/model/waterSectionFinalBlend";
import { BSP_DRAW_CULL_CONSTANTS } from "../../src/scene/world/bspVisibility/core/bspDrawCullMode";
import { isBspSectionDrawRefusal, planBspSectionDraw, waterSectionFinalBlendDiagnosticReason } from "../../src/scene/world/lighting/bspSectionDraw";
import type { LightmapSectionPlan } from "../../src/scene/world/lighting/tileLightmapSections";
import {
  combinerChainAtCompileDepthLimit, enumValue, field, nodeReference, programOf, reviewedNode, swatchTextureNode, swatchTexturePng, syntheticCombinerChainProgram,
  textureImageFor, type FixtureProgram,
} from "../support/materialProgramFixture";

const image = textureImageFor(swatchTexturePng());
const seaShaderRoot = "SyntheticSea.WaterShader01";
const seaTexture = "SyntheticSea.base1";
const oneSidedSectionFlags = Uint32Array.of(0);
const indicesPerNode = 6;
const waterSurface = true;

function compiledSectionMaterial(fixture: FixtureProgram): { loaded: LoadedNativeMaterial; plan: CompiledMaterialStagePlan } {
  const program = parseMaterialProgram(JSON.parse(JSON.stringify(fixture)));
  const plan = compileMaterialStagePlan(program);
  if (plan.status !== "compiled") throw new Error(`${fixture.root} did not compile`);
  return { loaded: { materialId: "ab".repeat(32), program, plan, texturePixels: new Map([[image.sha256, { width: 4, height: 4, rgba: new Uint8Array(64).fill(255) }]]),
    textureMipChains: new Map() }, plan };
}

function seaShader(): { loaded: LoadedNativeMaterial; plan: CompiledMaterialStagePlan } {
  return compiledSectionMaterial(programOf(seaShaderRoot, [
    reviewedNode(seaShaderRoot, "Engine.Shader", [field("Diffuse", nodeReference(seaTexture)), field("Opacity", nodeReference(seaTexture)),
      field("OutputBlending", enumValue(0, "OB_Normal"), "ue-zero"), field("TwoSided", false, "ue-zero")]),
    swatchTextureNode(seaTexture, image)]));
}

function sectionPlan(sunNodes: readonly number[], nodeCount: number): Exclude<LightmapSectionPlan, { kind: "gap" }> {
  const nodeIndexRanges = Array.from({ length: nodeCount }, (_, node) => ({ node, firstIndex: node * indicesPerNode, indexCount: indicesPerNode,
    sunAffected: sunNodes.includes(node) }));
  return { kind: "unlit", chunkId: "chunk", primitive: 0, reason: "section-unlit", nativeRenderSection: 0,
    sunAffect: { status: "placed", sunAffectedNodes: [...sunNodes], nodeCount, nodeIndexRanges } };
}

function drawOf(sunNodes: readonly number[], nodeCount: number, water: boolean) {
  const { loaded, plan } = seaShader();
  const draw = planBspSectionDraw(loaded, plan, sectionPlan(sunNodes, nodeCount), oneSidedSectionFlags, nodeCount * indicesPerNode, water);
  if (isBspSectionDrawRefusal(draw)) throw new Error(draw.reason);
  return draw;
}

describe("water section FinalBlend wrapper (RM-6, RM-43)", () => {
  it("pins the engine-written fallback fields of Transient UFinalBlend 0x10db20c8 to the replayed FBspDrawList::Render writes", () => {
    expect(WATER_SECTION_FINAL_BLEND.value).toEqual({ wrapperNode: "Transient.FinalBlend", frameBufferBlending: 2, zWrite: false, zTest: true, alphaTest: true,
      twoSided: true, alphaReference: 0 });
    expect(WATER_SECTION_FINAL_BLEND.status).toBe("confirmed-interlude");
    for (const evidence of ["0x1066a5c7", "0x1066a65f", "+0x57c FrameBufferBlending 2", "& ~1 (ZWrite)", "+0x584 AlphaRef 0", "cf7a0248", "cebd3325"]) {
      expect(WATER_SECTION_FINAL_BLEND.provenance).toContain(evidence);
    }
  });

  it("wraps the section program so the drawn pass is FB_AlphaBlend with no depth write, LEQUAL depth, alpha above 0 and two sides, sorted", () => {
    const { loaded, plan } = seaShader();
    const wrapped = compileMaterialStagePlan(wrapProgramInWaterSectionFinalBlend(loaded.program));
    if (wrapped.status !== "compiled") throw new Error("the wrapped program did not compile");
    expect(wrapped.root).toBe("Transient.FinalBlend");
    expect(wrapped.blend).toMatchObject({ status: "resolved", source: "final-blend", sourceNode: "Transient.FinalBlend", modeName: "FB_AlphaBlend",
      pair: { source: "source-alpha", destination: "inverse-source-alpha" }, depthWrite: false, depthTest: true, alphaTest: true, alphaReference: 0, twoSided: true,
      requiresSorting: true });
    expect(plan.blend).toMatchObject({ source: "shader", twoSided: false, requiresSorting: true });
    expect(wrapped.samplers.map(sampler => sampler.frameImages)).toEqual(plan.samplers.map(sampler => sampler.frameImages));
  });

  it("refuses a section program that already holds the wrapper node", () => {
    const { loaded } = seaShader();
    expect(() => wrapProgramInWaterSectionFinalBlend(wrapProgramInWaterSectionFinalBlend(loaded.program))).toThrow(MaterialProgramError);
  });

  it("draws a water section without sun nodes through the wrapper, two-sided so without culling", () => {
    const water = drawOf([], 2, waterSurface), ordinary = drawOf([], 2, !waterSurface);
    expect([water.materialRoute, water.nodeSets.map(set => set.options.cull)]).toEqual(["water-final-blend", ["none"]]);
    expect([ordinary.materialRoute, ordinary.nodeSets.map(set => set.options.cull)]).toEqual(["section-material", ["clockwise"]]);
    expect(BSP_DRAW_CULL_CONSTANTS.drawCullNoneFlags.runtimeDefault & oneSidedSectionFlags[0]!).toBe(0);
  });

  it("drops the sun-zone ColorModifier stage of an all-sun water list, as the fallback jumps past 0x1066aa70", () => {
    const water = drawOf([0, 1], 2, waterSurface);
    expect(water.materialRoute).toBe("water-final-blend");
    expect(water.nodeSets.map(set => [set.sunZone, set.options.colourModifierStage.sunZoneAmbient])).toEqual([[true, false]]);
    expect(water.wrappedSunNodes).toEqual([]);
    expect(drawOf([0, 1], 2, !waterSurface).wrappedSunNodes).toEqual([0, 1]);
  });

  it("keeps a water list that mixes sun and non-sun nodes on the per-node section material route of loop 0x1066ad4b", () => {
    const mixed = drawOf([0], 2, waterSurface);
    expect(mixed.materialRoute).toBe("section-material");
    expect(mixed.material).toEqual(seaShader());
    expect(mixed.nodeSets.map(set => set.options.colourModifierStage.sunZoneAmbient)).toEqual([true, false]);
  });

  it("refuses a water list whose wrapped program does not compile as a library diagnostic, while the unwrapped section still draws", () => {
    const { loaded, plan } = compiledSectionMaterial(syntheticCombinerChainProgram(image, combinerChainAtCompileDepthLimit));
    const water = planBspSectionDraw(loaded, plan, sectionPlan([], 1), oneSidedSectionFlags, indicesPerNode, waterSurface);
    expect(water).toEqual({ refusal: "library-diagnostic", reason: `${waterSectionFinalBlendDiagnosticReason}:material-graph-depth-exceeds:64` });
    expect(isBspSectionDrawRefusal(planBspSectionDraw(loaded, plan, sectionPlan([], 1), oneSidedSectionFlags, indicesPerNode, !waterSurface))).toBe(false);
  });

  describe("the drawn Babylon material", () => {
    let engine: NullEngine, scene: Scene;
    beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); });
    afterEach(() => { scene.dispose(); engine.dispose(); });

    it("blends SRCALPHA/INVSRCALPHA with alpha test, no depth write and LEQUAL depth for the wrapper route", () => {
      const draw = drawOf([], 1, waterSurface);
      const native = createNativeMaterial(scene, draw.material.loaded, { sessionSeed: 1, lighting: "unlit", bspDraw: draw.nodeSets[0]!.options });
      const { material } = native;
      expect(native.inspect()).toMatchObject({ status: "compiled", root: "Transient.FinalBlend", blend: { modeName: "FB_AlphaBlend", depthWrite: false, twoSided: true },
        bspDraw: { cull: "none" } });
      expect([material.disableDepthWrite, material.depthFunction, material.needAlphaTesting(), material.backFaceCulling]).toEqual([true, Constants.LEQUAL, true, false]);
      native.dispose();
    });
  });
});
