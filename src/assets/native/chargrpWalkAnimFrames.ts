import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import { decodeServedNativeTableRows, servedNativeTableRowProblem } from "./servedNativeTableRows";

const chargrpTableId = "chargrp";
const chargrpRecordList = "Char";
const walkAnimFrameColumn = "walkanimframe";

export type ChargrpWalkAnimFrameRead =
  | { readonly status: "served"; readonly walkAnimFrame: number }
  | { readonly status: "unserved"; readonly reason: string };

export type ChargrpWalkAnimFrameOfRow = (chargrpIndex: number) => ChargrpWalkAnimFrameRead;

function walkAnimFramesOfRows(rows: readonly unknown[], manifest: string): readonly (number | null)[] {
  return rows.map((row: unknown, sourceOrder) => {
    const rowProblem = servedNativeTableRowProblem(manifest, sourceOrder);
    if (!isPlainRecord(row)) throw rowProblem("is not a record");
    const walkAnimFrame = row[walkAnimFrameColumn];
    if (walkAnimFrame === undefined) return null;
    if (typeof walkAnimFrame !== "number" || !Number.isSafeInteger(walkAnimFrame)) throw rowProblem(`has a ${walkAnimFrameColumn} that is not an integer`);
    return walkAnimFrame;
  });
}

function walkAnimFrameOfServedRows(walkAnimFrames: readonly (number | null)[]): ChargrpWalkAnimFrameOfRow {
  return chargrpIndex => {
    if (chargrpIndex >= walkAnimFrames.length) return { status: "unserved", reason: `${chargrpTableId}-row-${chargrpIndex}-not-served` };
    const walkAnimFrame = walkAnimFrames[chargrpIndex]!;
    return walkAnimFrame === null ? { status: "unserved", reason: `${chargrpTableId}-row-${chargrpIndex}-${walkAnimFrameColumn}-absent` }
      : { status: "served", walkAnimFrame };
  };
}

export async function loadChargrpWalkAnimFrames(readTable: ServedNativeTableReader, signal: AbortSignal): Promise<ChargrpWalkAnimFrameOfRow> {
  const table = await readTable(chargrpTableId, signal);
  if (table.status === "not-in-catalog") return () => ({ status: "unserved", reason: `${chargrpTableId}-not-in-catalog` });
  return walkAnimFrameOfServedRows(walkAnimFramesOfRows(decodeServedNativeTableRows(table, chargrpRecordList), table.record.manifest));
}
