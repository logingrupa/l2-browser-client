import type { CompiledMaterialStagePlan, MaterialSampler, MaterialStagePlan } from "./stagePlan";

export type TerrainMaskChannel = "red" | "green" | "blue" | "alpha";

export interface TerrainTexturePixels {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array<ArrayBuffer>;
}

export interface TerrainAlphaMap {
  readonly pixels: TerrainTexturePixels;
  readonly clampU: boolean;
  readonly clampV: boolean;
}

export interface PackedTerrainMask {
  readonly pixels: TerrainTexturePixels;
  readonly clampU: boolean;
  readonly clampV: boolean;
}

export interface TerrainMaskChannelSource {
  readonly maskTexture: number;
  readonly channel: TerrainMaskChannel;
}

export interface TerrainQuadLayerWords {
  readonly width: number;
  readonly height: number;
  readonly words: Uint16Array;
}

export interface TerrainQuadBitsSources {
  readonly low: TerrainMaskChannelSource;
  readonly high: TerrainMaskChannelSource | null;
}

export interface TerrainMaskPacking {
  readonly maskTextures: readonly PackedTerrainMask[];
  readonly layerWeights: readonly TerrainMaskChannelSource[];
  readonly quadBits: TerrainQuadBitsSources;
}

interface MaskTextureUnderConstruction {
  readonly pixels: TerrainTexturePixels;
  readonly clampU: boolean;
  readonly clampV: boolean;
  used: number;
}

const packedChannels: readonly TerrainMaskChannel[] = ["red", "green", "blue", "alpha"];
const rgbaChannelCount = 4;
const alphaChannelOffset = 3;
const bitsPerByte = 8;
const lowByteMask = 0xff;
const firstHighByteLayerIndex = 8;

export const terrainLayerProgramNotSingleTextureReason = "terrain-layer-program-not-single-texture";
export const terrainLayerDiffuseTransparencyUnresolvedReason = "terrain-layer-diffuse-transparency-unresolved";

export function singleTextureSampler(plan: MaterialStagePlan): MaterialSampler | null {
  if (plan.status !== "compiled" || plan.expression.kind !== "texture" || plan.samplers.length !== 1 || plan.colourSources.length !== 0) return null;
  const sampler = plan.samplers[0]!;
  return sampler.frameImages.length === 1 && sampler.textureCoordinateModifiers.length === 0 ? sampler : null;
}

export function terrainLayerDiffuseIsTransparent(plan: CompiledMaterialStagePlan): boolean | null {
  return plan.blend.source === "texture" ? plan.blend.modeName !== "opaque" : null;
}

function terrainQuadBitsNeedHighByte(highestDrawnLayerIndex: number): boolean {
  return highestDrawnLayerIndex >= firstHighByteLayerIndex;
}

function emptyMaskTexture(width: number, height: number, clampU: boolean, clampV: boolean): MaskTextureUnderConstruction {
  return { pixels: { width, height, rgba: new Uint8Array(width * height * rgbaChannelCount) }, clampU, clampV, used: 0 };
}

function packAlphaMap(maskTextures: MaskTextureUnderConstruction[], alphaMap: TerrainAlphaMap): TerrainMaskChannelSource {
  const { width, height, rgba } = alphaMap.pixels;
  if (rgba.length !== width * height * rgbaChannelCount) throw new RangeError(`Terrain alpha map holds ${rgba.length} bytes, not ${width} x ${height} RGBA.`);
  let maskTexture = maskTextures.findIndex(mask => mask.used < packedChannels.length && mask.pixels.width === width && mask.pixels.height === height &&
    mask.clampU === alphaMap.clampU && mask.clampV === alphaMap.clampV);
  if (maskTexture < 0) maskTexture = maskTextures.push(emptyMaskTexture(width, height, alphaMap.clampU, alphaMap.clampV)) - 1;
  const target = maskTextures[maskTexture]!;
  const channelOffset = target.used++;
  for (let pixel = 0; pixel < width * height; pixel++) {
    target.pixels.rgba[pixel * rgbaChannelCount + channelOffset] = rgba[pixel * rgbaChannelCount + alphaChannelOffset]!;
  }
  return { maskTexture, channel: packedChannels[channelOffset]! };
}

function packQuadBitsByte(maskTextures: MaskTextureUnderConstruction[], quadLayerWords: TerrainQuadLayerWords, shift: number): TerrainMaskChannelSource {
  const { width, height, words } = quadLayerWords;
  let maskTexture = maskTextures.findIndex(mask => mask.used < packedChannels.length && mask.pixels.width >= width && mask.pixels.height >= height);
  if (maskTexture < 0) maskTexture = maskTextures.push(emptyMaskTexture(width, height, false, false)) - 1;
  const target = maskTextures[maskTexture]!;
  const channelOffset = target.used++;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      target.pixels.rgba[(y * target.pixels.width + x) * rgbaChannelCount + channelOffset] = (words[y * width + x]! >> shift) & lowByteMask;
    }
  }
  return { maskTexture, channel: packedChannels[channelOffset]! };
}

export function packTerrainMasks(alphaMaps: readonly TerrainAlphaMap[], quadLayerWords: TerrainQuadLayerWords, highestDrawnLayerIndex: number): TerrainMaskPacking {
  if (quadLayerWords.words.length !== quadLayerWords.width * quadLayerWords.height) {
    throw new RangeError(`Terrain quad layer words hold ${quadLayerWords.words.length} quads, not ${quadLayerWords.width} x ${quadLayerWords.height}.`);
  }
  const maskTextures: MaskTextureUnderConstruction[] = [];
  const layerWeights = alphaMaps.map(alphaMap => packAlphaMap(maskTextures, alphaMap));
  const low = packQuadBitsByte(maskTextures, quadLayerWords, 0);
  const high = terrainQuadBitsNeedHighByte(highestDrawnLayerIndex) ? packQuadBitsByte(maskTextures, quadLayerWords, bitsPerByte) : null;
  return { maskTextures: maskTextures.map(({ pixels, clampU, clampV }) => ({ pixels, clampU, clampV })), layerWeights, quadBits: { low, high } };
}

export function terrainLayerSamplerCount(layerCount: number, packing: TerrainMaskPacking): number {
  return layerCount + packing.maskTextures.length;
}
