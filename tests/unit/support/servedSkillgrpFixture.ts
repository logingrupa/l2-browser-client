import { readFileSync } from "node:fs";
import type { ServedNativeTableRead } from "../../../src/assets/native/fetchServedNativeTable";
import { skillgrpTableId } from "../../../src/assets/native/skillgrpCastColumns";

export const servedSkillgrpManifest = "/l2/tables/c4cce5bd0d960eaaf9f62d62ded27e1ee42a83d5089ffec70c4f04532d4de1ec/skillgrp.json";
export const servedPowerStrikeRow = { skill_id: 3, skill_level: 1, hit_time: 1.0800000429153442, animation: "S", cast_style: 3, is_magic: 0, description: "" };
export const servedIceBoltRow = { skill_id: 1184, skill_level: 1, hit_time: 3.0999999046325684, animation: "f", cast_style: 1, is_magic: 1, description: "skill.el.1184" };

interface ServedSkillgrpRow {
  readonly skill_id: number;
  readonly skill_level: number;
  readonly hit_time: number;
  readonly animation: string;
  readonly cast_style: number;
}

export function servedSkillgrpRowOf(skillId: number, skillLevel: number): ServedSkillgrpRow {
  const document = JSON.parse(readFileSync(`public${servedSkillgrpManifest}`, "utf8")) as { records: { skill: ServedSkillgrpRow[] } };
  const row = document.records.skill.find(record => record.skill_id === skillId && record.skill_level === skillLevel);
  if (row === undefined) throw new Error(`The served skillgrp table has no ${skillId}:${skillLevel} row.`);
  return row;
}

export function skillgrpDocument(rows: readonly unknown[]) {
  return { kind: "native-table", recordCount: rows.length, records: { data: rows.length, skill: rows } };
}

export function servedSkillgrpTable(document: unknown, recordCount: number): ServedNativeTableRead {
  return { status: "converted", key: `table:${skillgrpTableId}`, bytes: new TextEncoder().encode(JSON.stringify(document)),
    record: { table: skillgrpTableId, manifest: servedSkillgrpManifest, manifestSha256: "c4cce5bd0d960eaaf9f62d62ded27e1ee42a83d5089ffec70c4f04532d4de1ec",
      manifestBytes: 1, recordCount, sourceSha256: "ab9b9849ff1012adb7bfdd95ae8b6e26115641e4b5aafb6e8af19bc9d7a54ded" } };
}
