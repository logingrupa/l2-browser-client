import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import { createSkillgrpCastColumns, type SkillgrpCastColumns } from "./skillgrpCastColumns";
import { createWeapongrpHandnessOfItem, type WeaponHandnessOfItem } from "./weapongrpHandness";

export interface ServedSkillCastTables extends SkillgrpCastColumns {
  readonly handnessOfItem: WeaponHandnessOfItem;
}

export function createServedSkillCastTables(readTable: ServedNativeTableReader, signal: AbortSignal): ServedSkillCastTables {
  return { ...createSkillgrpCastColumns(readTable, signal), handnessOfItem: createWeapongrpHandnessOfItem(readTable, signal) };
}
