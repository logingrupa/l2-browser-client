import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import {
  decodeServedNativeTableRows, isLineageIdentifierValue, isServedNativeTableObject, servedNativeTableRowProblem, servedNativeTableRows,
  type ServedNativeTableRowProblem,
} from "./servedNativeTableRows";

export const skillgrpTableId = "skillgrp";
const skillgrpRecordList = "skill";

export type SkillgrpColumnRead<Value> =
  | { readonly status: "resolved"; readonly value: Value }
  | { readonly status: "unresolved"; readonly reason: string };

export type SkillgrpColumnOfSkill<Value> = (skillId: number, level: number) => Promise<SkillgrpColumnRead<Value>>;
export type SkillgrpColumnReader<Value> = (row: Record<string, unknown>, rowProblem: ServedNativeTableRowProblem) => Value;
type SkillgrpUnlistedReason = (skillId: number, level: number) => string;

function skillgrpSkillKey(skillId: number, level: number): string {
  return `${skillId}:${level}`;
}

function columnOfRows<Value>(rows: readonly unknown[], manifest: string, readColumn: SkillgrpColumnReader<Value>): ReadonlyMap<string, Value> {
  const values = new Map<string, Value>();
  rows.forEach((row: unknown, sourceOrder) => {
    const rowProblem = servedNativeTableRowProblem(manifest, sourceOrder);
    if (!isServedNativeTableObject(row) || !isLineageIdentifierValue(row.skill_id) || !isLineageIdentifierValue(row.skill_level)) {
      throw rowProblem("has no skill_id and skill_level");
    }
    const value = readColumn(row, rowProblem);
    const key = skillgrpSkillKey(row.skill_id, row.skill_level);
    if (values.has(key)) throw rowProblem(`repeats skill ${key}`);
    values.set(key, value);
  });
  return values;
}

export function parseSkillgrpSkillColumn<Value>(input: unknown, manifest: string, catalogRecordCount: number,
  readColumn: SkillgrpColumnReader<Value>): ReadonlyMap<string, Value> {
  return columnOfRows(servedNativeTableRows(input, manifest, catalogRecordCount, skillgrpRecordList), manifest, readColumn);
}

async function loadSkillgrpSkillColumn<Value>(readTable: ServedNativeTableReader, signal: AbortSignal,
  readColumn: SkillgrpColumnReader<Value>): Promise<ReadonlyMap<string, Value> | string> {
  const table = await readTable(skillgrpTableId, signal);
  if (table.status === "not-in-catalog") return `${skillgrpTableId}-not-in-catalog`;
  return columnOfRows(decodeServedNativeTableRows(table, skillgrpRecordList), table.record.manifest, readColumn);
}

export function createSkillgrpColumnOfSkill<Value>(readTable: ServedNativeTableReader, signal: AbortSignal,
  readColumn: SkillgrpColumnReader<Value>, unlistedReason: SkillgrpUnlistedReason): SkillgrpColumnOfSkill<Value> {
  let column: Promise<ReadonlyMap<string, Value> | string> | null = null;
  return async (skillId, level) => {
    column ??= loadSkillgrpSkillColumn(readTable, signal, readColumn);
    const loaded = await column;
    if (typeof loaded === "string") return { status: "unresolved", reason: loaded };
    const key = skillgrpSkillKey(skillId, level);
    return loaded.has(key) ? { status: "resolved", value: loaded.get(key)! } : { status: "unresolved", reason: unlistedReason(skillId, level) };
  };
}
