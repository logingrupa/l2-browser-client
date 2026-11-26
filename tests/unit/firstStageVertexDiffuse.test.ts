import { describe, expect, it } from "vitest";
import { buildFragmentChain } from "../../src/materials/ue2/babylon/fragmentChain";
import { evaluateColourExpression } from "../../src/materials/ue2/model/combiner";
import { withFirstStageVertexDiffuse } from "../../src/materials/ue2/model/firstStageVertexDiffuse";
import type { ColourUnits } from "../../src/materials/ue2/model/materialFieldValues";
import type { ColourExpression, CompiledMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";

const texture = (samplerIndex: number): ColourExpression => ({ kind: "texture", samplerIndex });
const shaderOf = (selfIlluminated: boolean): Extract<ColourExpression, { kind: "shader" }> => ({
  kind: "shader", diffuse: texture(0), opacity: null, specular: null, specularityMask: null,
  selfIllumination: selfIlluminated ? texture(1) : null, selfIlluminationMask: selfIlluminated ? texture(2) : null,
});
const outerColourModifier = (input: ColourExpression): ColourExpression => ({ kind: "modulate", input, colourSourceIndex: 0 });
const diffuseTexel: ColourUnits = [0.8, 0.6, 0.4, 0.5];
const emissiveTexel: ColourUnits = [0.2, 0.3, 0.9, 0.9];
const maskTexel: ColourUnits = [0.1, 0.1, 0.1, 0.25];
const moonFadeAlpha = 128 / 255;

function placed(expression: ColourExpression): ColourExpression {
  const placement = withFirstStageVertexDiffuse(expression);
  if (placement.status !== "placed") throw new Error(placement.reason);
  return placement.expression;
}

function moonFrameResult(expression: ColourExpression): ColourUnits {
  return evaluateColourExpression(placed(expression), {
    samplerTexels: [diffuseTexel, emissiveTexel, maskTexel], colourSourceValues: [[1, 1, 1, moonFadeAlpha]], vertexDiffuse: [1, 1, 1, moonFadeAlpha], usesDiffuseAlpha: true,
  });
}

describe("first-stage vertex diffuse (DB-30 stageReplays, moon.material.diffuse)", () => {
  it("modulates a bare texture skin as the single MODULATE TEXTURE, DIFFUSE stage", () => {
    expect(placed(texture(0))).toEqual({ kind: "vertex-diffuse", input: texture(0) });
  });

  it("modulates the Shader Diffuse sample under the outer ColorModifier and leaves the emissive and mask samples alone", () => {
    expect(placed(outerColourModifier(shaderOf(true)))).toEqual(outerColourModifier({ ...shaderOf(true), diffuse: { kind: "vertex-diffuse", input: texture(0) } }));
  });

  it("refuses a first stage it cannot place", () => {
    expect(withFirstStageVertexDiffuse({ kind: "colour-source", colourSourceIndex: 0 })).toEqual({ status: "unported",
      reason: "material-first-stage-vertex-diffuse-unported:colour-source" });
  });

  it("applies the fade twice on the plain route: texture alpha * A/255 from the vertex, then * A/255 from the ColorModifier", () => {
    const result = moonFrameResult(outerColourModifier(shaderOf(false)));
    expect(result[3]).toBeCloseTo(diffuseTexel[3] * moonFadeAlpha * moonFadeAlpha, 12);
    expect(result.slice(0, 3)).toEqual(diffuseTexel.slice(0, 3));
  });

  it("drops the vertex alpha at the mask stage of the self-illumination route, leaving mask alpha * A/255", () => {
    const result = moonFrameResult(outerColourModifier(shaderOf(true)));
    expect(result[3]).toBeCloseTo(maskTexel[3] * moonFadeAlpha, 12);
    const blendedByMaskAlpha = [0, 1, 2].map(channel => diffuseTexel[channel]! + (emissiveTexel[channel]! - diffuseTexel[channel]!) * maskTexel[3]);
    result.slice(0, 3).forEach((channel, index) => expect(channel).toBeCloseTo(blendedByMaskAlpha[index]!, 12));
  });

  it("declares one vertex diffuse uniform and multiplies only the first-stage sample by it in the fragment chain", () => {
    const plan = { status: "compiled", root: "Synthetic.Moon", expression: placed(outerColourModifier(shaderOf(true))), samplers: [], colourSources: [],
      blend: { alphaTest: false, pair: { source: "source-alpha", destination: "one" } } } as unknown as CompiledMaterialStagePlan;
    const chain = buildFragmentChain(plan, "unlit", null);
    expect(chain.uniforms.filter(name => name === "ue2VertexDiffuse")).toHaveLength(1);
    expect(chain.fragmentSource).toContain("uniform vec4 ue2VertexDiffuse;");
    expect(chain.fragmentSource).toContain("vec4 ue2Value1 = ue2Value0 * ue2VertexDiffuse;");
    expect(chain.fragmentSource.match(/ue2VertexDiffuse/g)).toHaveLength(2);
  });
});
