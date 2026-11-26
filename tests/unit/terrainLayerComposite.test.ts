import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { terrainQuadGridVertexStatements } from "../../src/materials/ue2/babylon/terrainLayerMaterial";
import { TERRAIN_LAYER_CONSTANTS } from "../../src/materials/ue2/model/constants/terrainLayerConstants";
import { terrainCompositeStep, type TerrainCompositeOperations } from "../../src/materials/ue2/model/terrainLayerCompositeStep";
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
  one: 1,
  layerBit: (quadBits, authoredIndex) => Math.floor(quadBits / 2 ** authoredIndex) % 2,
  multiply: (left, right) => left * right,
  mix: (from, to, amount) => from * (1 - amount) + to * amount,
  maximum: Math.max,
  name: (_role, value) => value,
};

function compositeOf(word: number, chain: readonly number[], alphaOf: (layer: number) => number, colours: readonly number[] = chain.map(() => 0)) {
  let colour = 0, based = 0;
  const weights = chain.map((layer, position) => {
    const step = terrainCompositeStep(numberOperations, { quadBits: word, authoredIndex: layer, maskAlpha: position === 0 ? null : alphaOf(layer), passColour: colours[position]!,
      colour, based });
    colour = step.colour;
    based = step.based;
    return step.weight;
  });
  return { weights, colour };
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

  it("over-blends without normalisation, so the composite equals the DB-13 expansion w0 = prod(1 - Ak), wi = Ai * prod(1 - Ak, k > i)", () => {
    const alphas = [1, 0.25, 0.5, 0.75], colours = [0.2, 0.4, 0.6, 0.8];
    const expansion = colours.reduce((sum, colour, layer) => sum + colour * (layer === 0 ? 1 : alphas[layer]!)
      * alphas.slice(layer + 1).reduce((product, alpha) => product * (1 - alpha), 1), 0);
    expect(compositeOf(0b1111, [0, 1, 2, 3], layer => alphas[layer]!, colours).colour).toBeCloseTo(expansion, 12);
  });

  it("takes the lowest set bit as the opaque base, so a quad without its authored layer 0 bit draws its next layer opaque and never black", () => {
    const gapped = compositeOf(0b1010, [0, 1, 2, 3], () => 0.25, [0, 0.5, 0.9, 1]);
    expect(gapped.weights).toEqual([0, 1, 0, 0.25]);
    expect(gapped.colour).toBeCloseTo(0.5 * 0.75 + 0.25, 12);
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

const float32 = Math.fround;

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
