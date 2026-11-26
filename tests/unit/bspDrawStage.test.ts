import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-sun-pass-rm33-fixtures.json?raw";
import { bspGlobalModulationOperation } from "../../src/environment/model/nativeDrawLightingStates";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { bspStageColourOperation, bspStageEligibility } from "../../src/scene/world/lighting/bspDrawStage";
import {
  enumValue, field, nodeReference, programOf, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor,
} from "../support/materialProgramFixture";

const { shaderFlagBits } = JSON.parse(fixturesText) as { readonly shaderFlagBits: readonly { readonly field: string; readonly mask: number }[] };
const image = textureImageFor(swatchTexturePng());

function shaderRoot(modulateStaticLighting2x: boolean): LoadedNativeMaterial {
  const program = parseMaterialProgram(JSON.parse(JSON.stringify(programOf("Synthetic.Shader", [reviewedNode("Synthetic.Shader", "Engine.Shader", [
    field("Diffuse", nodeReference("Synthetic.Texture")), field("OutputBlending", enumValue(0, "OB_Normal")),
    field("ModulateStaticLighting2X", modulateStaticLighting2x)]), swatchTextureNode("Synthetic.Texture", image)]))));
  return { materialId: "Synthetic.Shader", program, plan: compileMaterialStagePlan(program), texturePixels: new Map(), textureMipChains: new Map() };
}

describe("BSP lightmap and ColorModifier stage gate (RM-33 Current+0x1a4)", () => {
  it.each([false, true])("draws a Shader root lightmap at MODULATE2X whatever its ModulateStaticLighting2X bit is (%s)", modulateStaticLighting2x => {
    expect(shaderFlagBits.find(bit => bit.field === "ModulateStaticLighting2X")!.mask).toBe(0x04);
    const loaded = shaderRoot(modulateStaticLighting2x);
    if (loaded.plan.status !== "compiled") throw new Error("the Shader root did not compile");
    expect(bspStageColourOperation(loaded)).toEqual(bspGlobalModulationOperation);
    expect(bspStageEligibility(loaded, loaded.plan).modulation).toBe("modulate2x");
  });
});
