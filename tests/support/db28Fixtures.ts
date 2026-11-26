import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Db27Manifest, Db27Sources } from "./db27Fixtures";

type BitsPair = readonly [string, string];

export interface Db28ChooserRow {
  readonly pawnXY: BitsPair;
  readonly anchorXY: BitsPair;
  readonly anchorPhase: BitsPair;
  readonly tile: BitsPair;
  readonly direction: string;
  readonly pendingPairs: readonly [BitsPair, BitsPair];
}

export interface Db28PredicateRow {
  readonly predicate: "purge" | "catchUp";
  readonly pawnXY: BitsPair;
  readonly terrainXY?: BitsPair;
  readonly anchorXY?: BitsPair;
  readonly queue?: boolean;
  readonly catchUp?: boolean;
}

export interface Db28Streaming {
  readonly build: { readonly marginBits: string; readonly maginotIniKeyPresent: boolean; readonly defaultBytes: string };
  readonly stockMaps: readonly { readonly package: string; readonly xyzBits: readonly [string, string, string] }[];
  readonly chooserAtEdge: Db28ChooserRow;
  readonly caughtUpTileCalls: readonly { readonly tile: BitsPair }[];
  readonly afterSuccessfulLoad: { readonly main: string; readonly attached: readonly string[]; readonly anchorAfter: BitsPair; readonly phaseAfter: BitsPair };
  readonly nextIdlePass: Db28ChooserRow;
  readonly chooserBoundaries: readonly Db28ChooserRow[];
  readonly purgeAndCatchupBoundaries: readonly Db28PredicateRow[];
  readonly negativeFraction: { readonly xBits: string; readonly yBits: string; readonly tile: BitsPair };
}

export interface Db28Movement {
  readonly handles: Readonly<Record<"20_20Main" | "21_20Attached" | "20_21TableOnly" | "pawn", string>>;
  readonly yBits: string;
  readonly zBits: string;
  readonly deltaXBits: string;
  readonly before: { readonly XLevel: string; readonly cache: string; readonly xBits: string };
  readonly noHitCallbacks: readonly { readonly kind: "BSP" | "terrain" | "hash"; readonly object: string }[];
  readonly afterAcceptedStep: { readonly xBits: string; readonly XLevel: string; readonly cache: string };
  readonly afterRenderData: { readonly xBits: string; readonly XLevel: string; readonly cache: string };
  readonly ifEastUnready: { readonly xBits: string; readonly XLevel: string; readonly cache: string };
}

export interface Db28RadarFixture {
  readonly xRequested: string;
  readonly xyzFloatBits: readonly [string, string, string];
  readonly mapXY: BitsPair;
  readonly columnRow: BitsPair;
  readonly colour: string;
  readonly tickZUsed: string;
  readonly tickName: string;
}

export interface Db28Radar {
  readonly textures: Readonly<Record<string, { readonly width: string; readonly height: string }>>;
  readonly records: readonly { readonly colour: string; readonly top: string; readonly bottom: string; readonly name: string }[];
  readonly fixtures: readonly Db28RadarFixture[];
}

export const db28FixtureUrl = (name: string) => new URL(`../fixtures/db28/${name}`, import.meta.url);
const readDb28Json = <Document>(name: string) => JSON.parse(readFileSync(db28FixtureUrl(name), "utf8")) as Document;

export const db28Sources = readDb28Json<Db27Sources>("sources.json");
export const db28Manifest = readDb28Json<Omit<Db27Manifest, "files"> & { readonly files: readonly { readonly name: string; readonly sha256: string }[] }>(db28Sources.manifest);
export const db28Streaming = readDb28Json<Db28Streaming>("streaming.json");
export const db28Movement = readDb28Json<Db28Movement>("movement.json");
export const db28Radar = readDb28Json<Db28Radar>("radar.json");

export const db28FileSha256 = (name: string) => createHash("sha256").update(readFileSync(db28FixtureUrl(name))).digest("hex");

export const signedInt32OfBits = (hex: string) => Number.parseInt(hex, 16) | 0;
