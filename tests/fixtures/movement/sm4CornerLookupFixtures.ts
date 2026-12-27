import { readFileSync } from "node:fs";
import type { SeamlessRequestDirection } from "../../../src/scene/world/seamlessLevelAnchor";

type SourcePair = readonly [number, number];

export interface Sm4CornerLookupStep {
  readonly run: "w7" | "xplus" | "xplusdirect" | "yminus" | "a21" | "a20";
  readonly tick: number;
  readonly position: SourcePair;
  readonly direction: "X-" | "X+" | "Y-" | "Y+";
  readonly anchor: SourcePair;
  readonly phase: SourcePair;
  readonly anchorTile: SourcePair;
  readonly anchorLevel: { readonly tileId: string; readonly terrainTile: SourcePair };
  readonly pending: readonly { readonly index: SourcePair; readonly tileId: string }[];
  readonly corner: { readonly index: SourcePair; readonly tileId: string | null; readonly hit: boolean; readonly site: string } | null;
  readonly returned: 0 | 1;
  readonly windowBefore: SourcePair;
  readonly windowAfter: SourcePair;
}

interface Sm4TerrainLocation {
  readonly location: SourcePair;
  readonly terrainTile: SourcePair;
  readonly capture: string;
}

interface Sm4CornerLookupDocument {
  readonly sourceRoot: string;
  readonly manifestSha256: string;
  readonly sources: readonly { readonly file: string; readonly sha256: string }[];
  readonly callsChecked: number;
  readonly roundingCases: readonly { readonly input: SourcePair; readonly native: SourcePair }[];
  readonly terrainLocations: Readonly<Record<string, Sm4TerrainLocation>>;
  readonly a21Start: {
    readonly main: string;
    readonly position: SourcePair;
    readonly anchor: SourcePair;
    readonly phase: SourcePair;
    readonly window: SourcePair;
    readonly attached: readonly string[];
    readonly slots: readonly { readonly slot: SourcePair; readonly tileId: string; readonly terrainTile: SourcePair }[];
  };
  readonly steps: readonly Sm4CornerLookupStep[];
}

export const sm4CornerLookups = JSON.parse(readFileSync(new URL("./sm4-corner-lookups.json", import.meta.url), "utf8")) as Sm4CornerLookupDocument;

export const sm4SourceSha256 = (file: string) => {
  const source = sm4CornerLookups.sources.find(candidate => candidate.file === file);
  if (source === undefined) throw new Error(`sm4-corner-lookups.json pins no source ${file}.`);
  return source.sha256;
};

export function sm4TerrainLocationOf(tileId: string): { readonly x: number; readonly y: number } {
  const terrain = sm4CornerLookups.terrainLocations[tileId];
  if (terrain === undefined) throw new Error(`sm4-corner-lookups.json captures no TerrainInfo location for ${tileId}.`);
  return { x: terrain.location[0], y: terrain.location[1] };
}

export const sm4RequestDirections: Readonly<Record<Sm4CornerLookupStep["direction"], SeamlessRequestDirection>> = { "X-": 0x01, "X+": 0x02, "Y-": 0x10, "Y+": 0x20 };

export const sm4MainTileIdOfRun: Readonly<Record<Sm4CornerLookupStep["run"], string>> = {
  w7: "20_20", xplus: "20_20", xplusdirect: "20_20", yminus: "20_20", a21: "15_21", a20: "15_20",
};
