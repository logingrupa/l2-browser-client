import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import { decodeUtf8Json } from "./decodeUtf8Json";
import type { ServedNativeTableRead } from "./fetchServedNativeTable";

const nativeTableKind = "native-table";

type ConvertedServedNativeTable = Extract<ServedNativeTableRead, { readonly status: "converted" }>;
export type ServedNativeTableRowProblem = (problem: string) => Error;

function invalidServedNativeTable(manifest: string, problem: string): Error {
  return new Error(`Native table ${manifest} is invalid: ${problem}.`);
}

export function isLineageIdentifierValue(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function servedNativeTableRows(input: unknown, manifest: string, catalogRecordCount: number, recordList: string): readonly unknown[] {
  if (!isPlainRecord(input) || input.kind !== nativeTableKind) throw invalidServedNativeTable(manifest, `kind must be ${nativeTableKind}`);
  const records = input.records;
  const rows = isPlainRecord(records) ? records[recordList] : undefined;
  if (!Array.isArray(rows)) throw invalidServedNativeTable(manifest, `records.${recordList} must be a list`);
  if (input.recordCount !== rows.length || catalogRecordCount !== rows.length) {
    throw invalidServedNativeTable(manifest, `recordCount must equal the ${recordList} row count and the catalog recordCount`);
  }
  return rows;
}

export function decodeServedNativeTableRows(table: ConvertedServedNativeTable, recordList: string): readonly unknown[] {
  const { manifest, recordCount } = table.record;
  const input = decodeUtf8Json(table.bytes, () => invalidServedNativeTable(manifest, "not UTF-8 JSON"));
  return servedNativeTableRows(input, manifest, recordCount, recordList);
}

export function servedNativeTableRowProblem(manifest: string, sourceOrder: number): ServedNativeTableRowProblem {
  return problem => invalidServedNativeTable(manifest, `row ${sourceOrder} ${problem}`);
}
