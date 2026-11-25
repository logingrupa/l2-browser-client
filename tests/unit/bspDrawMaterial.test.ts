import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { bspDrawNativeMaterialOf, createNativeMaterial, type BspDrawOptions } from "../../src/materials/ue2/babylon/material";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { programOf, swatchTextureNode, swatchTexturePng, textureImageFor } from "../support/materialProgramFixture";

const image = textureImageFor(swatchTexturePng());
const program = parseMaterialProgram(JSON.parse(JSON.stringify(programOf("Synthetic.Texture", [swatchTextureNode("Synthetic.Texture", image)]))));
const onePixel = { width: 1, height: 1, rgba: new Uint8Array(4) };
const loaded = { materialId: "synthetic-texture", program, plan: compileMaterialStagePlan(program), texturePixels: new Map([[image.sha256, onePixel]]),
  textureMipChains: new Map() };

describe("a BSP draw material", () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  const build = (bspDraw: BspDrawOptions) => createNativeMaterial(scene, loaded, { sessionSeed: 1, lighting: "unlit", bspDraw });
  const stage = { modulation: "modulate2x", sunZoneAmbient: true } as const;

  it.each([["clockwise", true, true], ["counter-clockwise", true, false], ["none", false, true]] as const)(
    "draws a %s cull with backFaceCulling %s and cullBackFaces %s in the right-handed scene", (cull, backFaceCulling, cullBackFaces) => {
      const native = build({ cull, colourModifierStage: stage });
      expect([native.material.backFaceCulling, native.material.cullBackFaces]).toEqual([backFaceCulling, cullBackFaces]);
      native.dispose();
    });

  it("switches the cull of the drawing scene and records the BSPAmbient it was given", () => {
    const native = build({ cull: "clockwise", colourModifierStage: stage });
    native.setDrawCull("counter-clockwise");
    native.setBspAmbient([120, 120, 120]);
    expect(native.material.cullBackFaces).toBe(false);
    expect(native.inspect().bspDraw).toEqual({ cull: "counter-clockwise", colourModifierStage: stage, ambientRgb: [120, 120, 120] });
    native.setBspAmbient(null);
    expect(native.inspect().bspDraw?.ambientRgb).toBeNull();
    native.dispose();
  });

  it("starts from the clockwise material TwoSided cull outside a BSP draw, takes a static mesh section cull and refuses BSPAmbient", () => {
    const native = createNativeMaterial(scene, loaded, { sessionSeed: 1, lighting: "unlit" });
    expect([native.material.backFaceCulling, native.material.cullBackFaces]).toEqual([true, true]);
    native.setDrawCull("none");
    expect(native.material.backFaceCulling).toBe(false);
    expect(() => native.setBspAmbient([1, 2, 3])).toThrow(/no sun-zone ambient stage/);
    expect(native.inspect().bspDraw).toBeNull();
    expect(bspDrawNativeMaterialOf(native.material)).toBeNull();
    native.dispose();
  });

  it("lets the Babylon material of a BSP draw lead back to the native controls that drew it", () => {
    const native = build({ cull: "clockwise", colourModifierStage: stage });
    expect(bspDrawNativeMaterialOf(native.material)).toBe(native);
    expect(bspDrawNativeMaterialOf(null)).toBeNull();
    native.dispose();
  });
});
