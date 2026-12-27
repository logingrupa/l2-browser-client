import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import { decodeServedNativeTableRows, isLineageIdentifierValue, servedNativeTableRowProblem } from "./servedNativeTableRows";

export const weapongrpTableId = "weapongrp";
const weapongrpRecordList = "item";
const weapongrpAddBoneColumn = "UNK_2";

export interface WeaponHandnessRecord {
  readonly tag: number;
  readonly handness: number;
  readonly addBone: number;
}

export type WeaponHandnessRead =
  | { readonly status: "listed"; readonly record: WeaponHandnessRecord }
  | { readonly status: "unlisted" }
  | { readonly status: "unresolved"; readonly reason: string };

export type WeaponHandnessOfItem = (itemId: number) => Promise<WeaponHandnessRead>;

function weaponHandnessOfRows(rows: readonly unknown[], manifest: string): ReadonlyMap<number, WeaponHandnessRecord> {
  const records = new Map<number, WeaponHandnessRecord>();
  rows.forEach((row: unknown, sourceOrder) => {
    const rowProblem = servedNativeTableRowProblem(manifest, sourceOrder);
    if (!isPlainRecord(row) || !isLineageIdentifierValue(row.object_id)) throw rowProblem("has no object_id");
    if (!isLineageIdentifierValue(row.tag) || !isLineageIdentifierValue(row.handness)) throw rowProblem("has no tag and handness");
    const addBone = row[weapongrpAddBoneColumn];
    if (!isLineageIdentifierValue(addBone)) throw rowProblem(`has no ${weapongrpAddBoneColumn} add_bone`);
    if (records.has(row.object_id)) throw rowProblem(`repeats item ${row.object_id}`);
    records.set(row.object_id, { tag: row.tag, handness: row.handness, addBone });
  });
  return records;
}

async function loadWeaponHandness(readTable: ServedNativeTableReader, signal: AbortSignal): Promise<ReadonlyMap<number, WeaponHandnessRecord> | string> {
  const table = await readTable(weapongrpTableId, signal);
  if (table.status === "not-in-catalog") return `${weapongrpTableId}-not-in-catalog`;
  return weaponHandnessOfRows(decodeServedNativeTableRows(table, weapongrpRecordList), table.record.manifest);
}

export function createWeapongrpHandnessOfItem(readTable: ServedNativeTableReader, signal: AbortSignal): WeaponHandnessOfItem {
  let records: Promise<ReadonlyMap<number, WeaponHandnessRecord> | string> | null = null;
  return async itemId => {
    records ??= loadWeaponHandness(readTable, signal);
    const loaded = await records;
    if (typeof loaded === "string") return { status: "unresolved", reason: loaded };
    const record = loaded.get(itemId);
    return record === undefined ? { status: "unlisted" } : { status: "listed", record };
  };
}
