import { readFileSync } from "node:fs";
import type { BgraBytes } from "../../src/environment/model/nativeColourBytes";

export type Float32Hex = string;

export interface TerrainSector20Light {
  readonly objectName: string;
  readonly exportIndex: number;
  readonly actorProperties: {
    readonly LightType: number;
    readonly LightEffect: number;
    readonly LightBrightness: number;
    readonly LightRadius: number;
    readonly LightHue: number;
    readonly LightSaturation: number;
    readonly bSunlightColor: boolean;
  };
  readonly locationHex: readonly Float32Hex[];
  readonly nativeDynamicLight: { readonly positionHex: readonly Float32Hex[]; readonly worldLightRadiusHex: Float32Hex; readonly colorFPlaneHex: readonly Float32Hex[] };
  readonly visibilityMaskHex: string;
  readonly setBitCount: number;
  readonly streamLitVertices: readonly number[];
}

export interface TerrainSector20SampleIntensity {
  readonly delta: readonly Float32Hex[];
  readonly distSq: Float32Hex;
  readonly dist: Float32Hex;
  readonly dot: Float32Hex;
  readonly r: Float32Hex;
  readonly poly: Float32Hex;
  readonly ndotl: Float32Hex;
  readonly intensity: Float32Hex;
}

export interface TerrainSector20StaticLightTerm {
  readonly objectName: string;
  readonly sampleIntensityHex: TerrainSector20SampleIntensity;
  readonly colourTimesIntensityHex: readonly Float32Hex[];
  readonly colourTimesIntensityTimesHalfHex: readonly Float32Hex[];
  readonly contributedBGRA: BgraBytes;
}

export interface TerrainSector20NamedVertex {
  readonly role: string;
  readonly localIndex: number;
  readonly globalXY: readonly [number, number];
  readonly worldPositionHex: readonly Float32Hex[];
  readonly vertexNormalHex: readonly Float32Hex[];
  readonly maskByteIndex: number;
  readonly maskBitInByte: number;
  readonly staticLightTerms: readonly TerrainSector20StaticLightTerm[];
  readonly staticBaseBGRA: BgraBytes;
  readonly tintInterpolatedTrunc: number;
  readonly hourlySunBGRA: BgraBytes;
  readonly hourlyCombinedBGRA: BgraBytes;
  readonly finalStreamBGRA: BgraBytes;
}

export interface TerrainSector20StreamRow {
  readonly localIndex: number;
  readonly globalColumn: number;
  readonly globalRow: number;
  readonly previousIntensity: number;
  readonly nextIntensity: number;
  readonly truncatedIntensity: number;
  readonly staticBase: BgraBytes;
  readonly hourlySun: BgraBytes;
  readonly hourlyCombined: BgraBytes;
  readonly final: BgraBytes;
  readonly finalHexU32: number;
}

interface TerrainSector20Document {
  readonly source: { readonly file: string; readonly sha256: string; readonly question: string };
  readonly sector: { readonly sectorIndex: number; readonly offsetXY: readonly [number, number]; readonly quadsXY: readonly [number, number] };
  readonly hourFloat32Hex: Float32Hex;
  readonly tintMapTimes: readonly number[];
  readonly tintWeightFloat32Hex: Float32Hex;
  readonly hsvTerrainLightHex: readonly Float32Hex[];
  readonly terrainAmbientRGB: readonly [number, number, number];
  readonly levelBrightness: { readonly value: number };
  readonly litVertexCount: number;
  readonly doubleLitVertexCount: number;
  readonly unlitVertexCount: number;
  readonly lights: readonly TerrainSector20Light[];
  readonly namedVertices: readonly TerrainSector20NamedVertex[];
  readonly stream: readonly (readonly number[])[];
}

export type TerrainSector20Fixture = Omit<TerrainSector20Document, "stream"> & { readonly stream: readonly TerrainSector20StreamRow[] };

const streamColumnCount = 23;

function bgraAt(row: readonly number[], start: number): BgraBytes {
  return [row[start]!, row[start + 1]!, row[start + 2]!, row[start + 3]!];
}

function streamRowOf(row: readonly number[]): TerrainSector20StreamRow {
  if (row.length !== streamColumnCount) throw new Error(`Terrain sector 20 stream row holds ${row.length} columns, not ${streamColumnCount}.`);
  return {
    localIndex: row[0]!, globalColumn: row[1]!, globalRow: row[2]!, previousIntensity: row[3]!, nextIntensity: row[4]!, truncatedIntensity: row[5]!,
    staticBase: bgraAt(row, 6), hourlySun: bgraAt(row, 10), hourlyCombined: bgraAt(row, 14), final: bgraAt(row, 18), finalHexU32: row[22]!,
  };
}

export function readTerrainSector20Fixture(): TerrainSector20Fixture {
  const document = JSON.parse(readFileSync(new URL("../fixtures/db20/terrain-sector20-native.json", import.meta.url), "utf8")) as TerrainSector20Document;
  return { ...document, stream: document.stream.map(streamRowOf) };
}

type StagedLitVertexRow = readonly [vertex: number, positionHex: readonly Float32Hex[], normalHex: readonly Float32Hex[], serializedColourBgra: BgraBytes];

export interface TerrainSector20StagedLitVertices {
  readonly litVertices: Uint16Array;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly serializedColours: readonly BgraBytes[];
}

export function readTerrainSector20StagedLitVertices(): TerrainSector20StagedLitVertices {
  const document = JSON.parse(readFileSync(new URL("../fixtures/db20/terrain-sector20-staged.json", import.meta.url), "utf8")) as {
    readonly litVertexColumns: readonly string[];
    readonly litVertices: readonly StagedLitVertexRow[];
  };
  if (document.litVertexColumns.join() !== "vertex,positionHex,normalHex,serializedColourBGRA") {
    throw new Error(`Terrain sector 20 staged lit vertex columns are ${document.litVertexColumns.join(", ")}.`);
  }
  const rows = document.litVertices;
  return {
    litVertices: Uint16Array.from(rows.map(row => row[0])),
    positions: Float32Array.from(rows.flatMap(row => row[1].map(float32FromHex))),
    normals: Float32Array.from(rows.flatMap(row => row[2].map(float32FromHex))),
    serializedColours: rows.map(row => row[3]),
  };
}

export function float32FromHex(hex: Float32Hex): number {
  return new DataView(Uint8Array.from(Buffer.from(hex, "hex")).buffer).getFloat32(0, true);
}

export function float32Hex(value: number): Float32Hex {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value, true);
  return Buffer.from(view.buffer).toString("hex");
}

export function bytesFromHex(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, "hex"));
}
