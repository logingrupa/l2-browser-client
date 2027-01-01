import type { SkillMagicTypeRead } from "../assets/native/skillgrpCastColumns";
import type { WorldEvent } from "../world/worldTypes";
import { supersedingTypeZeroTransientCaseUnportedGap } from "./skillCastNativeActionStopGaps";
import { castStyleWithoutMagicInfo } from "./skillCastSchedule";

type SkillCastPacket = Pick<Extract<WorldEvent, { readonly type: "skill-cast" }>, "skillId" | "level" | "hitTimeMilliseconds">;

export interface SkillCastPacketNativeActionStop {
  readonly stops: boolean;
  readonly gap: string | null;
}

export type LoadedMagicTypeOfSkill = (skillId: number, level: number) => SkillMagicTypeRead | null;

function packetNativeActionStopOf(castStyle: SkillMagicTypeRead): SkillCastPacketNativeActionStop {
  if (castStyle.status === "unresolved") return { stops: false, gap: null };
  return castStyle.magicType === castStyleWithoutMagicInfo ? { stops: false, gap: supersedingTypeZeroTransientCaseUnportedGap } : { stops: true, gap: null };
}

export function packetNativeActionStopAtReceipt(packet: SkillCastPacket, loadedMagicTypeOfSkill: LoadedMagicTypeOfSkill): SkillCastPacketNativeActionStop {
  if (packet.hitTimeMilliseconds < 0) return { stops: false, gap: null };
  const castStyle = loadedMagicTypeOfSkill(packet.skillId, packet.level);
  if (castStyle === null) throw new Error(`MagicSkillUse ${packet.skillId}:${packet.level} arrived before the skillgrp cast columns loaded.`);
  return packetNativeActionStopOf(castStyle);
}

export function packetKeepsRunningCast(packet: SkillCastPacket, loadedMagicTypeOfSkill: LoadedMagicTypeOfSkill, casterDead: boolean): boolean {
  return casterDead || !packetNativeActionStopAtReceipt(packet, loadedMagicTypeOfSkill).stops;
}
