import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeMaterial, type NativeMaterial } from "../../src/materials/ue2/babylon/material";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { createStaticMeshDrawCullMaterials } from "../../src/scene/world/lighting/staticMeshDrawCullMaterials";
import { enumValue, field, nodeReference, programOf, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor } from "../support/materialProgramFixture";

const image = textureImageFor(swatchTexturePng());

describe("static mesh draw cull materials", () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  const bareShaderMaterial = (name: string, twoSided: boolean): NativeMaterial => {
    const program = parseMaterialProgram(JSON.parse(JSON.stringify(programOf(name, [reviewedNode(name, "Engine.Shader", [
      field("Diffuse", nodeReference("Synthetic.Texture")), field("OutputBlending", enumValue(0, "OB_Normal")), field("TwoSided", twoSided)]),
    swatchTextureNode("Synthetic.Texture", image)]))));
    return createNativeMaterial(scene, { materialId: name, program, plan: compileMaterialStagePlan(program),
      texturePixels: new Map([[image.sha256, { width: 4, height: 4, rgba: new Uint8Array(64).fill(255) }]]), textureMipChains: new Map() },
    { sessionSeed: 1, lighting: "unlit" });
  };
  const sidesOf = (nativeMaterial: NativeMaterial) => [nativeMaterial.material.backFaceCulling, nativeMaterial.material.cullBackFaces];

  it("follows a changed scene cull on one-sided materials only, and leaves TwoSided and inheriting materials drawing without culling", () => {
    const drawCulls = createStaticMeshDrawCullMaterials();
    const oneSided = bareShaderMaterial("Synthetic.OneSided", false), twoSided = bareShaderMaterial("Synthetic.TwoSided", true);
    const inheriting = bareShaderMaterial("Synthetic.Inheriting", false);
    drawCulls.bind(oneSided, false);
    drawCulls.bind(twoSided, false);
    drawCulls.bind(inheriting, true);
    expect([oneSided, twoSided, inheriting].map(sidesOf)).toEqual([[true, true], [false, true], [false, true]]);
    const setDrawCull = vi.spyOn(oneSided, "setDrawCull");
    drawCulls.followSceneCull("counter-clockwise");
    expect([oneSided, twoSided, inheriting].map(sidesOf)).toEqual([[true, false], [false, true], [false, true]]);
    drawCulls.followSceneCull(null);
    drawCulls.followSceneCull("counter-clockwise");
    expect(setDrawCull.mock.calls).toEqual([["counter-clockwise"]]);
    const boundAfterFlip = bareShaderMaterial("Synthetic.BoundAfterFlip", false);
    drawCulls.bind(boundAfterFlip, false);
    expect(sidesOf(boundAfterFlip)).toEqual([true, false]);
  });

  it("stops following the scene cull for materials bound before clear", () => {
    const drawCulls = createStaticMeshDrawCullMaterials();
    const oneSided = bareShaderMaterial("Synthetic.OneSided", false);
    drawCulls.bind(oneSided, false);
    drawCulls.clear();
    drawCulls.followSceneCull("counter-clockwise");
    expect(sidesOf(oneSided)).toEqual([true, true]);
  });
});
