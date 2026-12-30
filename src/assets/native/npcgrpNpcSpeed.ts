import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import { decodeServedNativeTableRows, isLineageIdentifierValue, servedNativeTableRowProblem } from "./servedNativeTableRows";

export const npcgrpTableId = "npcgrp";
const npcgrpRecordList = "npc";

export type NpcSpeedRead =
  | { readonly status: "factor"; readonly npcSpeed: number }
  | { readonly status: "no-factor"; readonly cause: "npc-speed-zero" | "npcgrp-row-absent" }
  | { readonly status: "unserved"; readonly reason: string };

export type NpcSpeedOfNpc = (npcId: number) => Promise<NpcSpeedRead>;

function npcSpeedOfRows(rows: readonly unknown[], manifest: string): ReadonlyMap<number, number> {
  const speeds = new Map<number, number>();
  rows.forEach((row: unknown, sourceOrder) => {
    const rowProblem = servedNativeTableRowProblem(manifest, sourceOrder);
    if (!isPlainRecord(row) || !isLineageIdentifierValue(row.npc_id)) throw rowProblem("has no npc_id");
    if (typeof row.npc_speed !== "number" || !Number.isFinite(row.npc_speed)) throw rowProblem("has no finite npc_speed");
    if (speeds.has(row.npc_id)) throw rowProblem(`repeats npc ${row.npc_id}`);
    speeds.set(row.npc_id, Math.fround(row.npc_speed));
  });
  return speeds;
}

async function loadNpcSpeeds(readTable: ServedNativeTableReader, signal: AbortSignal): Promise<ReadonlyMap<number, number> | string> {
  const table = await readTable(npcgrpTableId, signal);
  if (table.status === "not-in-catalog") return `${npcgrpTableId}-not-in-catalog`;
  return npcSpeedOfRows(decodeServedNativeTableRows(table, npcgrpRecordList), table.record.manifest);
}

export function createNpcgrpNpcSpeedOfNpc(readTable: ServedNativeTableReader, signal: AbortSignal): NpcSpeedOfNpc {
  let speeds: Promise<ReadonlyMap<number, number> | string> | null = null;
  return async npcId => {
    speeds ??= loadNpcSpeeds(readTable, signal);
    const loaded = await speeds;
    if (typeof loaded === "string") return { status: "unserved", reason: loaded };
    const npcSpeed = loaded.get(npcId);
    if (npcSpeed === undefined) return { status: "no-factor", cause: "npcgrp-row-absent" };
    return npcSpeed === 0 ? { status: "no-factor", cause: "npc-speed-zero" } : { status: "factor", npcSpeed };
  };
}
