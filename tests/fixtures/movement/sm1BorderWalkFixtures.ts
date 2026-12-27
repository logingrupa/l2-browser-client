import { readFileSync } from "node:fs";
import { sm1Windows } from "./sm1TerrainWindowFixtures";

type SourcePair = readonly [number, number];
type SourceTriple = readonly [number, number, number];

export type Sm1WalkTick = readonly [tick: number, x: number, y: number, z: number, physics: number];

export interface Sm1WalkLeg {
  readonly label: string;
  readonly pawn: string;
  readonly startLine: number;
  readonly start: SourceTriple;
  readonly moveLine: number;
  readonly to: SourcePair;
  readonly endLine: number;
  readonly end: SourceTriple;
  readonly endPhysics: number;
  readonly floorMiss: { readonly line: number; readonly position: SourceTriple } | null;
  readonly ticks: readonly Sm1WalkTick[];
}

export interface Sm1Walk {
  readonly file: string;
  readonly mainTileId: string;
  readonly setup: { readonly line: number; readonly position: SourceTriple; readonly window: SourcePair };
  readonly legs: readonly Sm1WalkLeg[];
}

interface Sm1BspRest {
  readonly file: string;
  readonly line: number;
  readonly position: SourceTriple;
  readonly base: string;
}

interface Sm1BorderWalksDocument {
  readonly manifestSha256Prefix: string;
  readonly walks: readonly Sm1Walk[];
  readonly bspRests: readonly Sm1BspRest[];
}

export const sm1BorderWalks = JSON.parse(readFileSync(new URL("./sm1-border-walks.json", import.meta.url), "utf8")) as Sm1BorderWalksDocument;

export const sm1WalkFileStem = (walk: Sm1Walk) => walk.file.replace(/\.jsonl$/, "");

export function sm1LegEndWindow(walk: Sm1Walk, leg: Sm1WalkLeg): SourcePair {
  const row = sm1Windows.windows.find(candidate => candidate.file === walk.file && candidate.line === leg.endLine);
  if (row === undefined) throw new Error(`sm1-windows.json holds no legEnd window for ${walk.file} line ${leg.endLine} (${leg.label}).`);
  if (row.position[0] !== leg.end[0] || row.position[1] !== leg.end[1]) {
    throw new Error(`sm1-windows.json ${walk.file} line ${leg.endLine} sits at ${row.position.join(", ")}, not at the legEnd ${leg.end.join(", ")}.`);
  }
  return row.window;
}

export function sm1FloorMissWalk(): { readonly walk: Sm1Walk; readonly leg: Sm1WalkLeg } {
  for (const walk of sm1BorderWalks.walks) {
    const leg = walk.legs.find(candidate => candidate.floorMiss !== null);
    if (leg !== undefined) return { walk, leg };
  }
  throw new Error("sm1-border-walks.json holds no walk with a floor miss.");
}

export const sm1SeamWalks = (): readonly Sm1Walk[] => sm1BorderWalks.walks.filter(walk => walk.legs.every(leg => leg.floorMiss === null));

export function sm1BspRestCentreZ(): number {
  const restHeights = new Set(sm1BorderWalks.bspRests.map(rest => rest.position[2]));
  const [restHeight] = restHeights;
  if (restHeight === undefined || restHeights.size !== 1) throw new Error(`sm1-border-walks.json BSP rests disagree: ${[...restHeights].join(", ")}.`);
  return restHeight;
}
