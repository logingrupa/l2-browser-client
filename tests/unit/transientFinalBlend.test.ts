import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { createNativeMaterial, FOG_DISABLED } from "../../src/materials/ue2/babylon/material";
import { MaterialProgramError, parseMaterialProgram, type MaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan, type CompiledMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import {
  FINAL_BLEND_FLAG_BITS, MOON_BILLBOARD_COLOUR_MODIFIER, MOON_BILLBOARD_FINAL_BLEND, SUN_BILLBOARD_FINAL_BLEND, WATER_SECTION_FINAL_BLEND,
  wrapProgramInTransientColourModifier, wrapProgramInTransientFinalBlend,
} from "../../src/materials/ue2/model/transientFinalBlend";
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
    expect(WATER_SECTION_FINAL_BLEND.value).toEqual({ wrapperNode: "Transient.FinalBlend", mode: 2, flags: 0xe, alphaRef: 0 });
    expect(WATER_SECTION_FINAL_BLEND.status).toBe("confirmed-interlude");
    for (const evidence of ["0x1066a5c7", "0x1066a65f", "+0x57c FrameBufferBlending 2", "& ~1 (ZWrite)", "+0x584 AlphaRef 0", "cf7a0248", "cebd3325"]) {
      expect(WATER_SECTION_FINAL_BLEND.provenance).toContain(evidence);
    }
  });

  it("wraps the section program so the drawn pass is FB_AlphaBlend with no depth write, LEQUAL depth, alpha above 0 and two sides, sorted", () => {
    const { loaded, plan } = seaShader();
    const wrapped = compileMaterialStagePlan(wrapProgramInTransientFinalBlend(loaded.program, WATER_SECTION_FINAL_BLEND));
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
    expect(() => wrapProgramInTransientFinalBlend(wrapProgramInTransientFinalBlend(loaded.program, WATER_SECTION_FINAL_BLEND), WATER_SECTION_FINAL_BLEND)).toThrow(MaterialProgramError);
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
      const native = createNativeMaterial(scene, draw.material.loaded, { lighting: "unlit", bspDraw: draw.nodeSets[0]!.options });
      const { material } = native;
      expect(native.inspect()).toMatchObject({ status: "compiled", root: "Transient.FinalBlend", blend: { modeName: "FB_AlphaBlend", depthWrite: false, twoSided: true },
        bspDraw: { cull: "none" } });
      expect([material.disableDepthWrite, material.depthFunction, material.needAlphaTesting(), material.backFaceCulling]).toEqual([true, Constants.LEQUAL, true, false]);
      native.dispose();
    });
  });
});

const celestialSkin = "SyntheticSky.Sun01";

function celestialSkinProgram(): MaterialProgram {
  return parseMaterialProgram(JSON.parse(JSON.stringify(programOf(celestialSkin, [swatchTextureNode(celestialSkin, image)]))));
}

function compiledCelestialMaterial(program: MaterialProgram): LoadedNativeMaterial {
  const plan = compileMaterialStagePlan(program);
  if (plan.status !== "compiled") throw new Error(`${program.root} did not compile: ${plan.reasons.join(", ")}`);
  return { materialId: "cd".repeat(32), program, plan, texturePixels: new Map([[image.sha256, { width: 4, height: 4, rgba: new Uint8Array(64).fill(255) }]]),
    textureMipChains: new Map() };
}

function sunBillboardMaterial(): LoadedNativeMaterial {
  return compiledCelestialMaterial(wrapProgramInTransientFinalBlend(celestialSkinProgram(), SUN_BILLBOARD_FINAL_BLEND));
}

function moonBillboardMaterial(): LoadedNativeMaterial {
  return compiledCelestialMaterial(wrapProgramInTransientColourModifier(wrapProgramInTransientFinalBlend(celestialSkinProgram(), MOON_BILLBOARD_FINAL_BLEND),
    MOON_BILLBOARD_COLOUR_MODIFIER));
}

describe("celestial billboard transient wrappers (DB-30)", () => {
  it("unpacks the low FinalBlend flags as D3DDrv 0x10014269 does: bit 0 ZWrite, 1 ZTest, 2 AlphaTest, 3 TwoSided", () => {
    expect(FINAL_BLEND_FLAG_BITS.value).toEqual({ zWrite: 1, zTest: 2, alphaTest: 4, twoSided: 8 });
    expect(FINAL_BLEND_FLAG_BITS.provenance).toContain("0x10014269");
    expect(FINAL_BLEND_FLAG_BITS.provenance).toContain("69f6e03a");
  });

  it("pins the sun row to claim sun-final: mode 6, flags 0xa, no AlphaRef write and no alpha test", () => {
    expect(SUN_BILLBOARD_FINAL_BLEND).toMatchObject({ status: "confirmed-interlude", value: { wrapperNode: "Transient.FinalBlend", mode: 6, flags: 0xa, alphaRef: null } });
    for (const evidence of ["0x10657226", "0x10db1ebc", "& ~4 (AlphaTest)", "writes no AlphaRef"]) expect(SUN_BILLBOARD_FINAL_BLEND.provenance).toContain(evidence);
  });

  it("pins the moon rows to claims moon-final and moon-material-alpha: mode 6, flags 0xe, AlphaRef 0 and an outer ColorModifier with class defaults", () => {
    expect(MOON_BILLBOARD_FINAL_BLEND).toMatchObject({ status: "confirmed-interlude", value: { wrapperNode: "Transient.FinalBlend", mode: 6, flags: 0xe, alphaRef: 0 } });
    for (const evidence of ["0x106565e2", "0x10db1eb8", "| 4 (AlphaTest)", "D3DCMP_GREATER (5) with ref 0", "discard a < ref"]) {
      expect(MOON_BILLBOARD_FINAL_BLEND.provenance).toContain(evidence);
    }
    expect(MOON_BILLBOARD_COLOUR_MODIFIER.value).toEqual({ wrapperNode: "Transient.ColorModifier", classDefaultColour: [255, 255, 255, 255], renderTwoSided: true,
      alphaBlend: true });
    for (const evidence of ["0x10656698", "0x10db1eb4", "B, G, R 0xff and A = the moon fade byte"]) expect(MOON_BILLBOARD_COLOUR_MODIFIER.provenance).toContain(evidence);
  });

  it("resolves the sun as FB_Brighten SRCALPHA/ONE, LEQUAL with no depth write, two-sided, no alpha test and black fog", () => {
    expect(sunBillboardMaterial().plan.blend).toMatchObject({ status: "resolved", source: "final-blend", modeName: "FB_Brighten",
      pair: { source: "source-alpha", destination: "one" }, depthWrite: false, depthTest: true, alphaTest: false, alphaReference: 0, twoSided: true, fogFamily: "black" });
  });

  it("resolves the moon through the outer ColorModifier to the inner FinalBlend state with alpha test ref 0 and a ColorModifier colour source", () => {
    const { plan } = moonBillboardMaterial();
    if (plan.status !== "compiled") throw new Error("the moon program did not compile");
    expect(plan.root).toBe("Transient.ColorModifier");
    expect(plan.blend).toMatchObject({ status: "resolved", sourceNode: "Transient.FinalBlend", modeName: "FB_Brighten", pair: { source: "source-alpha", destination: "one" },
      depthWrite: false, depthTest: true, alphaTest: true, alphaReference: 0, twoSided: true, fogFamily: "black" });
    expect(plan.colourSources).toEqual([{ node: "Transient.ColorModifier", kind: "color-modifier" }]);
    expect(plan.expression).toEqual({ kind: "modulate", input: { kind: "texture", samplerIndex: 0 }, colourSourceIndex: 0 });
  });

  it("keeps discard a < 0 for the moon: GREATER drops only a = 0, which adds nothing under SRCALPHA/ONE", () => {
    const brighten = (destination: number, source: number, alpha: number) => Math.min(1, destination + source * alpha);
    const keptUnderLessThanReference = (alpha: number) => !(alpha < 0), keptUnderGreater = (alpha: number) => alpha > 0;
    const destination = 0.25, source = 0.75;
    for (const alpha of [0, 1 / 255, 0.5, 1]) {
      const lessThanResult = keptUnderLessThanReference(alpha) ? brighten(destination, source, alpha) : destination;
      const greaterResult = keptUnderGreater(alpha) ? brighten(destination, source, alpha) : destination;
      expect(lessThanResult).toBe(greaterResult);
    }
  });
});

describe("the celestial Babylon materials", () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  it("draws the sun additively, depth-tested, without depth write, culling or alpha test", () => {
    const native = createNativeMaterial(scene, sunBillboardMaterial(), { lighting: "unlit", firstStageVertexDiffuse: true });
    const { material } = native;
    expect([material.alphaMode, material.disableDepthWrite, material.depthFunction, material.needAlphaTesting(), material.backFaceCulling])
      .toEqual([Constants.ALPHA_ADD, true, Constants.LEQUAL, false, false]);
    native.dispose();
  });

  it("starts the first-stage vertex diffuse at (1, 1, 1, 1) and takes the per-frame RGBA", () => {
    const native = createNativeMaterial(scene, sunBillboardMaterial(), { lighting: "unlit", firstStageVertexDiffuse: true });
    expect(native.inspect().vertexDiffuse).toEqual([1, 1, 1, 1]);
    native.setVertexDiffuse([1, 122 / 255, 23 / 255, 1]);
    expect(native.inspect().vertexDiffuse).toEqual([1, 122 / 255, 23 / 255, 1]);
    native.dispose();
  });

  it("refuses a vertex diffuse on a material built without the option and reports none", () => {
    const native = createNativeMaterial(scene, sunBillboardMaterial(), { lighting: "unlit" });
    expect(native.inspect().vertexDiffuse).toBeNull();
    expect(() => native.setVertexDiffuse([1, 1, 1, 1])).toThrow(/without a first-stage vertex diffuse/);
    native.dispose();
  });

  it("writes the moon fade byte into the ColorModifier alpha per frame and keeps its white RGB", () => {
    const native = createNativeMaterial(scene, moonBillboardMaterial(), { lighting: "unlit", firstStageVertexDiffuse: true });
    native.overrideColourSourceAlpha("Transient.ColorModifier", 128 / 255);
    native.update({ levelSeconds: 1, hour: 0, environmentType: 0, fog: FOG_DISABLED });
    expect(native.inspect().frame?.colourSourceValues).toEqual([[1, 1, 1, 128 / 255]]);
    native.overrideColourSourceAlpha("Transient.ColorModifier", 0);
    native.update({ levelSeconds: 2, hour: 0, environmentType: 0, fog: FOG_DISABLED });
    expect(native.inspect().frame?.colourSourceValues).toEqual([[1, 1, 1, 0]]);
    expect(native.material.needAlphaTesting()).toBe(true);
    expect(() => native.overrideColourSourceAlpha("Transient.FinalBlend", 1)).toThrow(/no ColorModifier colour source/);
    native.dispose();
  });

  it("keeps an RGB override and an alpha override on one ColorModifier together", () => {
    const native = createNativeMaterial(scene, moonBillboardMaterial(), { lighting: "unlit" });
    native.overrideColourSourceRgb("Transient.ColorModifier", [0.5, 0.25, 0.125]);
    native.overrideColourSourceAlpha("Transient.ColorModifier", 0.75);
    native.update({ levelSeconds: 0, hour: 0, environmentType: 0, fog: FOG_DISABLED });
    expect(native.inspect().frame?.colourSourceValues).toEqual([[0.5, 0.25, 0.125, 0.75]]);
    native.dispose();
  });
});
