import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { FixedFunctionActorLights } from "../../src/environment/model/fixedFunctionActorLighting";
import { createSkinningVertexShaderRegisters } from "../../src/environment/model/skinningVertexShaderRegisters";
import { fixedFunctionActorLightUniformNames } from "../../src/materials/ue2/babylon/fixedFunctionActorVertexLighting";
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

const darkLights: FixedFunctionActorLights = { committedSlots: Array<null>(8).fill(null), ambient: [0, 0, 0, 255] };
const fixedFunctionLighting: MaterialLighting = "actor-fixed-function-vertex-modulate2x";

describe("actor-fixed-function-vertex-modulate2x material (DB-26 null VS, D3D9 fixed-function lighting, MODULATE2X after, DB-11b view fog)", () => {
  let glslang: GlslangCompiler, twgsl: TwgslCompiler;
  beforeAll(async () => {
    glslang = await loadStagedCompiler<GlslangCompiler>("glslang");
    twgsl = await loadStagedCompiler<TwgslCompiler>("twgsl");
  });

  it("takes the fixed-function lights only when built for them, and refuses the skin registers", () => {
    expect(() => swatchMaterial("unlit").setActorFixedFunctionLights(darkLights)).toThrow("takes no fixed-function actor lights");
    expect(() => swatchMaterial("skinned-vertex-modulate2x").setActorFixedFunctionLights(darkLights)).toThrow("takes no fixed-function actor lights");
    const nativeMaterial = swatchMaterial(fixedFunctionLighting);
    expect(() => nativeMaterial.setSkinnedLighting(createSkinningVertexShaderRegisters())).toThrow("takes no skinned actor lighting");
    expect(() => nativeMaterial.setActorFixedFunctionLights(darkLights)).not.toThrow();
    expect(nativeMaterial.inspect().lighting).toBe(fixedFunctionLighting);
  });

  it("lights after skinning with inverse-transpose normals, every slot type, all three attenuation terms and the spot cone, then MODULATE2X and the view fog", () => {
    const shaderPath = swatchMaterial(fixedFunctionLighting).material.shaderPath as { vertexSource: string; fragmentSource: string };
    const vertex = shaderPath.vertexSource;
    expect(vertex).toContain(`uniform vec4 ${fixedFunctionActorLightUniformNames.diffuse}[8];`);
    expect(vertex.indexOf("#include<bonesVertex>")).toBeLessThan(vertex.indexOf("mat3 ue2FixedLinearColumns = mat3(ue2SourceFromWorld) * mat3(finalWorld);"));
    expect(vertex).toContain("vec3 ue2FixedNormalSum = ue2FixedDeterminantSign * (mat3(ue2FixedCofactor0, ue2FixedCofactor1, ue2FixedCofactor2) * normal);");
    expect(vertex).toContain("if (ue2FixedDistance > ue2FixedLightPositionRange[ue2FixedSlot].w) continue;");
    expect(vertex).toContain("ue2FixedAttenuation.z * ue2FixedDistance * ue2FixedDistance");
    expect(vertex).toContain("if (ue2FixedCone.w == 2.0) {");
    expect(vertex).toContain("if (ue2FixedCone.w != 3.0) {");
    expect(vertex).toContain(`ue2LitDiffuse = clamp(${fixedFunctionActorLightUniformNames.globalAmbient}.rgb + ue2FixedDiffuse, 0.0, 1.0);`);
    expect(vertex).not.toContain(skinnedLightUniformNames.sunDiffuse);
    expect(shaderPath.fragmentSource).toContain("* 2.0 * ue2LitDiffuse");
    expect(shaderPath.fragmentSource).toContain(fogUniformNames.range);
  });

  it("compiles the eight-slot fixed-function loop to WGSL through the staged glslang and twgsl, with and without four bone influences", () => {
    const shaderPath = swatchMaterial(fixedFunctionLighting).material.shaderPath as { vertexSource: string; fragmentSource: string };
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
