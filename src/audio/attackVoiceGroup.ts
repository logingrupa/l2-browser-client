import { equippedBodyPartItemIds } from "../assets/native/nativeEquippedBodyPartItems";
import type { WorldEntity } from "../world/worldTypes";

export interface AttackVoiceHandSlots {
  readonly rightHandness: number | null;
  readonly leftHandness: number | null;
  readonly shieldHandness: number | null;
}

export type AttackVoiceGroup =
  | { readonly status: "resolved"; readonly group: number }
  | { readonly status: "unresolved"; readonly reason: string };

export const attackVoiceGroupRuleSource =
  "verified-ca1 Confirmed :21-22: g = Pawn.CurWeaponType +0x71d; both weapons h10 0 gives 0, 3/3 gives 3, 7/7 gives 7, else 1; " +
  "right alone keeps h 0, 2, 4, 6, else 1; left h5 gives 5; shield h0 alone gives 1; empty gives 0";

const handHandness = 0;
const oneHandedGroup = 1;
const dualHandness = 3;
const dualFistHandness = 7;
const bowHandness = 5;
const shieldOnlyHandness = 0;
const rightHandnessKeptAsGroup: ReadonlySet<number> = new Set([0, 2, 4, 6]);

const resolvedGroup = (group: number): AttackVoiceGroup => ({ status: "resolved", group });

export function attackVoiceGroupOfHandSlots(slots: AttackVoiceHandSlots): AttackVoiceGroup {
  const { rightHandness, leftHandness, shieldHandness } = slots;
  if (rightHandness !== null && leftHandness !== null) {
    if (rightHandness === handHandness) return resolvedGroup(handHandness);
    if (rightHandness === dualHandness && leftHandness === dualHandness) return resolvedGroup(dualHandness);
    if (rightHandness === dualFistHandness && leftHandness === dualFistHandness) return resolvedGroup(dualFistHandness);
    return resolvedGroup(oneHandedGroup);
  }
  if (rightHandness !== null) return resolvedGroup(rightHandnessKeptAsGroup.has(rightHandness) ? rightHandness : oneHandedGroup);
  if (leftHandness !== null) {
    return leftHandness === bowHandness ? resolvedGroup(bowHandness)
      : { status: "unresolved", reason: `attack-voice-group-left-handness-unverified:${leftHandness}` };
  }
  if (shieldHandness !== null) {
    return shieldHandness === shieldOnlyHandness ? resolvedGroup(oneHandedGroup)
      : { status: "unresolved", reason: `attack-voice-group-shield-handness-unverified:${shieldHandness}` };
  }
  return resolvedGroup(handHandness);
}

export function attackVoiceGroupOfEntity(entity: Pick<WorldEntity, "equipment">): AttackVoiceGroup {
  const bodyPartItemIds = [...equippedBodyPartItemIds(entity.equipment).values()].sort((first, second) => first - second);
  if (bodyPartItemIds.length > 0) return { status: "unresolved", reason: `attack-voice-hand-slot-undecoded:${bodyPartItemIds.join(",")}` };
  return attackVoiceGroupOfHandSlots({ rightHandness: null, leftHandness: null, shieldHandness: null });
}
