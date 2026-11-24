import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-cull-rm31-fixtures.json?raw";
import { buildFragmentChain } from "../../src/materials/ue2/babylon/fragmentChain";
import { bspColourModifierStage } from "../../src/materials/ue2/model/bspColourModifierStage";
import { evaluateColourExpression } from "../../src/materials/ue2/model/combiner";
import { LIGHTING_CONSTANTS } from "../../src/materials/ue2/model/constants/lightingConstants";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan, type CompiledMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import {
  enumValue, field, nodeReference, programOf, rawStruct, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor, type FixtureProgramNode,
} from "../support/materialProgramFixture";

interface StageCase { readonly currentStateModulate2X: number; readonly globalDAT_1011c578: number; readonly D3DTSS_COLOROP: { readonly value: number };
  readonly D3DTSS_ALPHAOP: { readonly name: string } }
interface Fixtures { readonly modulate2xImageDefault: { readonly value: number }; readonly fixtureSets: readonly { readonly name: string; readonly cases: readonly StageCase[] }[] }

const fixtures = JSON.parse(fixturesText) as Fixtures;
const stageCases = fixtures.fixtureSets.find(set => set.name === "d3d-0x1000f210-colormod-stage")!.cases;
const image = textureImageFor(swatchTexturePng());
const colourModifier = (id: string, inner: string, colourBgraHex: string, alphaBlend: boolean) => reviewedNode(id, "Engine.ColorModifier", [
  field("Material", nodeReference(inner)), field("Color", rawStruct("Color", colourBgraHex), "authored", "raw"), field("RenderTwoSided", false),
  field("AlphaBlend", alphaBlend)]);
const finalBlend = (id: string, inner: string) =>
  reviewedNode(id, "Engine.FinalBlend", [field("Material", nodeReference(inner)), field("FrameBufferBlending", enumValue(0, "FB_Overwrite"))]);

function compiled(root: string, nodes: FixtureProgramNode[]): CompiledMaterialStagePlan {
  const plan = compileMaterialStagePlan(parseMaterialProgram(JSON.parse(JSON.stringify(programOf(root, [...nodes, swatchTextureNode("Synthetic.Texture", image)])))));
  if (plan.status !== "compiled") throw new Error(`${root} did not compile: ${plan.reasons.join(", ")}`);
  return plan;
}

const statementWith = (source: string, uniform: string) => source.split("\n").find(line => line.includes(`* ${uniform}.rgb`))!;

describe("the ColorModifier constant-colour stage (RM-31 0x1000f210)", () => {
  it("collapses nested ColorModifiers into one stage that carries the innermost colour, as the modifier walk 0x1001119f assigns it", () => {
    const plan = compiled("Synthetic.Outer", [colourModifier("Synthetic.Outer", "Synthetic.Blend", "11223344", false), finalBlend("Synthetic.Blend", "Synthetic.Inner"),
      colourModifier("Synthetic.Inner", "Synthetic.Texture", "55667788", false)]);
    expect(plan.colourSources).toEqual([{ node: "Synthetic.Inner", kind: "color-modifier" }]);
    expect(plan.expression).toEqual({ kind: "modulate", input: { kind: "texture", samplerIndex: 0 }, colourSourceIndex: 0 });
  });

  it("modulates alpha by the TFACTOR alpha whatever AlphaBlend says, as ALPHAOP is MODULATE in every captured case", () => {
    expect(new Set(stageCases.map(row => row.D3DTSS_ALPHAOP.name))).toEqual(new Set(["D3DTOP_MODULATE"]));
    const plan = compiled("Synthetic.Modifier", [colourModifier("Synthetic.Modifier", "Synthetic.Texture", "00000080", false)]);
    expect(evaluateColourExpression(plan.expression, { samplerTexels: [[1, 1, 1, 0.5]], colourSourceValues: [[1, 1, 1, 0.25]], usesDiffuseAlpha: true })[3])
      .toBe(0.125);
    expect(buildFragmentChain(plan, "unlit", null).fragmentSource).toContain("ue2Value0.a * ue2Colour0.a");
  });

  it("doubles the stage under a non-ColorModifier BSP root with the D3DDrv 0x1011c578 image default and keeps 1x under a ColorModifier root", () => {
    const doubledCase = stageCases.find(row => row.currentStateModulate2X === 1)!, singleCase = stageCases.find(row => row.currentStateModulate2X === 0)!;
    expect([doubledCase.D3DTSS_COLOROP.value, doubledCase.globalDAT_1011c578]).toEqual([fixtures.modulate2xImageDefault.value, fixtures.modulate2xImageDefault.value]);
    expect(LIGHTING_CONSTANTS.globalModulationModulate2xScale.runtimeDefault).toBe(2);
    const underFinalBlend = compiled("Synthetic.Blend", [finalBlend("Synthetic.Blend", "Synthetic.Modifier"),
      colourModifier("Synthetic.Modifier", "Synthetic.Texture", "55667788", false)]);
    expect(bspColourModifierStage(underFinalBlend, "modulate2x")).toEqual({ modulation: "modulate2x", sunZoneAmbient: false });
    expect(statementWith(buildFragmentChain(underFinalBlend, "unlit", bspColourModifierStage(underFinalBlend, "modulate2x")).fragmentSource, "ue2Colour0"))
      .toContain("* ue2Colour0.rgb * 2.0");
    expect(singleCase.D3DTSS_COLOROP.value).not.toBe(doubledCase.D3DTSS_COLOROP.value);
    const colourModifierRoot = compiled("Synthetic.Modifier", [colourModifier("Synthetic.Modifier", "Synthetic.Texture", "55667788", false)]);
    expect(statementWith(buildFragmentChain(colourModifierRoot, "unlit", bspColourModifierStage(colourModifierRoot, "modulate")).fragmentSource, "ue2Colour0"))
      .toContain("* ue2Colour0.rgb * 1.0,");
  });

  it("adds the sun-zone BSPAmbient stage after the lightmap only for a root chain without a ColorModifier", () => {
    const texture = compiled("Synthetic.Texture", []);
    const stage = bspColourModifierStage(texture, "modulate2x");
    expect(stage.sunZoneAmbient).toBe(true);
    const source = buildFragmentChain(texture, "lightmap-modulate2x", stage).fragmentSource;
    expect(source).toContain("uniform vec4 ue2BspAmbient;");
    expect(source).toContain("varying float ue2SunAffectWeight;");
    expect(source).toMatch(/clamp\(ue2Value0\.rgb \* 2\.0 \* texture2D\(ue2Lightmap, [^;]*\.rgb, 0\.0, 1\.0\) \* mix\(vec3\(1\.0\), ue2BspAmbient\.rgb \* 2\.0, ue2SunAffectWeight \* ue2BspAmbient\.a\)/);
    expect(buildFragmentChain(texture, "lightmap-modulate2x", null).fragmentSource).not.toContain("ue2BspAmbient");
  });
});
