import { readFileSync } from "node:fs";
import type { BgraBytes } from "../../src/environment/model/nativeColourBytes";
import type { TerrainSectorLitVertices } from "../../src/environment/model/terrainStaticLight";
import type { TileLightActorRecord } from "../../src/scene/world/lighting/lightmapRebuildActors";
import { bytesFromHex, float32FromHex, type Float32Hex } from "./terrainSector20Fixture";
import type { TerrainSectorFixture } from "./hourlyLightingInputsFixture";

type LitVertexRow = readonly [vertex: number, positionHex: readonly Float32Hex[], normalHex: readonly Float32Hex[]];

export interface ShortMaskFixtureLight {
  readonly exportIndex: number;
  readonly object: string;
  readonly actorClass: string;
  readonly fields: readonly { readonly field: string; readonly provenance: string; readonly value: unknown }[];
}

export interface ShortMaskFixtureSector {
  readonly sectorIndex: number;
  readonly offset: readonly [number, number];
  readonly light: ShortMaskFixtureLight;
  readonly maskHex: string;
  readonly litVertexColumns: readonly string[];
  readonly litVertices: readonly LitVertexRow[];
}

export interface EdgeSectorColourFixture extends ShortMaskFixtureSector {
  readonly serializedBits: number;
  readonly hourF32Hex: Float32Hex;
  readonly levelBrightness: number;
  readonly terrainLightF32Hex: readonly Float32Hex[];
  readonly terrainAmbientBgraHex: string;
  readonly interpolatedIntensityHex: string;
  readonly dynamicLightColourF32Hex: readonly Float32Hex[];
  readonly worldRadiusF32Hex: Float32Hex;
  readonly setBitIntensities: readonly { readonly vertex: number; readonly intensityF32Hex: Float32Hex; readonly staticBgraHex: string }[];
  readonly nativeStaticBgraHex: readonly string[];
  readonly nativeFinalBgraHex: readonly string[];
}

export interface TerrainShortMaskSectorsFixture {
  readonly source: { readonly map: { readonly sha256: string }; readonly colours: { readonly commit: string; readonly file: string; readonly sha256: string } };
  readonly edgeSector: EdgeSectorColourFixture;
  readonly shortMaskSector: ShortMaskFixtureSector;
}

const fixtureFile = new URL("../fixtures/db21/terrain-21_14-short-mask-sectors.json", import.meta.url);

export function readTerrainShortMaskSectorsFixture(): TerrainShortMaskSectorsFixture {
  const document = JSON.parse(readFileSync(fixtureFile, "utf8")) as TerrainShortMaskSectorsFixture;
  for (const sector of [document.edgeSector, document.shortMaskSector]) {
    if (sector.litVertexColumns.join() !== "vertex,positionHex,normalHex") throw new Error(`Sector ${sector.sectorIndex} lit vertex columns are ${sector.litVertexColumns.join(", ")}.`);
  }
  return document;
}

export function bgraBytesFromHex(hex: string): BgraBytes {
  const [blue, green, red, alpha] = bytesFromHex(hex);
  return [blue!, green!, red!, alpha!];
}

export function shortMaskSectorLitVertices(sector: ShortMaskFixtureSector): TerrainSectorLitVertices {
  return {
    litVertices: Uint16Array.from(sector.litVertices.map(row => row[0])),
    positions: Float32Array.from(sector.litVertices.flatMap(row => row[1].map(float32FromHex))),
    normals: Float32Array.from(sector.litVertices.flatMap(row => row[2].map(float32FromHex))),
  };
}

export function shortMaskSectorFixture(sector: ShortMaskFixtureSector): TerrainSectorFixture {
  return { sectorIndex: sector.sectorIndex, lights: [{ light: sector.light.exportIndex, maskBytes: Array.from(bytesFromHex(sector.maskHex)) }],
    litRows: sector.litVertices.map(([vertex, positionHex, normalHex]) => ({ vertex, position: positionHex.map(float32FromHex), normal: normalHex.map(float32FromHex) })) };
}

export function shortMaskLightRecord(light: ShortMaskFixtureLight): TileLightActorRecord {
  return { exportIndex: light.exportIndex, object: light.object, actorClass: light.actorClass,
    fields: new Map(light.fields.map(field => [field.field, { provenance: field.provenance, value: field.value }])) };
}
