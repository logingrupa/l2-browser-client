import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createSkinningVertexShaderRegisters } from "../../src/environment/model/skinningVertexShaderRegisters";
import { fogUniformNames } from "../../src/materials/ue2/babylon/fragmentChain";
import { createNativeMaterial, type MaterialLighting } from "../../src/materials/ue2/babylon/material";
import { skinnedLightUniformNames } from "../../src/materials/ue2/babylon/skinnedVertexLighting";
import { loadedNativeMaterialOf } from "../support/loadedNativeMaterialFixture";
import { swatchTexturePng, syntheticSwatchProgram, textureImageFor } from "../support/materialProgramFixture";
import { loadStagedCompiler, processForWebGPU, webgpuShaderVersion, type GlslangCompiler, type TwgslCompiler } from "../support/webgpuShaderCompile";

const swatchImage = textureImageFor(swatchTexturePng());
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

function swatchMaterial(lighting: MaterialLighting) {
  const engine = new NullEngine(), scene = new Scene(engine);
  const nativeMaterial = createNativeMaterial(scene, loadedNativeMaterialOf("ab".repeat(32), syntheticSwatchProgram(swatchImage), swatchImage), { lighting });
  releases.push(() => { nativeMaterial.dispose(); scene.dispose(); engine.dispose(); });
  return nativeMaterial;
}

describe("skinned-vertex-modulate2x material (RM-49 FSkinningVertexShader d4bb0036, MODULATE2X after, DB-11b view fog)", () => {
  let glslang: GlslangCompiler, twgsl: TwgslCompiler;
  beforeAll(async () => {
    glslang = await loadStagedCompiler<GlslangCompiler>("glslang");
    twgsl = await loadStagedCompiler<TwgslCompiler>("twgsl");
  });

  it("refuses skinned lighting on an unlit material", () => {
    expect(() => swatchMaterial("unlit").setSkinnedLighting(createSkinningVertexShaderRegisters())).toThrow("takes no skinned actor lighting");
  });

  it("refuses the static mesh ambient and hardware sun on a skinned material", () => {
    const nativeMaterial = swatchMaterial("skinned-vertex-modulate2x");
    expect(() => nativeMaterial.setStaticMeshAmbient([0, 0, 0])).toThrow("takes no static mesh ambient");
    expect(() => nativeMaterial.setHardwareSun({ direction: [0, 0, 1], diffuse: [0, 0, 0] })).toThrow("takes no hardware sun");
  });

  it("runs the inclusive range test, the zero denominator select and the eight-slot loop after skinning, then MODULATE2X and the view fog", () => {
    const shaderPath = swatchMaterial("skinned-vertex-modulate2x").material.shaderPath as { vertexSource: string; fragmentSource: string };
    const vertex = shaderPath.vertexSource;
    expect(vertex).toContain(`uniform vec4 ${skinnedLightUniformNames.pointPositions}[8];`);
    expect(vertex.indexOf("#include<bonesVertex>")).toBeLessThan(vertex.indexOf("ue2SkinSourceNormalSum = mat3(ue2SourceFromWorld) * (mat3(finalWorld) * normal);"));
    expect(vertex).toContain("float ue2SkinOutOfRange = ue2SkinLightAttenuation[ue2SkinSlot].z < ue2SkinDistance ? 1.0 : 0.0;");
    expect(vertex).toContain("float ue2SkinDivisor = -ue2SkinAttenuationSquared >= ue2SkinAttenuationSquared ? 1.0 : ue2SkinAttenuation;");
    expect(vertex.indexOf("ue2SkinAmbient.xyz")).toBeGreaterThan(vertex.indexOf("for (int ue2SkinSlot = 0; ue2SkinSlot < 8; ue2SkinSlot++) {"));
    expect(shaderPath.fragmentSource).toContain("* 2.0 * ue2LitDiffuse");
    expect(shaderPath.fragmentSource).toContain(fogUniformNames.range);
  });

  it("takes the RM-51 zero direction at a skinned normal of squared length exactly 0 instead of normalize(0), so the vertex draws c253 only", () => {
    const vertex = (swatchMaterial("skinned-vertex-modulate2x").material.shaderPath as { vertexSource: string }).vertexSource;
    expect(vertex).toContain("vec3 ue2SkinSourceNormal = dot(ue2SkinSourceNormalSum, ue2SkinSourceNormalSum) == 0.0 ? vec3(0.0, 0.0, 0.0) : normalize(ue2SkinSourceNormalSum);");
    expect(vertex).not.toContain("normalize(mat3(");
  });

  it("compiles the uniform vec4[8] arrays and the light loop to WGSL through the staged glslang and twgsl, with and without four bone influences", () => {
    const shaderPath = swatchMaterial("skinned-vertex-modulate2x").material.shaderPath as { vertexSource: string; fragmentSource: string };
    for (const defines of [[], ["#define NUM_BONE_INFLUENCERS 4", "#define BonesPerMesh 15"]]) {
      const { vertexCode, fragmentCode } = processForWebGPU(shaderPath.vertexSource, shaderPath.fragmentSource, defines);
      const vertexWgsl = twgsl.convertSpirV2WGSL(glslang.compileGLSL(webgpuShaderVersion + vertexCode, "vertex"));
      const fragmentWgsl = twgsl.convertSpirV2WGSL(glslang.compileGLSL(webgpuShaderVersion + fragmentCode, "fragment"));
      expect(vertexWgsl).toMatch(/array<vec4<f32>, 8u?>/);
      expect(vertexWgsl).toContain("@vertex");
      expect(fragmentWgsl).toContain("@fragment");
    }
  });
});
