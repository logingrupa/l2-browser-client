import type { ServedNativeTableRead } from "./fetchServedNativeTable";

const nativeTableKind = "native-table";

export type ConvertedServedNativeTable = Extract<ServedNativeTableRead, { readonly status: "converted" }>;
export type ServedNativeTableRowProblem = (problem: string) => Error;

export function invalidServedNativeTable(manifest: string, problem: string): Error {
  return new Error(`Native table ${manifest} is invalid: ${problem}.`);
}

export function isServedNativeTableObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isLineageIdentifierValue(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function decodeServedNativeTableJson(bytes: Uint8Array, manifest: string): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw invalidServedNativeTable(manifest, "not UTF-8 JSON"); }
}

export function servedNativeTableRows(input: unknown, manifest: string, catalogRecordCount: number, recordList: string): readonly unknown[] {
  if (!isServedNativeTableObject(input) || input.kind !== nativeTableKind) throw invalidServedNativeTable(manifest, `kind must be ${nativeTableKind}`);
  const records = input.records;
  const rows = isServedNativeTableObject(records) ? records[recordList] : undefined;
  if (!Array.isArray(rows)) throw invalidServedNativeTable(manifest, `records.${recordList} must be a list`);
  if (input.recordCount !== rows.length || catalogRecordCount !== rows.length) {
    throw invalidServedNativeTable(manifest, `recordCount must equal the ${recordList} row count and the catalog recordCount`);
  }
  return rows;
}

export function decodeServedNativeTableRows(table: ConvertedServedNativeTable, recordList: string): readonly unknown[] {
  const { manifest, recordCount } = table.record;
  return servedNativeTableRows(decodeServedNativeTableJson(table.bytes, manifest), manifest, recordCount, recordList);
}

export function servedNativeTableRowProblem(manifest: string, sourceOrder: number): ServedNativeTableRowProblem {
  return problem => invalidServedNativeTable(manifest, `row ${sourceOrder} ${problem}`);
}
