import { readFileSync } from "node:fs";
import type { SourcePosition } from "../../src/world/sourceFrame";

export interface Db27Sources {
  readonly commit: string;
  readonly manifest: string;
  readonly manifestSha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface Db27Manifest {
  readonly commit: string;
  readonly files: readonly { readonly file: string; readonly sha256: string; readonly bytes: number }[];
}

export interface Db27IndexFixture {
  readonly name: string;
  readonly category: string;
  readonly input: { readonly xF32Hex: string; readonly yF32Hex: string };
  readonly normalRuntimeCw027f: {
    readonly getSWMapXY: readonly [number, number];
    readonly getCurrentSWLevel: { readonly asserted: boolean; readonly assert: { readonly expr: string } | null; readonly returnedLabel: string | null };
  };
}

export interface Db27TileIndex {
  readonly binaryPins: { readonly constants: readonly { readonly name: string; readonly va: string; readonly u64Hex: string }[];
    readonly assertStrings: readonly { readonly name: string; readonly text: string }[] };
  readonly replay: {
    readonly fixtures: readonly Db27IndexFixture[];
    readonly readinessGateTests: readonly { readonly name: string; readonly returnedLabel: string }[];
    readonly eastSeamWith21_20Loaded: Readonly<Record<"xBelow1Ulp" | "xExact32768" | "xAbove1Ulp", string>>;
    readonly bothAxesOutOfBoundsOrderCheck: { readonly input: { readonly xF32Hex: string; readonly yF32Hex: string }; readonly assert: { readonly expr: string };
      readonly provesXCheckedBeforeY: boolean };
  };
}

export interface Db27LiveSample {
  readonly cameraXYZ: readonly [string, string, string];
  readonly scenePawnXYZ: readonly [string, string, string];
  readonly fogSelector: { readonly latch: string; readonly controllerFlags: string };
  readonly main: { readonly name: string };
  readonly zoneNumber: string;
  readonly zoneActor: { readonly name: string };
  readonly zoneFlags: string;
  readonly controller: { readonly xyz: readonly [string, string, string]; readonly xLevel: { readonly name: string } };
  readonly pawn: { readonly cachedLevel: { readonly name: string } };
}

export interface Db27ModelPath {
  readonly mapSha256: string;
  readonly model: string;
  readonly atCapturedEye: { readonly zoneNumber: string; readonly iLeaf: string; readonly resolvedActor: string;
    readonly tests: readonly { readonly index: string; readonly side: string }[] };
}

export interface Db27ModelReplay {
  readonly eyeBinary32: readonly [string, string, string];
  readonly maps: Readonly<Record<"20_20" | "20_21", Db27ModelPath>>;
}

export const db27FixtureUrl = (name: string) => new URL(`../fixtures/db27/${name}`, import.meta.url);
const readDb27Json = <Document>(name: string) => JSON.parse(readFileSync(db27FixtureUrl(name), "utf8")) as Document;

export const db27Sources = readDb27Json<Db27Sources>("sources.json");
export const db27Manifest = readDb27Json<Db27Manifest>(db27Sources.manifest);
export const db27TileIndex = readDb27Json<Db27TileIndex>("tile-index.json");
export const db27LiveSamples = readDb27Json<{ readonly samples: readonly Db27LiveSample[] }>("live-seam.json").samples;
export const db27ModelReplay = readDb27Json<Db27ModelReplay>("model-replay.json");

const bitsView = new DataView(new ArrayBuffer(8));

export const hexNumber = (hex: string) => Number.parseInt(hex, 16);

export function float32OfBits(hex: string): number {
  bitsView.setUint32(0, hexNumber(hex));
  return bitsView.getFloat32(0);
}

export function float64OfBits(hex: string): number {
  bitsView.setBigUint64(0, BigInt(hex));
  return bitsView.getFloat64(0);
}

export function float32BitsOf(value: number): string {
  bitsView.setFloat32(0, value);
  return `0x${bitsView.getUint32(0).toString(16).padStart(8, "0")}`;
}

export function sourcePositionOfBits([x, y, z]: readonly [string, string, string]): SourcePosition {
  return { x: float32OfBits(x), y: float32OfBits(y), z: float32OfBits(z) };
}
