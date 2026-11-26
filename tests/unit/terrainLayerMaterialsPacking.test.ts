import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Scene } from "@babylonjs/core/scene";
import { createFogUniformsBinding } from "../../src/materials/ue2/babylon/fogUniforms";
import { buildTerrainLayerFragmentChain } from "../../src/materials/ue2/babylon/fragmentChain";
import { createTerrainLayerMaterial, createTerrainLayerTextures } from "../../src/materials/ue2/babylon/terrainLayerMaterial";
import { TERRAIN_LAYER_CONSTANTS } from "../../src/materials/ue2/model/constants/terrainLayerConstants";
import { FOG_DISABLED, type FogState } from "../../src/materials/ue2/model/fog";
import { packTerrainMasks, terrainLayerSamplerCount, type TerrainMaskChannel, type TerrainMaskPacking } from "../../src/materials/ue2/model/terrainLayers";
import { sourcePositionToWorld } from "../../src/world/sourceFrame";

vi.mock("../../src/world/sourceFrame", async importOriginal => {
  const sourceFrame = await importOriginal<typeof import("../../src/world/sourceFrame")>();
  return { ...sourceFrame, sourcePositionToWorld: vi.fn(sourceFrame.sourcePositionToWorld) };
});

const grid = 256;
const channelOffset: Readonly<Record<TerrainMaskChannel, number>> = { red: 0, green: 1, blue: 2, alpha: 3 };
const alphaMap = (width: number, value = 0, clampU = false) =>
  ({ pixels: { width, height: width, rgba: new Uint8Array(width * width * 4).fill(value) }, clampU, clampV: false });
const words = (fill: (quad: number) => number) => ({ width: grid, height: grid, words: Uint16Array.from({ length: grid * grid }, (_, quad) => fill(quad)) });

function unormByteAsFloat32(byte: number): number {
  return Math.fround(byte / 255);
}

function decodedQuadWord(packing: TerrainMaskPacking, x: number, y: number): number {
  const byteAt = (source: { maskTexture: number; channel: TerrainMaskChannel }) => {
    const host = packing.maskTextures[source.maskTexture]!.pixels;
    return Math.floor(Math.fround(Math.fround(unormByteAsFloat32(host.rgba[(y * host.width + x) * 4 + channelOffset[source.channel]]!) * 255) + 0.5));
  };
  const { low, high } = packing.quadBits;
  return byteAt(low) + (high === null ? 0 : 256 * byteAt(high));
}

function expectLosslessRoundTrip(packing: TerrainMaskPacking, expected: Uint16Array): void {
  let mismatches = 0;
  for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) if (decodedQuadWord(packing, x, y) !== expected[y * grid + x]) mismatches += 1;
  expect(mismatches).toBe(0);
}

function fixtureTileWords(): Uint16Array {
  const tileWords = new Uint16Array(grid * grid);
  const groups = JSON.parse(readFileSync(resolve("tests/fixtures/terrain-layers-db13/group-fixtures.json"), "utf8")) as {
    fixtures: { object: string; output: { groups: { layerIndices: number[]; quadIndices: number[] }[] } }[] };
  for (const sector of groups.fixtures) {
    const sectorIndex = Number(sector.object.replace(/^.*TerrainSector/, "")), originX = (sectorIndex % 16) * 16, originY = Math.floor(sectorIndex / 16) * 16;
    for (const group of sector.output.groups) for (const quad of group.quadIndices) tileWords[(originY + Math.floor(quad / 16)) * grid + originX + quad % 16]! |= 1 << group.layerIndices[0]!;
  }
  return tileWords;
}

describe("terrain mask packing with the quad layer bits", () => {
  it("packs alpha maps four to an RGBA texture per size and clamp mode and names each layer's channel", () => {
    const packing = packTerrainMasks([alphaMap(4, 10), alphaMap(4, 20), alphaMap(2, 30), alphaMap(4, 40), alphaMap(4, 50, true)], words(() => 1), 4);
    expect(packing.layerWeights).toEqual([{ maskTexture: 0, channel: "red" }, { maskTexture: 0, channel: "green" }, { maskTexture: 1, channel: "red" },
      { maskTexture: 0, channel: "blue" }, { maskTexture: 2, channel: "red" }]);
    expect(Array.from(packing.maskTextures[0]!.pixels.rgba.subarray(0, 3))).toEqual([10, 20, 40]);
    expect(packing.maskTextures.map(mask => [mask.pixels.width, mask.clampU])).toEqual([[4, false], [2, false], [4, true], [256, false]]);
  });

  it("writes the low then the high byte of each quad word into spare channels of a mask at least the quad grid in size", () => {
    const packing = packTerrainMasks([alphaMap(1024, 7), alphaMap(1024, 9)], words(quad => quad === 3 * grid + 5 ? 0x1234 : 0), 11);
    expect(packing.quadBits).toEqual({ low: { maskTexture: 0, channel: "blue" }, high: { maskTexture: 0, channel: "alpha" } });
    const host = packing.maskTextures[0]!.pixels;
    expect(Array.from(host.rgba.subarray((3 * 1024 + 5) * 4, (3 * 1024 + 5) * 4 + 4))).toEqual([7, 9, 0x34, 0x12]);
    expect(host.rgba[(3 * 1024 + 300) * 4 + 2]).toBe(0);
    expect(packing.maskTextures).toHaveLength(1);
  });

  it("stores one byte when the highest drawn layer is below 8 and adds one grid texture when no host has a spare channel", () => {
    expect(packTerrainMasks([alphaMap(512)], words(quad => quad & 0xff), 7).quadBits).toEqual({ low: { maskTexture: 0, channel: "green" }, high: null });
    const full = packTerrainMasks([alphaMap(1024), alphaMap(1024), alphaMap(1024), alphaMap(1024)], words(() => 0x0201), 9);
    expect(full.maskTextures.map(mask => mask.pixels.width)).toEqual([1024, 256]);
    expect(full.quadBits).toEqual({ low: { maskTexture: 1, channel: "red" }, high: { maskTexture: 1, channel: "green" } });
    const small = packTerrainMasks([alphaMap(128)], words(() => 1), 3);
    expect(small.maskTextures.map(mask => mask.pixels.width)).toEqual([128, 256]);
    expect(small.quadBits.low).toEqual({ maskTexture: 1, channel: "red" });
  });

  it("keeps 20_17 (8 masks of 1024, 2 of 256 and one of its own size, layers to 11) at 16 samplers and 22_14 at 18", () => {
    const tile20_17 = packTerrainMasks([...Array.from({ length: 8 }, () => alphaMap(1024)), alphaMap(256), alphaMap(256), alphaMap(512)], words(() => 0), 11);
    expect(terrainLayerSamplerCount(12, tile20_17)).toBe(16);
    expect(tile20_17.quadBits).toEqual({ low: { maskTexture: 2, channel: "blue" }, high: { maskTexture: 2, channel: "alpha" } });
    const tile22_14 = packTerrainMasks([...Array.from({ length: 12 }, () => alphaMap(1024)), alphaMap(512)], words(() => 0), 13);
    expect(terrainLayerSamplerCount(14, tile22_14)).toBe(18);
  });

  it("round-trips all 65,536 uint16 quad words through rgba8unorm texelFetch decoding, hosted and on its own grid texture", () => {
    const everyWord = Uint16Array.from({ length: grid * grid }, (_, quad) => quad);
    expectLosslessRoundTrip(packTerrainMasks([alphaMap(1024)], { width: grid, height: grid, words: everyWord }, 15), everyWord);
    expectLosslessRoundTrip(packTerrainMasks([], { width: grid, height: grid, words: everyWord }, 15), everyWord);
  });

  it("round-trips the 20_21 quad words of the DB-13 sectors 113 and 136 at their tile positions", () => {
    const tileWords = fixtureTileWords();
    expect(tileWords.filter(word => word !== 0)).toHaveLength(512);
    expectLosslessRoundTrip(packTerrainMasks([alphaMap(1024), alphaMap(512), alphaMap(256)], { width: grid, height: grid, words: tileWords }, 8), tileWords);
  });
});

const weight = (maskTexture: number, channel: TerrainMaskChannel) => ({ maskTexture, channel });
const compositeOf = (diffuseIsTransparent = false) => ({
  positions: [{ authoredIndex: 1, weight: null, diffuseIsTransparent: false }, { authoredIndex: 3, weight: weight(0, "red"), diffuseIsTransparent },
    { authoredIndex: 9, weight: weight(0, "green"), diffuseIsTransparent: false }],
  maskTextureCount: 2, quadBits: { low: weight(0, "blue"), high: weight(1, "red"), gridVaryingName: "ue2TerrainQuadGrid" }, quadGridSize: [256, 256] as const,
});

describe("terrain quad gated fragment chain", () => {
  it("reads the quad word once per hosting texture with texelFetch at level 0 and never filters a bits channel", () => {
    const chain = buildTerrainLayerFragmentChain(compositeOf(), "unlit");
    expect(chain.fragmentSource).toContain("ivec2 ue2TerrainQuad = ivec2(clamp(floor(ue2TerrainQuadGrid), vec2(0.0), vec2(255.0, 255.0)));");
    expect(chain.fragmentSource).toContain("vec4 ue2TerrainQuadBitsTexel0 = texelFetch(ue2TerrainMask0, ue2TerrainQuad, 0);");
    expect(chain.fragmentSource).toContain("vec4 ue2TerrainQuadBitsTexel1 = texelFetch(ue2TerrainMask1, ue2TerrainQuad, 0);");
    expect(chain.fragmentSource).toContain("float ue2TerrainQuadBits = floor(ue2TerrainQuadBitsTexel0.b * 255.0 + 0.5) + 256.0 * floor(ue2TerrainQuadBitsTexel1.r * 255.0 + 0.5);");
    const filtered = [...chain.fragmentSource.matchAll(/texture2D\((ue2TerrainMask\d+), [^)]*\)\.([rgba])/g)].map(match => `${match[1]}.${match[2]}`);
    expect(filtered).toEqual(["ue2TerrainMask0.r", "ue2TerrainMask0.g"]);
    expect(chain.samplers).toEqual(["ue2TerrainLayer0", "ue2TerrainLayer1", "ue2TerrainLayer2", "ue2TerrainMask0", "ue2TerrainMask1"]);
  });

  it("draws the lowest drawn layer opaque, blends each later one by its mask where its authored bit is set into the stored bytes, and fogs once after blending", () => {
    const source = buildTerrainLayerFragmentChain(compositeOf(), "unlit").fragmentSource;
    expect(source).toContain("float ue2TerrainDrawn0 = mod(floor(ue2TerrainQuadBits / 2.0), 2.0);");
    expect(source).toContain("float ue2TerrainWeight0 = ue2TerrainDrawn0;");
    expect(source).toContain("float ue2TerrainDrawn2 = mod(floor(ue2TerrainQuadBits / 512.0), 2.0);");
    expect(source).toContain("float ue2TerrainWeight1 = ue2TerrainDrawn1 * (texture2D(ue2TerrainMask0, ue2TerrainMaskCoordinates, -0.5).r * ue2TerrainBased + (1.0 - ue2TerrainBased));");
    expect(source).toContain("vec3 ue2TerrainSourceBytes1 = floor(((floor(ue2TerrainDiffuse1.rgb * 4096.0) * 255.0 + 2047.0) + 0.5) / 4096.0);");
    expect(source).toContain("float ue2TerrainWeightByte1 = floor(((floor(ue2TerrainWeight1 * 4096.0) * 255.0 + 2047.0) + 0.5) / 4096.0);");
    expect(source).toContain("ue2TerrainStoredBytes = floor((((ue2TerrainSourceBytes1 * ue2TerrainWeightByte1 + ue2TerrainStoredBytes * (255.0 - ue2TerrainWeightByte1)) + 127.0) + 0.5) / 255.0);");
    expect(source).toContain("ue2TerrainBased = max(ue2TerrainBased, ue2TerrainDrawn1);");
    expect(source).not.toMatch(/discard/);
    expect(source.match(/ue2FogFactor = /g)).toHaveLength(1);
    expect(source).toContain("gl_FragColor = vec4(mix(clamp(ue2TerrainStoredBytes / 255.0, 0.0, 1.0), ue2FogColour.rgb, ue2FogFactor), clamp(1.0, 0.0, 1.0));");
  });

  it("samples every diffuse with the native LOD bias -0.5, multiplies a transparent diffuse alpha into its weight and lights each pass by MODULATE2X", () => {
    const source = buildTerrainLayerFragmentChain(compositeOf(true), "vertex-diffuse-modulate2x").fragmentSource;
    expect(source.match(/texture2D\(ue2TerrainLayer\d, [^;]*, -0\.5\);/g)).toHaveLength(3);
    expect(source).toContain("(texture2D(ue2TerrainMask0, ue2TerrainMaskCoordinates, -0.5).r * ue2TerrainDiffuse1.a * ue2TerrainBased + (1.0 - ue2TerrainBased))");
    expect(source).toContain("vec3 ue2TerrainSourceBytes2 = floor(((floor(clamp(ue2TerrainDiffuse2.rgb * 2.0 * ue2LitDiffuse, 0.0, 1.0) * 4096.0) * 255.0 + 2047.0) + 0.5) / 4096.0);");
  });
});

const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); vi.restoreAllMocks(); });

function nullScene(): Scene {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  return scene;
}

describe("terrain layer material DB-24 states", () => {
  it("names each DB-24 state on the fixed-function path and pins the RM-46 pass store rounding as measured on the RTX 4090 only", () => {
    expect(TERRAIN_LAYER_CONSTANTS.blendOperation).toMatchObject({ status: "confirmed-interlude", runtimeDefault: "add" });
    expect(TERRAIN_LAYER_CONSTANTS.layerSampler.value).toEqual({ address: "wrap", filter: "linear", anisotropy: 1, mipBias: -0.5, diffuseLevels: 9, alphaMapLevels: 1 });
    expect(TERRAIN_LAYER_CONSTANTS.layerSampler.runtimeDefault).toEqual({ filter: "linear", anisotropy: 1, mipBias: -0.5 });
    expect(TERRAIN_LAYER_CONSTANTS.depth.runtimeDefault).toEqual({ comparison: "less-equal", write: true });
    const passStoreRule = { unormByteMaximum: 255, outputConversionSteps: 4096, outputConversionBias: 2047, nearestStoreBias: 127 };
    expect(TERRAIN_LAYER_CONSTANTS.passStoreRounding).toMatchObject({ id: "terrain.pass-store-rounding", status: "confirmed-interlude", value: passStoreRule,
      runtimeDefault: passStoreRule, interludeEvidence: expect.stringContaining("measured on the RTX 4090 only") });
    expect(TERRAIN_LAYER_CONSTANTS.passStoreRounding.provenance).toContain("(S8 * A8 + D8 * (255 - A8) + 127) // 255 per channel (19,920 of 19,920 channels, truncation 9,978)");
    expect(TERRAIN_LAYER_CONSTANTS.passStoreRounding.provenance).toContain("NVIDIA Pascal (GTX 1060) is unmeasured");
    expect(TERRAIN_LAYER_CONSTANTS.useAlpha).toMatchObject({ status: "confirmed-interlude", runtimeDefault: "no effect" });
    for (const row of [TERRAIN_LAYER_CONSTANTS.blendOperation, TERRAIN_LAYER_CONSTANTS.layerSampler, TERRAIN_LAYER_CONSTANTS.depth]) {
      expect(row.provenance).toContain("fixed-function path");
    }
  });

  it("sets LESSEQUAL with depth write, single level masks at the DB-24 anisotropy 1 and leaves the shared textures to their owner", () => {
    const scene = nullScene();
    const packing = packTerrainMasks([alphaMap(256, 128)], words(() => 3), 1);
    const diffuse = RawTexture.CreateRGBATexture(new Uint8Array(16), 2, 2, scene);
    const positions = [{ authoredIndex: 0, diffuseIsTransparent: false, diffuse }, { authoredIndex: 1, diffuseIsTransparent: false, diffuse }];
    const textures = createTerrainLayerTextures(scene, "states", positions, packing, [grid, grid]);
    const rows = positions.map(() => ({ rowU: [1, 0, 0, 0] as const, rowV: [0, 1, 0, 0] as const }));
    const lit = createTerrainLayerMaterial(scene, "states", textures, rows, "vertex-diffuse-modulate2x");
    const unlit = createTerrainLayerMaterial(scene, "states", textures, rows, "unlit");
    expect([lit.material.depthFunction, lit.material.disableDepthWrite]).toEqual([Constants.LEQUAL, false]);
    expect(textures.masks.map(mask => [mask.getInternalTexture()!.generateMipMaps, mask.getInternalTexture()!.samplingMode, mask.anisotropicFilteringLevel, mask.wrapU]))
      .toEqual([[false, Texture.BILINEAR_SAMPLINGMODE, 1, Texture.WRAP_ADDRESSMODE]]);
    expect(lit.material.getActiveTextures()).toEqual(unlit.material.getActiveTextures());
    lit.dispose();
    expect(textures.masks[0]!.getInternalTexture()).not.toBeNull();
    unlit.dispose();
    textures.dispose();
    expect(textures.masks[0]!.getInternalTexture()).toBeNull();
  });
});

describe("terrain fog uniforms binding", () => {
  it("writes the fog uniforms only when the fog range or colour changes, reuses its two colours and builds no source position per bind", () => {
    const scene = nullScene();
    const material = createTerrainLayerMaterial(scene, "fog", createTerrainLayerTextures(scene, "fog", [{ authoredIndex: 0, diffuseIsTransparent: false,
      diffuse: RawTexture.CreateRGBATexture(new Uint8Array(16), 2, 2, scene) }], packTerrainMasks([], words(() => 1), 0), [grid, grid]),
      [{ rowU: [1, 0, 0, 0], rowV: [0, 1, 0, 0] }], "unlit").material;
    const setColour = vi.spyOn(material, "setColor4");
    vi.mocked(sourcePositionToWorld).mockClear();
    const binding = createFogUniformsBinding(material, "fog-colour");
    const fog: FogState = { enabled: true, source: "camera-zone", colour: [0.5, 0.25, 0.125], startSourceUnits: 100, endSourceUnits: 2000 };
    binding.bind(fog);
    expect(setColour).toHaveBeenCalledTimes(2);
    expect(setColour.mock.calls[0]![1]).toMatchObject({ r: 1, g: 20, b: 1, a: 0 });
    binding.bind({ ...fog, colour: [0.5, 0.25, 0.125] });
    expect(setColour).toHaveBeenCalledTimes(2);
    binding.bind(FOG_DISABLED);
    expect(setColour).toHaveBeenCalledTimes(4);
    expect(setColour.mock.calls[2]![1]).toBe(setColour.mock.calls[0]![1]);
    expect(sourcePositionToWorld).not.toHaveBeenCalled();
  });
});
