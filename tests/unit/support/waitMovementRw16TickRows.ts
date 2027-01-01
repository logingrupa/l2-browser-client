import { expect } from "vitest";
import type { PawnSameAnimChannel } from "../../../src/animation/pawnSameAnimCheck";
import { sameAnimChannelLeftByLiveTick } from "./sameAnimLiveTickChannel";
import { pinnedWaitMovementRw16FixtureText } from "./waitMovementRw16Fixture";

export const sitWaitMFighterFrameCountOfLast14 = 7;
export const sitWaitFFighterFrameCountOfLast14 = 8;

interface LinkedMeshColumnEntry {
  readonly instance: string;
  readonly b4: number;
  readonly b8: number;
}

export type Rw16TickRow = readonly [caseName: string, tick: number, ms: number, clip: string, frame: number, rate: number, loop: number, action62c: number,
  same164c: number, samePose16c4: number, ...rest: unknown[]];

function pinnedTickRows(): readonly Rw16TickRow[] {
  const [header, ...rows] = pinnedWaitMovementRw16FixtureText("ticks.jsonl").split("\n").filter(line => line.length > 0)
    .map(line => JSON.parse(line) as Rw16TickRow);
  expect(header?.slice(0, 10)).toEqual(["case", "tick", "ms", "clip", "frame", "rate", "loop", "action62c", "same164c", "samePose16c4"]);
  return rows;
}

export const rw16TickRows = pinnedTickRows();

export const rw16RowsOfCase = (caseName: string) => rw16TickRows.filter(row => row[0] === caseName);

export function rw16RowAt(caseName: string, tick: number): Rw16TickRow {
  const row = rw16RowsOfCase(caseName).find(candidate => candidate[1] === tick);
  if (row === undefined) throw new Error(`${caseName} has no tick ${tick}`);
  return row;
}

export const rw16CalledFreezeAnimAt = (row: Rw16TickRow) => (row[21] as readonly (readonly unknown[])[]).some(call => call[0] === "FreezeAnimAt");

export const rw16LinkedSkeletalMeshBlocksAt = (row: Rw16TickRow) => (row[20] as readonly LinkedMeshColumnEntry[])
  .some(entry => entry.instance === "ExtraSkeletalMeshInstance" && (entry.b4 | entry.b8) === 0);

export const rw16SameAnimOf = (row: Rw16TickRow) => ({ samePoseStat: row[9], sameAnim: (row[8] & 2) === 2 });

export function rw16ChannelLeftBy(row: Rw16TickRow, frameCount: number): PawnSameAnimChannel {
  const [, , , clip, frame, rate] = row;
  return sameAnimChannelLeftByLiveTick({ clip, frame, rate }, frameCount);
}
