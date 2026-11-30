import { equippedBodyPartItemIds } from "../assets/native/nativeEquippedBodyPartItems";
import type { WorldEntity } from "../world/worldTypes";

export type AttackVoiceGroup =
  | { readonly status: "resolved"; readonly group: number }
  | { readonly status: "unresolved"; readonly reason: string };

export const attackVoiceGroupRuleSource =
  "verified-ca1 Confirmed :21-22: g = Pawn.CurWeaponType +0x71d, and with no hand item g is 0 (WT_HAND, Corrected :34); " +
  "the handness rules wait for the hand slot decode, so a pawn with a body-part item stays unresolved";

const unarmedAttackVoiceGroup = 0;

export function undecodedHandSlotItemIds(entity: Pick<WorldEntity, "equipment">): readonly number[] {
  return [...equippedBodyPartItemIds(entity.equipment).values()].sort((first, second) => first - second);
}

export function attackVoiceGroupOfEntity(entity: Pick<WorldEntity, "equipment">): AttackVoiceGroup {
  const handSlotItemIds = undecodedHandSlotItemIds(entity);
  if (handSlotItemIds.length > 0) return { status: "unresolved", reason: `attack-voice-hand-slot-undecoded:${handSlotItemIds.join(",")}` };
  return { status: "resolved", group: unarmedAttackVoiceGroup };
}
