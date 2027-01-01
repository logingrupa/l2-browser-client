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
  readonly magicType: number;
  readonly description: string | null;
}

export type SkillAnimationTokenRead =
  | { readonly status: "resolved"; readonly token: string }
  | { readonly status: "unresolved"; readonly reason: string };

type SkillAnimationTokenOfSkill = (skillId: number, level: number) => Promise<SkillAnimationTokenRead>;

export type SkillMagicTypeRead =
  | { readonly status: "resolved"; readonly magicType: number }
  | { readonly status: "unresolved"; readonly reason: string };

type SkillMagicTypeOfSkill = (skillId: number, level: number) => Promise<SkillMagicTypeRead>;

export type SkillDescriptionRead =
  | { readonly status: "resolved"; readonly description: string | null }
  | { readonly status: "unresolved"; readonly reason: string };

export type SkillDescriptionOfSkill = (skillId: number, level: number) => Promise<SkillDescriptionRead>;

export interface SkillgrpCastColumns {
  loadCastColumns(): Promise<void>;
  readonly hitTimeOfCast: SkillHitTimeOfCast;
  readonly animationTokenOfSkill: SkillAnimationTokenOfSkill;
  readonly magicTypeOfSkill: SkillMagicTypeOfSkill;
  loadedMagicTypeOfSkill(skillId: number, level: number): SkillMagicTypeRead | null;
  readonly descriptionOfSkill: SkillDescriptionOfSkill;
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

function readMagicType(row: Record<string, unknown>, rowProblem: ServedNativeTableRowProblem): number {
  const castStyle = row.cast_style;
  if (typeof castStyle !== "number" || !Number.isSafeInteger(castStyle) || castStyle < 0) throw rowProblem("has no non-negative integer cast_style");
  return castStyle;
}

function readDescription(row: Record<string, unknown>, rowProblem: ServedNativeTableRowProblem): string | null {
  const description = row.description;
  if (typeof description !== "string") throw rowProblem("has no description string");
  return description === "" ? null : description;
}

function castColumnsOfRows(rows: readonly unknown[], manifest: string): ReadonlyMap<string, SkillgrpCastColumnsOfSkill> {
  const columns = new Map<string, SkillgrpCastColumnsOfSkill>();
  rows.forEach((row: unknown, sourceOrder) => {
    const rowProblem = servedNativeTableRowProblem(manifest, sourceOrder);
    if (!isPlainRecord(row) || !isLineageIdentifierValue(row.skill_id) || !isLineageIdentifierValue(row.skill_level)) throw rowProblem("has no skill_id and skill_level");
    const castColumns = { hitTimeMilliseconds: readHitTimeMilliseconds(row, rowProblem), animationToken: readAnimationToken(row, rowProblem),
      magicType: readMagicType(row, rowProblem), description: readDescription(row, rowProblem) };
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
  let columns: SkillgrpCastColumnsLoad | null = null, settledColumns: ReadonlyMap<string, SkillgrpCastColumnsOfSkill> | string | null = null;
  const loadedColumns = () => columns ??= loadSkillgrpCastColumns(readTable, signal).then(loaded => { settledColumns = loaded; return loaded; });
  const magicTypeReadOf = (loaded: ReadonlyMap<string, SkillgrpCastColumnsOfSkill> | string, skillId: number, level: number): SkillMagicTypeRead => {
    if (typeof loaded === "string") return { status: "unresolved", reason: loaded };
    const read = loaded.get(skillgrpSkillKey(skillId, level));
    return read === undefined ? { status: "unresolved", reason: `skill-magic-type-unresolved:${skillId}:${level}` } : { status: "resolved", magicType: read.magicType };
  };
  const columnsOfSkill = async (skillId: number, level: number) => {
    const loaded = await loadedColumns();
    return typeof loaded === "string" ? loaded : loaded.get(skillgrpSkillKey(skillId, level)) ?? null;
  };
  return {
    async loadCastColumns() { await loadedColumns(); },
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
    async magicTypeOfSkill(skillId, level) { return magicTypeReadOf(await loadedColumns(), skillId, level); },
    loadedMagicTypeOfSkill: (skillId, level) => settledColumns === null ? null : magicTypeReadOf(settledColumns, skillId, level),
    async descriptionOfSkill(skillId, level) {
      const read = await columnsOfSkill(skillId, level);
      if (typeof read === "string") return { status: "unresolved", reason: read };
      return read === null ? { status: "unresolved", reason: `skill-description-unresolved:${skillId}:${level}` } : { status: "resolved", description: read.description };
    },
  };
}
