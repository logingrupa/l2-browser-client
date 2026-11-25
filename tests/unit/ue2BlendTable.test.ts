import { describe, expect, it } from "vitest";
import { blendFactorsForMaterial, blendFactorsForParticleDrawStyle } from "../../src/materials/ue2/model/blendTable";
import { MATERIAL_CONSTANT_TABLES } from "../../src/materials/ue2/model/constants/materialConstants";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { materialRequiresSorting } from "../../src/materials/ue2/model/materialRequiresSorting";
import type { ReferenceConstantStatus } from "../../src/shared/referenceConstant";
import {
  enumValue, field, nodeReference, programOf, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor, unportedNode, type FixtureProgramField,
  type FixtureProgramNode,
} from "../support/materialProgramFixture";

const image = textureImageFor(swatchTexturePng());
const sharedStatuses: readonly ReferenceConstantStatus[] = ["ue2-data", "unconfirmed", "confirmed-interlude", "corrected-interlude", "unknown"];

function finalBlend(ordinal: number, extra: FixtureProgramField[] = []) {
  return parseMaterialProgram(JSON.parse(JSON.stringify(programOf("Synthetic.FinalBlend", [
    reviewedNode("Synthetic.FinalBlend", "Engine.FinalBlend", [field("Material", nodeReference("Synthetic.Texture")), field("FrameBufferBlending", enumValue(ordinal, `FB_${ordinal}`)), ...extra]),
    swatchTextureNode("Synthetic.Texture", image),
  ]))));
}

function shader(ordinal: number, withOpacity = false) {
  return parseMaterialProgram(JSON.parse(JSON.stringify(programOf("Synthetic.Shader", [
    reviewedNode("Synthetic.Shader", "Engine.Shader", [field("Diffuse", nodeReference("Synthetic.Texture")),
      field("Opacity", withOpacity ? nodeReference("Synthetic.Texture") : null), field("OutputBlending", enumValue(ordinal, `OB_${ordinal}`))]),
    swatchTextureNode("Synthetic.Texture", image),
  ]))));
}

describe("FinalBlend rows", () => {
  it.each([
    [0, "one", "zero", "fog-colour", true],
    [1, "destination-colour", "source-colour", "neutral-grey", false],
    [2, "source-alpha", "inverse-source-alpha", "fog-colour", false],
    [3, "one", "inverse-source-alpha", "black", false],
    [4, "one", "inverse-source-colour", "black", false],
    [5, "zero", "inverse-source-colour", "black", false],
    [6, "source-alpha", "one", "black", false],
    [7, "zero", "one", "black", false],
    [8, "one", "one", "fog-colour", false],
  ])("FrameBufferBlending %i maps to %s, %s with fog family %s", (ordinal, source, destination, fogFamily, depthWrite) => {
    expect(blendFactorsForMaterial(finalBlend(ordinal))).toMatchObject({ status: "resolved", pair: { source, destination }, fogFamily, depthWrite, colourWrite: ordinal !== 7 });
  });

  it("names a FrameBufferBlending ordinal past FB_Add as unknown", () => {
    expect(blendFactorsForMaterial(finalBlend(9))).toMatchObject({ status: "diagnostic", reason: "material-blend-ordinal-unknown:FrameBufferBlending=9" });
  });

  it("lets an authored ZWrite override the depth rule and ZTest false disable depth testing", () => {
    expect(blendFactorsForMaterial(finalBlend(4, [field("ZWrite", true), field("ZTest", false)]))).toMatchObject({ depthWrite: true, depthTest: false });
  });
});

describe("Shader OutputBlending rows", () => {
  it.each([
    [0, "one", "zero", true, "blend.ob-pairs"],
    [1, "one", "zero", true, "blend.ob-pairs"],
    [2, "destination-colour", "source-colour", false, "blend.ob-pairs"],
    [3, "one", "one", false, "blend.ob-brighten-translucent"],
    [4, "zero", "one", false, "blend.ob-pairs"],
    [5, "one", "inverse-source-colour", false, "blend.ob-brighten-translucent"],
    [6, "zero", "inverse-source-colour", false, "blend.ob-pairs"],
  ])("OutputBlending %i maps to %s, %s", (ordinal, source, destination, depthWrite, constantId) => {
    const blend = blendFactorsForMaterial(shader(ordinal));
    expect(blend).toMatchObject({ status: "resolved", pair: { source, destination }, depthWrite });
    expect(blend.status === "resolved" && blend.constantIds).toContain(constantId);
  });

  it("blends OB_Normal with an Opacity input by source alpha and alpha-tests OB_Masked at 127", () => {
    expect(blendFactorsForMaterial(shader(0, true))).toMatchObject({ pair: { source: "source-alpha", destination: "inverse-source-alpha" }, depthWrite: false });
    expect(blendFactorsForMaterial(shader(1))).toMatchObject({ alphaTest: true, alphaReference: 127, depthWrite: true });
  });
});

describe("RequiresSorting of the section material (RM-37)", () => {
  const programOfNodes = (root: string, nodes: Parameters<typeof programOf>[1]) => parseMaterialProgram(JSON.parse(JSON.stringify(programOf(root, nodes))));
  const sortingOf = (program: ReturnType<typeof parseMaterialProgram>) => {
    const blend = blendFactorsForMaterial(program);
    if (blend.status !== "resolved") throw new Error(`${program.root} blend is ${blend.reason}`);
    return blend.requiresSorting;
  };

  it.each([[0, false, false], [0, true, true], [1, false, false], [1, true, false], [2, false, true], [3, false, true], [4, false, false], [4, true, false],
    [5, false, true], [6, false, true]] as const)(
    "sorts a bare Shader with OutputBlending %i and Opacity %s as %s, as UShader RequiresSorting 0x105de510 tests 2, 5, 6, 3 or 0 with Opacity", (ordinal, withOpacity, sorts) => {
      expect(sortingOf(shader(ordinal, withOpacity))).toBe(sorts);
    });

  it("sorts a bare Texture by bAlphaTexture, the bit 1 of +0x5c0 that UTexture RequiresSorting 0x10336040 returns", () => {
    const textureNode = (alphaTexture: boolean) => {
      const node = swatchTextureNode("Synthetic.Texture", image);
      return { ...node, fields: node.fields.map(entry => entry.field === "bAlphaTexture" ? field("bAlphaTexture", alphaTexture) : entry) };
    };
    expect([sortingOf(programOfNodes("Synthetic.Texture", [textureNode(false)])), sortingOf(programOfNodes("Synthetic.Texture", [textureNode(true)]))])
      .toEqual([false, true]);
    expect(MATERIAL_CONSTANT_TABLES.blend.textureSortingFlag).toMatchObject({ status: "unconfirmed", runtimeDefault: "bAlphaTexture" });
  });

});

describe("RequiresSorting of every material root class (RM-38 material-vtables.json 7a6a2231, verified-static-mesh-sort-inputs-rm38.md)", () => {
  const programOfNodes = (root: string, nodes: FixtureProgramNode[]) => parseMaterialProgram(JSON.parse(JSON.stringify(programOf(root, nodes))));
  const texture = swatchTextureNode("Synthetic.Texture", image);
  const sortingShader = reviewedNode("Synthetic.Shader", "Engine.Shader", [field("Diffuse", nodeReference("Synthetic.Texture")), field("OutputBlending", enumValue(3, "OB_3"))]);
  const modifierOver = (id: string, nodeClass: string, child: string | null) => reviewedNode(id, nodeClass, [field("Material", child === null ? null : nodeReference(child))]);
  const sortingOf = (root: string, nodes: FixtureProgramNode[]) => materialRequiresSorting(programOfNodes(root, nodes));

  it.each([[0, false], [1, true], [2, true], [3, true], [4, true], [5, true], [6, true], [7, false], [8, false]] as const)(
    "sorts a FinalBlend with FrameBufferBlending %i as %s from byte +0x57c of UFinalBlend RequiresSorting 0x105dff70, never asking its inner sorting Shader", (ordinal, sorts) => {
      const node = reviewedNode("Synthetic.FinalBlend", "Engine.FinalBlend", [field("Material", nodeReference("Synthetic.Shader")),
        field("FrameBufferBlending", enumValue(ordinal, `FB_${ordinal}`))]);
      expect(sortingOf("Synthetic.FinalBlend", [node, sortingShader, texture])).toBe(sorts);
      expect(sortingOf("Synthetic.FinalBlend", [{ ...node, fields: node.fields.map(entry => entry.field === "Material" ? field("Material", nodeReference("Synthetic.Texture")) : entry) },
        texture])).toBe(sorts);
    });

  it("draws an FB_Add FinalBlend through the blend table with RequiresSorting false", () => {
    const blend = blendFactorsForMaterial(finalBlend(8));
    expect(blend).toMatchObject({ status: "resolved", modeName: "FB_Add", requiresSorting: false });
    expect(MATERIAL_CONSTANT_TABLES.blend.finalBlendSortingFrameBufferBlendings).toMatchObject({ status: "confirmed-interlude", runtimeDefault: [1, 2, 3, 4, 5, 6] });
  });

  it("never sorts a Combiner, whose RequiresSorting 0x1034cc30 is xor eax,eax, even over sorting inputs", () => {
    const combiner = reviewedNode("Synthetic.Combiner", "Engine.Combiner", [field("Material1", nodeReference("Synthetic.Shader")),
      field("Material2", nodeReference("Synthetic.Shader")), field("Mask", nodeReference("Synthetic.Shader"))]);
    expect(sortingOf("Synthetic.Combiner", [combiner, sortingShader, texture])).toBe(false);
  });

  it.each(["Engine.ColorModifier", "Engine.TexPanner", "Engine.TexRotator", "Engine.TexOscillator", "Engine.TexScaler", "Engine.TexEnvMap", "Engine.TexCoordSource"])(
    "forwards a %s to its Material through UModifier RequiresSorting 0x10349520 and returns false for a null Material", nodeClass => {
      expect(sortingOf("Synthetic.Modifier", [modifierOver("Synthetic.Modifier", nodeClass, "Synthetic.Shader"), sortingShader, texture])).toBe(true);
      expect(sortingOf("Synthetic.Modifier", [modifierOver("Synthetic.Modifier", nodeClass, "Synthetic.Texture"), texture])).toBe(false);
      expect(sortingOf("Synthetic.Modifier", [modifierOver("Synthetic.Modifier", nodeClass, null)])).toBe(false);
    });

  it("forwards nested modifiers down to the first non-modifier root", () => {
    expect(sortingOf("Synthetic.Panner", [modifierOver("Synthetic.Panner", "Engine.TexPanner", "Synthetic.Colour"),
      modifierOver("Synthetic.Colour", "Engine.ColorModifier", "Synthetic.Shader"), sortingShader, texture])).toBe(true);
  });

  it("gives the section root unchanged under a Transient.ColorModifier0 wrapper and maps the bUseModify UL2ColorModifier singleton to the same forwarding body", () => {
    const wrapped = (root: string, nodes: FixtureProgramNode[]) => sortingOf("Transient.ColorModifier0", [modifierOver("Transient.ColorModifier0", "Engine.ColorModifier", root), ...nodes]);
    expect([wrapped("Synthetic.Shader", [sortingShader, texture]), wrapped("Synthetic.Texture", [texture])]).toEqual([true, false]);
    const rules = MATERIAL_CONSTANT_TABLES.blend.requiresSortingClassRules.runtimeDefault;
    expect([rules["Engine.L2ColorModifier"], rules["Engine.ColorModifier"]]).toEqual(["material-child", "material-child"]);
  });

  it("names the input unread for a MaterialSequence or MaterialSwitch, whose +0x578 PreSetMaterial or the active item rewrites at runtime, over a null serialized Material", () => {
    const sequenceItems = field("SequenceItems", [{ Material: nodeReference("Synthetic.Shader"), Time: 1 }]);
    const sequence = reviewedNode("Synthetic.Sequence", "Engine.MaterialSequence", [field("Material", null), sequenceItems]);
    expect(sortingOf("Synthetic.Sequence", [sequence, sortingShader, texture])).toBeNull();
    const rules = MATERIAL_CONSTANT_TABLES.blend.requiresSortingClassRules.runtimeDefault;
    expect([rules["Engine.MaterialSequence"], rules["Engine.MaterialSwitch"]]).toEqual(["runtime-material-child", "runtime-material-child"]);
  });

  it("returns false from the UMaterial default 0x10333470 for constant colours and the other rendered materials", () => {
    expect(sortingOf("Synthetic.Constant", [reviewedNode("Synthetic.Constant", "Engine.ConstantColor", [])])).toBe(false);
    expect(sortingOf("Synthetic.Fade", [reviewedNode("Synthetic.Fade", "Engine.FadeColor", [])])).toBe(false);
    expect(sortingOf("Synthetic.Vertex", [unportedNode("Synthetic.Vertex", "Engine.VertexColor")])).toBe(false);
  });

  it("covers all 40 reflected material classes and names an unread input for an unlisted class, an unported modifier or an external child", () => {
    const rules = MATERIAL_CONSTANT_TABLES.blend.requiresSortingClassRules.runtimeDefault;
    expect(Object.keys(rules)).toHaveLength(40);
    expect(Object.values(rules).filter(rule => rule === "material-child")).toHaveLength(15);
    expect(Object.values(rules).filter(rule => rule === "runtime-material-child")).toHaveLength(2);
    expect(sortingOf("Synthetic.Unknown", [unportedNode("Synthetic.Unknown", "Engine.HardwareShader")])).toBeNull();
    expect(sortingOf("Synthetic.Opacity", [unportedNode("Synthetic.Opacity", "Engine.OpacityModifier")])).toBeNull();
    expect(sortingOf("Synthetic.Modifier", [reviewedNode("Synthetic.Modifier", "Engine.ColorModifier", [field("Material", { externalObject: "Other.Shader" })])])).toBeNull();
  });
});

describe("particle draw style rows", () => {
  it.each([
    [0, "one", "zero"],
    [1, "source-alpha", "inverse-source-alpha"],
    [2, "destination-colour", "source-colour"],
    [4, "one", "inverse-source-alpha"],
    [5, "zero", "inverse-source-colour"],
  ])("draw style %i maps to %s, %s and keeps destination alpha", (drawStyle, source, destination) => {
    expect(blendFactorsForParticleDrawStyle(drawStyle)).toMatchObject({ pair: { source, destination }, alphaPair: { source: "zero", destination: "one" } });
  });

  it("draws PTDS 3 ONE, ONE and PTDS 6 ONE, INVSRCCOLOR from the D3DDrv pass setup with the emitter field identities left asserted", () => {
    expect(blendFactorsForParticleDrawStyle(3)).toMatchObject({ modeName: "PTDS_Translucent", pair: { source: "one", destination: "one" } });
    expect(blendFactorsForParticleDrawStyle(6)).toMatchObject({ modeName: "PTDS_Brighten", pair: { source: "one", destination: "inverse-source-colour" } });
    expect(MATERIAL_CONSTANT_TABLES.blend.particleDrawStylePairs).toMatchObject({ status: "confirmed-interlude",
      interludeEvidence: expect.stringMatching(/^D3DDrv\.dll 05622dde 0x100273d0 -> 0x10027acb .*asserted, not derived \(RM-8 open\)$/) });
    expect(MATERIAL_CONSTANT_TABLES.blend.particleDrawStylePairs.runtimeDefault).toBe(MATERIAL_CONSTANT_TABLES.blend.particleDrawStylePairs.value);
    expect(() => blendFactorsForParticleDrawStyle(7)).toThrow(RangeError);
  });
});

describe("material constants rows", () => {
  const rows = Object.values(MATERIAL_CONSTANT_TABLES).flatMap(table => Object.values(table));

  it("give every row an id, a provenance and a status from the shared vocabulary", () => {
    expect(rows.length).toBeGreaterThan(30);
    for (const row of rows) {
      expect(row.id).toMatch(/^[a-z]+(?:\.[a-z0-9-]+)+$/);
      expect(row.provenance.length).toBeGreaterThan(20);
      expect(sharedStatuses).toContain(row.status);
      expect(row).toHaveProperty("runtimeDefault");
    }
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
  });

  it("keep every other reference factor unconfirmed and cite NATIVE_FLAMES for the Interlude OB_Brighten and OB_Translucent pairs", () => {
    const blendRows = Object.values(MATERIAL_CONSTANT_TABLES.blend);
    const rowsWithOwnStatus = new Set(["blend.ob-brighten-translucent", "blend.enum-ordinals", "blend.non-blending-root", "blend.ptds-pairs", "blend.ob-normal-opacity",
      "blend.fb-pairs", "blend.shader-requires-sorting", "blend.final-blend-requires-sorting", "blend.requires-sorting-class-rules"]);
    for (const row of blendRows.filter(row => !rowsWithOwnStatus.has(row.id))) {
      expect(row.status).toBe("unconfirmed");
    }
    expect(MATERIAL_CONSTANT_TABLES.blend.outputBlendingInterludePairs.provenance).toContain("docs/NATIVE_FLAMES.md:9");
  });

  it("confirm the OB_Normal with Opacity pair from the DB-1 replay of D3DDrv.dll", () => {
    expect(MATERIAL_CONSTANT_TABLES.blend.normalWithOpacityPair).toMatchObject({
      status: "confirmed-interlude", interludeEvidence: expect.stringMatching(/^D3DDrv\.dll 05622dde .*DB-1 combiner-stage-semantics cb9b11ac, replayed 2026-11-15/),
    });
  });
});
