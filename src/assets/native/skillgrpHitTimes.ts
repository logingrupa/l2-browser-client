import type { SkillHitTimeOfCast, SkillHitTimeRead } from "../../world/sandboxSkillHitTime";
import type { ServedNativeTableRead } from "./fetchServedNativeTable";

export const skillgrpTableId = "skillgrp";
const nativeTableKind = "native-table";
const skillgrpRecordList = "skill";
const millisecondsPerSecond = 1000;

export type ServedNativeTableReader = (recordId: string, signal: AbortSignal) => Promise<ServedNativeTableRead>;

export function skillHitTimeUnresolvedReason(skillId: number, level: number): string {
  return `skill-hit-time-unresolved:${skillId}:${level}`;
}

function invalidSkillgrp(manifest: string, problem: string): Error {
  return new Error(`Native table ${manifest} is invalid: ${problem}.`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLineageIdentifierValue(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function decodeSkillgrpJson(bytes: Uint8Array, manifest: string): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw invalidSkillgrp(manifest, "not UTF-8 JSON"); }
}

function hitTimeKey(skillId: number, level: number): string {
  return `${skillId}:${level}`;
}

export function parseSkillgrpHitTimes(input: unknown, manifest: string, catalogRecordCount: number): ReadonlyMap<string, number> {
  if (!isRecord(input) || input.kind !== nativeTableKind) throw invalidSkillgrp(manifest, `kind must be ${nativeTableKind}`);
  const records = input.records;
  const rows = isRecord(records) ? records[skillgrpRecordList] : undefined;
  if (!Array.isArray(rows)) throw invalidSkillgrp(manifest, `records.${skillgrpRecordList} must be a list`);
  if (input.recordCount !== rows.length || catalogRecordCount !== rows.length) {
    throw invalidSkillgrp(manifest, "recordCount must equal the skill row count and the catalog recordCount");
  }
  const hitTimes = new Map<string, number>();
  rows.forEach((row: unknown, sourceOrder) => {
    if (!isRecord(row) || !isLineageIdentifierValue(row.skill_id) || !isLineageIdentifierValue(row.skill_level)) {
      throw invalidSkillgrp(manifest, `row ${sourceOrder} has no skill_id and skill_level`);
    }
    const hitTimeSeconds = row.hit_time;
    if (typeof hitTimeSeconds !== "number" || !Number.isFinite(hitTimeSeconds) || hitTimeSeconds < 0) {
      throw invalidSkillgrp(manifest, `row ${sourceOrder} has no finite non-negative hit_time`);
    }
    const key = hitTimeKey(row.skill_id, row.skill_level);
    if (hitTimes.has(key)) throw invalidSkillgrp(manifest, `row ${sourceOrder} repeats skill ${key}`);
    hitTimes.set(key, Math.round(hitTimeSeconds * millisecondsPerSecond));
  });
  return hitTimes;
}

async function loadSkillgrpHitTimes(readTable: ServedNativeTableReader, signal: AbortSignal): Promise<ReadonlyMap<string, number> | string> {
  const table = await readTable(skillgrpTableId, signal);
  if (table.status === "not-in-catalog") return `${skillgrpTableId}-not-in-catalog`;
  return parseSkillgrpHitTimes(decodeSkillgrpJson(table.bytes, table.record.manifest), table.record.manifest, table.record.recordCount);
}

export function createSkillgrpHitTimeOfCast(readTable: ServedNativeTableReader, signal: AbortSignal): SkillHitTimeOfCast {
  let hitTimes: Promise<ReadonlyMap<string, number> | string> | null = null;
  return async (skillId, level): Promise<SkillHitTimeRead> => {
    hitTimes ??= loadSkillgrpHitTimes(readTable, signal);
    const loaded = await hitTimes;
    if (typeof loaded === "string") return { status: "unresolved", reason: loaded };
    const milliseconds = loaded.get(hitTimeKey(skillId, level));
    return milliseconds === undefined ? { status: "unresolved", reason: skillHitTimeUnresolvedReason(skillId, level) } : { status: "resolved", milliseconds };
  };
}
