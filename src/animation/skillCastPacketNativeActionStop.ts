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

export function packetNativeActionStopOf(packet: SkillCastPacket, castStyle: SkillMagicTypeRead): SkillCastPacketNativeActionStop {
  if (packet.hitTimeMilliseconds < 0 || castStyle.status === "unresolved") return { stops: false, gap: null };
  return castStyle.magicType === castStyleWithoutMagicInfo ? { stops: false, gap: supersedingTypeZeroTransientCaseUnportedGap } : { stops: true, gap: null };
}

export function packetNativeActionStopAtReceipt(packet: SkillCastPacket, loadedMagicTypeOfSkill: LoadedMagicTypeOfSkill): SkillCastPacketNativeActionStop | null {
  if (packet.hitTimeMilliseconds < 0) return { stops: false, gap: null };
  const castStyle = loadedMagicTypeOfSkill(packet.skillId, packet.level);
  return castStyle === null ? null : packetNativeActionStopOf(packet, castStyle);
}
