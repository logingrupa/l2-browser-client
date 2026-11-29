import type { SkillHitTimeOfCast } from "../../world/sandboxSkillHitTime";
import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import {
  decodeServedNativeTableRows, isLineageIdentifierValue, servedNativeTableRowProblem, servedNativeTableRows, type ServedNativeTableRowProblem,
} from "./servedNativeTableRows";
import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";

export const skillgrpTableId = "skillgrp";
const skillgrpRecordList = "skill";
const millisecondsPerSecond = 1000;
const longestSkillAnimationToken = 64;

interface SkillgrpCastColumnsOfSkill {
  readonly hitTimeMilliseconds: number;
  readonly animationToken: string;
}

export type SkillAnimationTokenRead =
  | { readonly status: "resolved"; readonly token: string }
  | { readonly status: "unresolved"; readonly reason: string };

type SkillAnimationTokenOfSkill = (skillId: number, level: number) => Promise<SkillAnimationTokenRead>;

export interface SkillgrpCastColumns {
  readonly hitTimeOfCast: SkillHitTimeOfCast;
  readonly animationTokenOfSkill: SkillAnimationTokenOfSkill;
}

type SkillgrpCastColumnsLoad = Promise<ReadonlyMap<string, SkillgrpCastColumnsOfSkill> | string>;

function skillgrpSkillKey(skillId: number, level: number): string {
  return `${skillId}:${level}`;
}

function readHitTimeMilliseconds(row: Record<string, unknown>, rowProblem: ServedNativeTableRowProblem): number {
  const hitTimeSeconds = row.hit_time;
  if (typeof hitTimeSeconds !== "number" || !Number.isFinite(hitTimeSeconds) || hitTimeSeconds < 0) throw rowProblem("has no finite non-negative hit_time");
  return Math.round(hitTimeSeconds * millisecondsPerSecond);
}

function readAnimationToken(row: Record<string, unknown>, rowProblem: ServedNativeTableRowProblem): string {
  const token = row.animation;
  if (typeof token !== "string" || token.length > longestSkillAnimationToken) throw rowProblem("has no animation string");
  return token;
}

function castColumnsOfRows(rows: readonly unknown[], manifest: string): ReadonlyMap<string, SkillgrpCastColumnsOfSkill> {
  const columns = new Map<string, SkillgrpCastColumnsOfSkill>();
  rows.forEach((row: unknown, sourceOrder) => {
    const rowProblem = servedNativeTableRowProblem(manifest, sourceOrder);
    if (!isPlainRecord(row) || !isLineageIdentifierValue(row.skill_id) || !isLineageIdentifierValue(row.skill_level)) throw rowProblem("has no skill_id and skill_level");
    const castColumns = { hitTimeMilliseconds: readHitTimeMilliseconds(row, rowProblem), animationToken: readAnimationToken(row, rowProblem) };
    const key = skillgrpSkillKey(row.skill_id, row.skill_level);
    if (columns.has(key)) throw rowProblem(`repeats skill ${key}`);
    columns.set(key, castColumns);
  });
  return columns;
}

export function parseSkillgrpCastColumns(input: unknown, manifest: string, catalogRecordCount: number): ReadonlyMap<string, SkillgrpCastColumnsOfSkill> {
  return castColumnsOfRows(servedNativeTableRows(input, manifest, catalogRecordCount, skillgrpRecordList), manifest);
}

async function loadSkillgrpCastColumns(readTable: ServedNativeTableReader, signal: AbortSignal): SkillgrpCastColumnsLoad {
  const table = await readTable(skillgrpTableId, signal);
  if (table.status === "not-in-catalog") return `${skillgrpTableId}-not-in-catalog`;
  return castColumnsOfRows(decodeServedNativeTableRows(table, skillgrpRecordList), table.record.manifest);
}

export function createSkillgrpCastColumns(readTable: ServedNativeTableReader, signal: AbortSignal): SkillgrpCastColumns {
  let columns: SkillgrpCastColumnsLoad | null = null;
  const columnsOfSkill = async (skillId: number, level: number) => {
    columns ??= loadSkillgrpCastColumns(readTable, signal);
    const loaded = await columns;
    return typeof loaded === "string" ? loaded : loaded.get(skillgrpSkillKey(skillId, level)) ?? null;
  };
  return {
    async hitTimeOfCast(skillId, level) {
      const read = await columnsOfSkill(skillId, level);
      if (typeof read === "string") return { status: "unresolved", reason: read };
      return read === null ? { status: "unresolved", reason: `skill-hit-time-unresolved:${skillId}:${level}` } : { status: "resolved", milliseconds: read.hitTimeMilliseconds };
    },
    async animationTokenOfSkill(skillId, level) {
      const read = await columnsOfSkill(skillId, level);
      if (typeof read === "string") return { status: "unresolved", reason: read };
      return read === null ? { status: "unresolved", reason: `skill-anim-token-unresolved:${skillId}:${level}` } : { status: "resolved", token: read.animationToken };
    },
  };
}
