export interface SkillEffectComponentIdentity { readonly skillId: number; readonly level: number }
export interface CastSkillRecord {
  readonly id: string; readonly skillId: number; readonly level: number; readonly recordSource: string; readonly entry: Readonly<Record<string, unknown>>;
}
export type CastSkillIndex = ReadonlyMap<string, CastSkillRecord>;
export type CastSkillIndexRead =
  | { readonly status: "built"; readonly index: CastSkillIndex }
  | { readonly status: "refused"; readonly reason: string };
export type SkillEffectDispatchPath =
  | { readonly status: "agent" | "legacy"; readonly evidence: string }
  | { readonly status: "unresolved"; readonly reason: string };
type ResolvedSkillEffectDispatchPath = Extract<SkillEffectDispatchPath, { status: "agent" | "legacy" }>;

const skillEffectComponentIdPattern = /^interlude:skill:(0|[1-9]\d{0,8}):level:([1-9]\d{0,3}):(.+)$/;
const skillEffectDispatchPathOfRecordSource: ReadonlyMap<string, ResolvedSkillEffectDispatchPath> = new Map<string, ResolvedSkillEffectDispatchPath>([
  ["native-description-action", { status: "agent", evidence: "skillgrp description names a SkillVisualEffect whose CastingActions TriggerCasting 0x104ed05d "
    + "dispatches (LE-1 rea-in/20261201-le1 manifest b51b269a: Ice Bolt 1184:1 Notify from TriggerCasting 0x10511b30, live IMPORTA-PC 2026-12-02)" }],
  ["raw-source-dispatch", { status: "legacy", evidence: "empty skillgrp description, SkillEffectInit switch 0x104f2f65 (SS-1 q1 rea-in/20261204-skill-sound-ss1 "
    + "q1.json 6d72e54f: Power Strike 3:1 takes the legacy init path in the PC1 recording)" }],
]);
export const skillEffectDispatchPathGaps = ["skill-effect-agent-assignment-untraced:pawn+0x4f0"] as const;
const effectDispatchPathUnresolvedReason = "skill-effect-dispatch-path-unresolved";
const selectedSkillParameterPattern = /^(0|[1-9]\d{0,8}):([1-9]\d{0,3})$/;
export const reviewedPowerStrikeSkill: SkillEffectComponentIdentity = { skillId: 3, level: 1 };

const castSkillKey = (skillId: number, level: number) => `skill:${skillId}:${level}`;
const isEntry = (value: unknown): value is Readonly<Record<string, unknown>> & { readonly id: string } =>
  typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as { id?: unknown }).id === "string";

function parseSkillEffectComponentRecordId(id: string): (SkillEffectComponentIdentity & { readonly recordSource: string }) | null {
  const match = skillEffectComponentIdPattern.exec(id);
  return match ? { skillId: Number(match[1]), level: Number(match[2]), recordSource: match[3]! } : null;
}

export function parseSkillEffectComponentId(id: string): SkillEffectComponentIdentity | null {
  const parsed = parseSkillEffectComponentRecordId(id);
  return parsed === null ? null : { skillId: parsed.skillId, level: parsed.level };
}

export function buildCastSkillIndex(effectComponentRecords: readonly unknown[]): CastSkillIndex {
  const index = new Map<string, CastSkillRecord>();
  for (const entry of effectComponentRecords) {
    if (!isEntry(entry)) throw new Error("Cast skill index: an effect component record has no string id.");
    const identity = parseSkillEffectComponentRecordId(entry.id);
    if (identity === null) continue;
    const key = castSkillKey(identity.skillId, identity.level);
    const existing = index.get(key);
    if (existing) throw new Error(`Cast skill index: ${key} has two effect component records, ${existing.id} and ${entry.id}.`);
    index.set(key, { id: entry.id, ...identity, entry });
  }
  return index;
}

export function readCastSkillIndex(effectComponentRecords: readonly unknown[]): CastSkillIndexRead {
  try {
    return { status: "built", index: buildCastSkillIndex(effectComponentRecords) };
  } catch (error) {
    return { status: "refused", reason: error instanceof Error ? error.message : String(error) };
  }
}

export function lookupCastSkill(index: CastSkillIndex, skillId: number, level: number): CastSkillRecord | null {
  return index.get(castSkillKey(skillId, level)) ?? null;
}

export function skillEffectDispatchPathOf(index: CastSkillIndex, skill: SkillEffectComponentIdentity): SkillEffectDispatchPath {
  const record = lookupCastSkill(index, skill.skillId, skill.level);
  if (record === null) return { status: "unresolved", reason: `${effectDispatchPathUnresolvedReason}:no-effect-record:${skill.skillId}:${skill.level}` };
  return skillEffectDispatchPathOfRecordSource.get(record.recordSource)
    ?? { status: "unresolved", reason: `${effectDispatchPathUnresolvedReason}:record-source:${record.recordSource}` };
}

export function skillEffectDispatchPathWithoutIndex(failure: string): SkillEffectDispatchPath {
  return { status: "unresolved", reason: `${effectDispatchPathUnresolvedReason}:no-cast-skill-index:${failure}` };
}

export function selectedCastSkill(location: Pick<Location, "search"> | undefined): SkillEffectComponentIdentity | null {
  if (!location) return null;
  const values = new URLSearchParams(location.search).getAll("skill");
  if (values.length !== 1) return null;
  const match = selectedSkillParameterPattern.exec(values[0]!);
  return match ? { skillId: Number(match[1]), level: Number(match[2]) } : null;
}
