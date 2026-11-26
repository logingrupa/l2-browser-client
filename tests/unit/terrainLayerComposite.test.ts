import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { terrainQuadGridVertexStatements } from "../../src/materials/ue2/babylon/terrainLayerMaterial";
import { TERRAIN_LAYER_CONSTANTS } from "../../src/materials/ue2/model/constants/terrainLayerConstants";
import { terrainCompositeStep, terrainStoredBytesColour, type TerrainCompositeOperations } from "../../src/materials/ue2/model/terrainLayerCompositeStep";
import { countTerrainQuadClasses } from "../../src/materials/ue2/model/terrainQuadClasses";

interface AlphaFixture {
  readonly sector: number;
  readonly vertex: { readonly grid: readonly [number, number] };
  readonly layer: number;
  readonly pass: number | null;
  readonly drawn: boolean;
  readonly firstPass: boolean | null;
  readonly alphaWeight: { readonly pointMip0: number; readonly bilinearMip0: number; readonly firstPassBlendOverride: number | null };
}
interface GroupFixture { readonly object: string; readonly output: { readonly groups: readonly { readonly layerIndices: readonly number[]; readonly quadIndices: readonly number[] }[] } }
interface UvFixtures {
  readonly nativeAlphaFixtures: readonly { readonly grid: readonly [number, number]; readonly native: readonly [number, number] }[];
  readonly alphaEdgeFixtures: readonly { readonly coord: number; readonly dimension: number; readonly stretch: boolean; readonly result: number }[];
}

const fixtureFolder = resolve("tests/fixtures/terrain-layers-db13");
const fixtureBytes = (name: string) => readFileSync(resolve(fixtureFolder, name));
const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const fixtureSha256 = {
  "alpha-fixtures.json": "77d89df08795f597a9be36a955d33d9466a65d7d67a6be20efa8df53f879616c",
  "group-fixtures.json": "6e8126d98210a48e5d641b1e828b8303ed4953cfeb3151cb0f6993e687e282a3",
  "uv-fixtures.json": "4296ab1ded37d0b3dbc14270f0ff3b65be31c8b29d188684f2a90f275110eaeb",
} as const;
const readFixture = <Value>(name: keyof typeof fixtureSha256): Value => JSON.parse(fixtureBytes(name).toString("utf8")) as Value;
const sectorQuads = 16;
const tileQuads = 256;
const drawnLayersOf20_21 = [0, 1, 2, 3, 4, 5, 6, 7, 8];

function sectorQuadWords(group: GroupFixture): Uint16Array {
  const words = new Uint16Array(sectorQuads * sectorQuads);
  for (const sectorGroup of group.output.groups) for (const quad of sectorGroup.quadIndices) words[quad]! |= 1 << sectorGroup.layerIndices[0]!;
  return words;
}

const numberOperations: TerrainCompositeOperations<number> = {
  constant: value => value,
  layerBit: (quadBits, authoredIndex) => Math.floor(quadBits / 2 ** authoredIndex) % 2,
  add: (left, right) => left + right,
  subtract: (left, right) => left - right,
  multiply: (left, right) => left * right,
  divide: (numerator, denominator) => numerator / denominator,
  floor: Math.floor,
  maximum: Math.max,
  name: (_role, value) => value,
};

function compositeOf(word: number, chain: readonly number[], alphaOf: (layer: number) => number, colours: readonly number[] = chain.map(() => 0)) {
  let storedBytes = 0, based = 0;
  const weights = chain.map((layer, position) => {
    const step = terrainCompositeStep(numberOperations, { quadBits: word, authoredIndex: layer, maskAlpha: position === 0 ? null : alphaOf(layer),
      passColour: colours[position]!, storedBytes, based });
    storedBytes = step.storedBytes;
    based = step.based;
    return step.weight;
  });
  return { weights, storedBytes };
}

describe("terrain composite step shared with the GLSL emitter against the DB-13 fixtures", () => {
  it("pins the DB-13 fixture files it reads", () => {
    for (const [name, sha256] of Object.entries(fixtureSha256)) expect(sha256Of(fixtureBytes(name)), name).toBe(sha256);
  });

  const alphaFixtures = readFixture<{ fixtures: readonly AlphaFixture[] }>("alpha-fixtures.json").fixtures;
  const groups = readFixture<{ fixtures: readonly GroupFixture[] }>("group-fixtures.json").fixtures;
  const wordsBySector = new Map(groups.map(group => [Number(group.object.replace(/^.*TerrainSector/, "")), sectorQuadWords(group)]));

  it("draws each of the 27 fixture layers as native does: the first pass opaque, a later pass by its alpha where its quad bit is set", () => {
    expect(alphaFixtures).toHaveLength(27);
    for (const basis of ["pointMip0", "bilinearMip0"] as const) {
      for (const fixture of alphaFixtures) {
        const label = `sector ${fixture.sector} vertex ${fixture.vertex.grid.join(",")} layer ${fixture.layer} ${basis}`;
        const sectorWords = wordsBySector.get(fixture.sector)!;
        const localQuad = (fixture.vertex.grid[1] % sectorQuads) * sectorQuads + fixture.vertex.grid[0] % sectorQuads;
        const word = sectorWords[localQuad]!;
        const alphaAtVertex = (layer: number) => alphaFixtures.find(other => other.sector === fixture.sector && other.layer === layer
          && other.vertex.grid.join() === fixture.vertex.grid.join())!.alphaWeight[basis];
        const weight = compositeOf(word, drawnLayersOf20_21, alphaAtVertex).weights[fixture.layer]!;
        const bitSet = (word & (1 << fixture.layer)) !== 0;
        expect(sectorWords.some(sectorWord => (sectorWord & (1 << fixture.layer)) !== 0), label).toBe(fixture.drawn);
        if (fixture.firstPass === true) {
          expect(sectorWords.every(sectorWord => (sectorWord & -sectorWord) === 1 << fixture.layer), label).toBe(true);
          expect([weight, fixture.alphaWeight.firstPassBlendOverride], label).toEqual([1, 1]);
        } else {
          expect(weight, label).toBe(bitSet ? fixture.alphaWeight[basis] : 0);
          if (fixture.drawn && !bitSet) expect(fixture.alphaWeight[basis], `${label} the quad gate hides only an alpha 0 sample here`).toBe(0);
        }
      }
    }
  });

  it("over-blends each pass onto the stored byte of the one before, without normalisation", () => {
    expect(compositeOf(0b1111, [0, 1, 2, 3], layer => [1, 0.25, 0.5, 0.75][layer]!, [0.2, 0.4, 0.6, 0.8]).storedBytes).toBe(180);
  });

  it("takes the lowest set bit as the opaque base, so a quad without its authored layer 0 bit draws its next layer opaque and never black", () => {
    const gapped = compositeOf(0b1010, [0, 1, 2, 3], () => 0.25, [0, 0.5, 0.9, 1]);
    expect(gapped.weights).toEqual([0, 1, 0, 0.25]);
    expect(gapped.storedBytes).toBe(159);
    expect(compositeOf(0b0001, [0, 1], () => 1).weights).toEqual([1, 0]);
  });

  it("classes every quad of the two fixture sectors as a native base", () => {
    const sectorWords = [...wordsBySector.values()];
    for (const words of sectorWords) {
      expect(countTerrainQuadClasses({ drawn: words, unresolved: new Uint16Array(words.length) }, 0x1ff))
        .toEqual({ drawnBase: 256, undecidedBase: 0, baseAfterUnconvertedLayer: 0, withoutConvertedLayer: 0, drawnOnUndecidedUnion: 0 });
    }
  });
});

type ByteTriple = readonly [number, number, number];
type ByteQuadruple = readonly [number, number, number, number];
interface Rm46PixelExample {
  readonly xy: readonly [number, number];
  readonly pass1SourceRGBA8: ByteQuadruple;
  readonly pass1BeforeRGB: ByteTriple;
  readonly pass1AfterRGB: ByteTriple;
  readonly pass2SourceRGBA8: ByteQuadruple;
  readonly pass2BeforeRGB: ByteTriple;
  readonly truncateRGB: ByteTriple;
  readonly pass2AfterRGB: ByteTriple;
  readonly pass2OverBlackRGB: ByteTriple;
  readonly pass2OverWhiteRGB: ByteTriple;
  readonly pass1FloatRGBAWords: readonly string[];
  readonly pass2FloatRGBAWords: readonly string[];
}
interface Rm46Pixels {
  readonly stats: { readonly validPixels: number; readonly continuityFailures: number; readonly channelMatches: { readonly nearest: ByteTriple; readonly truncate: ByteTriple } };
  readonly sourceCalibration: readonly { readonly floatScaleNearestMismatchesRGBA: ByteQuadruple; readonly empirical12BitConversionMismatchesRGBA: ByteQuadruple }[];
  readonly examples: readonly Rm46PixelExample[];
}

const rm46PixelsBytes = readFileSync(resolve("tests/fixtures/terrain-blend-rounding-rm46/pixels.json"));
const rm46PixelsSha256 = "77d3cc1a96f07683776cd978921f6ba8e7b23120fbadcae36e5ceb98266cb457";
const rm46Pixels = JSON.parse(rm46PixelsBytes.toString("utf8")) as Rm46Pixels;
const rgbChannels = [0, 1, 2] as const;
const alphaChannel = 3;
const byteMaximum = 255;
const float32OfWord = (word: string) => new Float32Array(new Uint32Array([Number.parseInt(word, 16)]).buffer)[0]!;

function rm46PassesOf(example: Rm46PixelExample, channel: number, pass2Destination: number) {
  const pass1 = terrainCompositeStep(numberOperations, { quadBits: 0b11, authoredIndex: 0, maskAlpha: null,
    passColour: float32OfWord(example.pass1FloatRGBAWords[channel]!), storedBytes: example.pass1BeforeRGB[channel]!, based: 0 });
  const pass2 = terrainCompositeStep(numberOperations, { quadBits: 0b11, authoredIndex: 1, maskAlpha: float32OfWord(example.pass2FloatRGBAWords[alphaChannel]!),
    passColour: float32OfWord(example.pass2FloatRGBAWords[channel]!), storedBytes: pass2Destination, based: pass1.based });
  return { pass1, pass2 };
}

describe("terrain pass store against the RM-46 RTX 4090 pixels", () => {
  it("pins the RM-46 pixels.json of manifest 80b8ff4b", () => {
    expect(sha256Of(rm46PixelsBytes)).toBe(rm46PixelsSha256);
    expect(rm46Pixels.examples).toHaveLength(6);
  });

  it("turns every fixed-function output float into its measured source and alpha byte, the conversion RM-46 calibrated on both passes", () => {
    for (const calibration of rm46Pixels.sourceCalibration) {
      expect(calibration.empirical12BitConversionMismatchesRGBA).toEqual([0, 0, 0, 0]);
      expect(calibration.floatScaleNearestMismatchesRGBA.some(mismatches => mismatches > 0)).toBe(true);
    }
    for (const example of rm46Pixels.examples) {
      for (const channel of rgbChannels) {
        const { pass1, pass2 } = rm46PassesOf(example, channel, example.pass2BeforeRGB[channel]);
        const label = `${example.xy.join(",")} channel ${channel}`;
        expect([pass1.sourceBytes, pass1.weightByte], label).toEqual([example.pass1SourceRGBA8[channel], example.pass1SourceRGBA8[alphaChannel]]);
        expect([pass2.sourceBytes, pass2.weightByte], label).toEqual([example.pass2SourceRGBA8[channel], example.pass2SourceRGBA8[alphaChannel]]);
      }
    }
  });

  it("stores the first pass source and rounds each later pass to nearest, matching every measured channel and the over black and over white controls", () => {
    expect(rm46Pixels.stats.continuityFailures).toBe(0);
    expect(rm46Pixels.stats.channelMatches.nearest).toEqual(rgbChannels.map(() => rm46Pixels.stats.validPixels));
    let reproducedChannels = 0;
    for (const example of rm46Pixels.examples) {
      for (const channel of rgbChannels) {
        const label = `${example.xy.join(",")} channel ${channel}`;
        const { pass1, pass2 } = rm46PassesOf(example, channel, example.pass2BeforeRGB[channel]);
        expect(pass1.storedBytes, label).toBe(example.pass1AfterRGB[channel]);
        expect(example.pass2BeforeRGB[channel], label).toBe(pass1.storedBytes);
        expect(pass2.storedBytes, label).toBe(example.pass2AfterRGB[channel]);
        expect(rm46PassesOf(example, channel, 0).pass2.storedBytes, `${label} over black`).toBe(example.pass2OverBlackRGB[channel]);
        expect(rm46PassesOf(example, channel, byteMaximum).pass2.storedBytes, `${label} over white`).toBe(example.pass2OverWhiteRGB[channel]);
        reproducedChannels++;
      }
    }
    expect(reproducedChannels).toBe(18);
  });

  it("would miss the measured bytes if each later pass truncated into 8 bits", () => {
    expect(rm46Pixels.stats.channelMatches.truncate.reduce((sum, matches) => sum + matches, 0)).toBe(9978);
    const truncatedMisses = rm46Pixels.examples.flatMap(example => rgbChannels.filter(channel => {
      const alpha = example.pass2SourceRGBA8[alphaChannel];
      const truncated = Math.floor((example.pass2SourceRGBA8[channel] * alpha + example.pass2BeforeRGB[channel] * (byteMaximum - alpha)) / byteMaximum);
      expect(truncated, `${example.xy.join(",")} channel ${channel}`).toBe(example.truncateRGB[channel]);
      return truncated !== example.pass2AfterRGB[channel];
    }));
    expect(truncatedMisses).toHaveLength(14);
  });

  it("draws the stored bytes on the byte scale of the rule", () => {
    expect([0, 180, byteMaximum].map(storedBytes => terrainStoredBytesColour(numberOperations, storedBytes))).toEqual([0, 180 / byteMaximum, 1]);
  });
});

const float32 = Math.fround;
const float32Value = new Float32Array(1);
const float32Word = new Uint32Array(float32Value.buffer);
const beyondWgslDivisionErrorUlps = 3;

function float32ShiftedByUlps(value: number, ulps: number): number {
  float32Value[0] = value;
  float32Word[0] = float32Word[0]! + ulps;
  return float32Value[0]!;
}

function float32OperationsWithDivisionError(divisionErrorUlps: number): TerrainCompositeOperations<number> {
  return {
    ...numberOperations,
    add: (left, right) => float32(left + right),
    subtract: (left, right) => float32(left - right),
    multiply: (left, right) => float32(left * right),
    divide: (numerator, denominator) => float32ShiftedByUlps(float32(numerator / denominator), divisionErrorUlps),
  };
}

const conversionSteps = TERRAIN_LAYER_CONSTANTS.passStoreRounding.runtimeDefault.outputConversionSteps;
const outputOfByte: number[] = [];
for (let conversionStep = conversionSteps; conversionStep >= 0; conversionStep--) {
  const output = conversionStep / conversionSteps;
  outputOfByte[terrainCompositeStep(numberOperations, { quadBits: 0b1, authoredIndex: 0, maskAlpha: null, passColour: output, storedBytes: 0, based: 0 }).sourceBytes] = output;
}

describe("terrain pass store in GPU float32", () => {
  it("stores every reachable later pass numerator exactly even when each division is 3 ULP off, past the WGSL 2.5 ULP bound", () => {
    expect(outputOfByte.filter(output => output !== undefined)).toHaveLength(byteMaximum + 1);
    const misses: string[] = [];
    const numerators = new Set<number>();
    const alphaByteOne = 1;
    for (const divisionErrorUlps of [-beyondWgslDivisionErrorUlps, beyondWgslDivisionErrorUlps]) {
      const operations = float32OperationsWithDivisionError(divisionErrorUlps);
      for (let alphaByte = 0; alphaByte <= byteMaximum; alphaByte++) {
        const weightByte = terrainCompositeStep(operations, { quadBits: 0b11, authoredIndex: 1, maskAlpha: outputOfByte[alphaByte]!,
          passColour: 1, storedBytes: 0, based: 1 }).weightByte;
        if (weightByte !== alphaByte) misses.push(`alpha ${alphaByte} gave ${weightByte}`);
      }
      for (let sourceByte = 0; sourceByte <= byteMaximum; sourceByte++) {
        for (let destinationByte = 0; destinationByte <= byteMaximum; destinationByte++) {
          const step = terrainCompositeStep(operations, { quadBits: 0b11, authoredIndex: 1, maskAlpha: outputOfByte[alphaByteOne]!,
            passColour: outputOfByte[sourceByte]!, storedBytes: destinationByte, based: 1 });
          const numerator = sourceByte * alphaByteOne + destinationByte * (byteMaximum - alphaByteOne);
          numerators.add(numerator);
          const measuredRule = Math.floor((numerator + 127) / byteMaximum);
          if (step.sourceBytes !== sourceByte || step.storedBytes !== measuredRule) misses.push(`${divisionErrorUlps} ULP ${sourceByte} over ${destinationByte}`);
        }
      }
    }
    expect(misses).toEqual([]);
    expect(numerators.size).toBe(byteMaximum * byteMaximum + 1);
  });

  it("keeps a later pass weight equal to its float32 mask alpha, so a 12-bit step boundary cannot move", () => {
    const belowNinthStep = float32(9 / conversionSteps - 2 ** -32);
    expect(belowNinthStep).toBeLessThan(9 / conversionSteps);
    const step = terrainCompositeStep(float32OperationsWithDivisionError(0), { quadBits: 0b11, authoredIndex: 1, maskAlpha: belowNinthStep,
      passColour: 1, storedBytes: 0, based: 1 });
    expect([step.weight, step.weightByte, step.storedBytes]).toEqual([belowNinthStep, 0, 0]);
  });
});

function maskUvOfGrid(grid: number, dimension: number, stretch: boolean): number {
  const { stretchStartGrid, stretchDivisor } = TERRAIN_LAYER_CONSTANTS.maskUv.runtimeDefault;
  return float32((grid + 0.5) / dimension - (stretch ? Math.max(grid - stretchStartGrid, 0) / stretchDivisor : 0));
}

function quadGridOfMaskUv(uv: number, dimension: number): number {
  const { stretchStartGrid, stretchDivisor } = TERRAIN_LAYER_CONSTANTS.maskUv.runtimeDefault;
  const direct = float32(float32(uv * dimension) - 0.5);
  const stretched = float32(float32(float32(uv - float32(0.5 / dimension)) - float32(stretchStartGrid / stretchDivisor))
    / float32(float32(1 / dimension) - float32(1 / stretchDivisor)));
  return Math.floor(float32((direct >= stretchStartGrid + 0.5 ? stretched : direct) + 0.5));
}

describe("terrain quad grid from the seamless mask UV", () => {
  it("recovers every grid line 0 to 256 exactly in float32 from the stretched mask UV", () => {
    for (let grid = 0; grid <= tileQuads; grid++) expect(quadGridOfMaskUv(maskUvOfGrid(grid, tileQuads, true), tileQuads), `grid ${grid}`).toBe(grid);
  });

  it("recovers the grid of every DB-13 native mask UV and stretched edge fixture", () => {
    const uv = readFixture<UvFixtures>("uv-fixtures.json");
    for (const fixture of uv.nativeAlphaFixtures) {
      expect(fixture.native.map(value => quadGridOfMaskUv(value, tileQuads)), `grid ${fixture.grid.join(",")}`).toEqual([...fixture.grid]);
    }
    const stretchedEdges = uv.alphaEdgeFixtures.filter(fixture => fixture.stretch && fixture.dimension === tileQuads);
    expect(stretchedEdges.length).toBeGreaterThan(0);
    for (const fixture of stretchedEdges) {
      expect(maskUvOfGrid(fixture.coord, fixture.dimension, true), `coord ${fixture.coord}`).toBe(fixture.result);
      expect(quadGridOfMaskUv(fixture.result, fixture.dimension), `coord ${fixture.coord}`).toBe(fixture.coord);
    }
  });

  it("is the expression the terrain vertex shader runs", () => {
    expect(terrainQuadGridVertexStatements([256, 256])).toEqual([
      "  vec2 ue2TerrainDirectGrid = uv * vec2(256.0, 256.0) - 0.5;",
      "  vec2 ue2TerrainStretchedGrid = (uv - 0.5 / vec2(256.0, 256.0) - 240.0 / 4096.0) / (1.0 / vec2(256.0, 256.0) - 1.0 / 4096.0);",
      "  ue2TerrainQuadGrid = floor(mix(ue2TerrainDirectGrid, ue2TerrainStretchedGrid, step(vec2(240.5), ue2TerrainDirectGrid)) + 0.5);",
    ]);
  });
});
