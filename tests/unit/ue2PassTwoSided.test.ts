import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-cull-rm31-fixtures.json?raw";
import { blendFactorsForMaterial, passTwoSidedUnderOuterColourModifier, shaderTwoSidedGateUnnamedReason } from "../../src/materials/ue2/model/blendTable";
import { parseMaterialProgram, type MaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import {
  enumValue, field, nodeReference, programOf, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor, type FixtureProgramNode,
} from "../support/materialProgramFixture";

interface Fixtures { readonly materials: readonly { readonly material: string; readonly passTwoSided: number }[] }

const fixtures = JSON.parse(fixturesText) as Fixtures;
const stagedFolder = new URL("../fixtures/environment/skylevel-visibility/", import.meta.url);
const listedPrograms = (JSON.parse(readFileSync(new URL("material-programs.json", stagedFolder), "utf8")) as { materials: { root: string; program: string }[] }).materials;
const image = textureImageFor(swatchTexturePng());
const texture = (twoSided: boolean | null) => {
  const node = swatchTextureNode("Synthetic.Texture", image);
  return twoSided === null ? node : { ...node, fields: [...node.fields, field("bTwoSided", twoSided)] };
};
const colourModifier = (id: string, inner: string, renderTwoSided: boolean) =>
  reviewedNode(id, "Engine.ColorModifier", [field("Material", nodeReference(inner)), field("RenderTwoSided", renderTwoSided)]);
const finalBlend = (id: string, inner: string, twoSided: boolean) =>
  reviewedNode(id, "Engine.FinalBlend", [field("Material", nodeReference(inner)), field("FrameBufferBlending", enumValue(0, "FB_Overwrite")), field("TwoSided", twoSided)]);
const shader = (id: string, twoSided: boolean) =>
  reviewedNode(id, "Engine.Shader", [field("Diffuse", nodeReference("Synthetic.Texture")), field("OutputBlending", enumValue(0, "OB_Normal")), field("TwoSided", twoSided)]);
const program = (root: string, nodes: FixtureProgramNode[]): MaterialProgram => parseMaterialProgram(JSON.parse(JSON.stringify(programOf(root, nodes))));
const twoSidedOf = (material: MaterialProgram) => {
  const blend = blendFactorsForMaterial(material);
  if (blend.status !== "resolved") throw new Error(`${material.root} blend is ${blend.reason}`);
  return blend;
};

function stagedSkyProgram(root: string): MaterialProgram {
  const listed = listedPrograms.find(entry => entry.root.toLowerCase() === root.toLowerCase());
  if (listed === undefined) throw new Error(`the staged skylevel fixture holds no program for ${root}`);
  return parseMaterialProgram(JSON.parse(readFileSync(new URL(`material-programs/${listed.program}`, stagedFolder), "utf8")));
}

describe("pass TwoSided walk (RM-31)", () => {
  it.each(fixtures.materials.filter(row => row.material.includes(".Shaders.")).map(row => [row.material, row.passTwoSided] as const))(
    "gives the staged %s program the live pass TwoSided %i", (material, passTwoSided) => {
      expect(twoSidedOf(stagedSkyProgram(material)).twoSided).toBe(passTwoSided === 1);
    });

  it("overwrites an authored Shader TwoSided with the ColorModifier walk value, as SetShaderMaterial 0x1000cc7d moves it", () => {
    expect(twoSidedOf(program("Synthetic.Modifier", [colourModifier("Synthetic.Modifier", "Synthetic.Shader", false), shader("Synthetic.Shader", true),
      texture(null)])).twoSided).toBe(false);
  });

  it("takes a bare Shader TwoSided and names the unnamed +0x59c bit 0x10 gate", () => {
    expect(twoSidedOf(program("Synthetic.Shader", [shader("Synthetic.Shader", true), texture(null)]))).toMatchObject({ twoSided: true,
      twoSidedGap: shaderTwoSidedGateUnnamedReason });
  });

  it("lets an inner FinalBlend assign over an outer ColorModifier RenderTwoSided", () => {
    expect(twoSidedOf(program("Synthetic.Modifier", [colourModifier("Synthetic.Modifier", "Synthetic.FinalBlend", true),
      finalBlend("Synthetic.FinalBlend", "Synthetic.Texture", false), texture(null)])).twoSided).toBe(false);
  });

  it("ORs a ColorModifier under a FinalBlend root after the FinalBlend assigns", () => {
    expect(twoSidedOf(program("Synthetic.FinalBlend", [finalBlend("Synthetic.FinalBlend", "Synthetic.Modifier", false),
      colourModifier("Synthetic.Modifier", "Synthetic.Texture", true), texture(null)]))).toMatchObject({ source: "final-blend", twoSided: true });
  });

  it("keeps the FinalBlend walk value for a Shader under it", () => {
    expect(twoSidedOf(program("Synthetic.FinalBlend", [finalBlend("Synthetic.FinalBlend", "Synthetic.Shader", false), shader("Synthetic.Shader", true),
      texture(null)])).twoSided).toBe(false);
  });

  it("ORs a Texture bTwoSided into the walk value, as SetSimpleMaterial 0x1000d248 does", () => {
    expect(twoSidedOf(program("Synthetic.Modifier", [colourModifier("Synthetic.Modifier", "Synthetic.Texture", false), texture(true)])).twoSided).toBe(true);
  });

  it("wipes a Shader TwoSided under the outer BSP ColorModifier and keeps a Texture root bTwoSided as its RenderTwoSided", () => {
    expect(passTwoSidedUnderOuterColourModifier(program("Synthetic.Shader", [shader("Synthetic.Shader", true), texture(null)]))).toBe(false);
    expect(passTwoSidedUnderOuterColourModifier(program("Synthetic.Texture", [texture(true)]))).toBe(true);
    expect(passTwoSidedUnderOuterColourModifier(program("Synthetic.Texture", [texture(false)]))).toBe(false);
  });
});
