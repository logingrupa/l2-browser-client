import type { SkillCastHitOffsetAgentOfSkill } from "../../animation/skillCastHitOffset";
import type { CastSkillIndexRead } from "../../effects/castSkillIndex";
import { servedSkillCastHitOffsetAgents } from "../../effects/servedSkillEffectAgent";
import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import { createSkillgrpCastColumns, type SkillgrpCastColumns } from "./skillgrpCastColumns";
import { createWeapongrpHandnessOfItem, type WeaponHandnessOfItem } from "./weapongrpHandness";

export interface ServedSkillCastTables extends Omit<SkillgrpCastColumns, "effectAgentOfSkill"> {
  readonly hitOffsetAgentOfSkill: SkillCastHitOffsetAgentOfSkill;
  readonly handnessOfItem: WeaponHandnessOfItem;
}

export function createServedSkillCastTables(readTable: ServedNativeTableReader, castSkillIndex: CastSkillIndexRead, signal: AbortSignal): ServedSkillCastTables {
  const { effectAgentOfSkill, ...skillgrpColumns } = createSkillgrpCastColumns(readTable, signal);
  return { ...skillgrpColumns, hitOffsetAgentOfSkill: servedSkillCastHitOffsetAgents(effectAgentOfSkill, castSkillIndex),
    handnessOfItem: createWeapongrpHandnessOfItem(readTable, signal) };
}
