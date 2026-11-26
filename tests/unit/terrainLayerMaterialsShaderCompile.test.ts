import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { createTerrainLayerMaterial, createTerrainLayerTextures } from "../../src/materials/ue2/babylon/terrainLayerMaterial";
import type { TerrainLayerLighting } from "../../src/materials/ue2/babylon/terrainLayerLighting";
import { packTerrainMasks } from "../../src/materials/ue2/model/terrainLayers";
import { loadStagedCompiler, processForWebGPU, webgpuShaderVersion, type GlslangCompiler, type TwgslCompiler } from "../support/webgpuShaderCompile";

const grid = 256;
const alphaMap = (width: number) => ({ pixels: { width, height: width, rgba: new Uint8Array(width * width * 4).fill(128) }, clampU: false, clampV: false });
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

function terrainShaderSources(lighting: TerrainLayerLighting, alphaMapWidths: readonly number[], highestDrawnLayerIndex: number) {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const packing = packTerrainMasks(alphaMapWidths.map(alphaMap), { width: grid, height: grid, words: new Uint16Array(grid * grid).fill(0x0fff) },
    highestDrawnLayerIndex);
  const authoredIndices = [0, ...alphaMapWidths.map((_, position) => highestDrawnLayerIndex - alphaMapWidths.length + 1 + position)];
  const positions = authoredIndices.map((authoredIndex, position) => ({ authoredIndex, diffuseIsTransparent: position === 1,
    diffuse: RawTexture.CreateRGBATexture(new Uint8Array(16).fill(200), 2, 2, scene) }));
  const textures = createTerrainLayerTextures(scene, "compile", positions, packing, [grid, grid]);
  const rows = positions.map(() => ({ rowU: [1, 0, 0, 0] as const, rowV: [0, 1, 0, 0] as const }));
  const material = createTerrainLayerMaterial(scene, "compile", textures, rows, lighting);
  const shaderPath = material.material.shaderPath as { vertexSource: string; fragmentSource: string };
  return { packing, ...processForWebGPU(shaderPath.vertexSource, shaderPath.fragmentSource) };
}

describe("terrain layer shaders through the WebGPU GLSL route", () => {
  let glslang: GlslangCompiler, twgsl: TwgslCompiler;
  beforeAll(async () => {
    glslang = await loadStagedCompiler<GlslangCompiler>("glslang");
    twgsl = await loadStagedCompiler<TwgslCompiler>("twgsl");
  });

  const compiledWgsl = (code: string, stage: "vertex" | "fragment") => twgsl.convertSpirV2WGSL(glslang.compileGLSL(webgpuShaderVersion + code, stage));

  it("refuses a broken shader so a pass below means the terrain shaders compiled", () => {
    expect(() => glslang.compileGLSL(`${webgpuShaderVersion}void main() { undeclaredTerrainCall(); }`, "fragment")).toThrow(/GLSL compilation failed/);
  });

  for (const lighting of ["unlit", "vertex-diffuse-modulate2x"] as const) {
    it(`compiles the ${lighting} quad gated composite with the bits in spare mask channels to WGSL textureLoad at level 0 and keeps every pass store rounding statement`, () => {
      const sources = terrainShaderSources(lighting, [1024, 1024, 256], 11);
      expect(sources.packing.maskTextures).toHaveLength(2);
      const vertexWgsl = compiledWgsl(sources.vertexCode, "vertex"), fragmentWgsl = compiledWgsl(sources.fragmentCode, "fragment");
      expect(vertexWgsl).toContain("@vertex");
      expect(fragmentWgsl).toContain("@fragment");
      expect(fragmentWgsl.match(/textureLoad\([^;]*, 0i\)/g)).toHaveLength(1);
      expect(fragmentWgsl).toContain("textureSampleBias(");
      const drawnPositions = 4;
      expect(fragmentWgsl.match(/ue2TerrainSourceBytes\d = floor\([^;]* \* 4096\.0f\)\) \* 255\.0f\) \+ vec3<f32>\(2047\.0f[^;]*\/ vec3<f32>\(4096\.0f, 4096\.0f, 4096\.0f\)\)\);/g)).toHaveLength(drawnPositions);
      expect(fragmentWgsl.match(/ue2TerrainWeightByte\d = floor\(\(\(\(\(floor\(\([^;]* \* 4096\.0f\)\) \* 255\.0f\) \+ 2047\.0f\) \+ 0\.5f\) \/ 4096\.0f\)\);/g)).toHaveLength(drawnPositions);
      expect(fragmentWgsl.match(/ue2TerrainStoredBytes = floor\([^;]*\(255\.0f - [^;]*vec3<f32>\(127\.0f, 127\.0f, 127\.0f\)\) \+ vec3<f32>\(0\.5f, 0\.5f, 0\.5f\)\) \/ vec3<f32>\(255\.0f, 255\.0f, 255\.0f\)\)\);/g)).toHaveLength(drawnPositions);
      expect(fragmentWgsl.match(/ue2TerrainWeight\d = \([^;]* \+ \(1\.0f - [^;]*\)\)\);/g)).toHaveLength(drawnPositions - 1);
    });
  }

  it("compiles a composite whose bits need their own grid texture, fetched once per byte texture", () => {
    const sources = terrainShaderSources("unlit", [1024, 1024, 1024, 1024], 9);
    expect(sources.packing.maskTextures.map(mask => mask.pixels.width)).toEqual([1024, 256]);
    expect(compiledWgsl(sources.fragmentCode, "fragment").match(/textureLoad\(/g)).toHaveLength(1);
  });
});
