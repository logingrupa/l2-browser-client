import { meleeAttackBowActionUnportedReason, selectMeleeAttackAnimation, type MeleeAttackAnimationChoice } from "../assets/native/meleeAttackAnimationSelection";
import { memoizedAnimationFamilyClipsOrReason } from "../assets/native/nativeAnimationFamilyClips";
import { pawnPlayAnimNoneNameSource } from "../assets/native/pawnPlayAnimSequence";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { AssetPackage } from "../assets/package/readAssetPackage";

export const meleeAttackWeaponTypeFailedReason = "melee-attack-weapon-type-failed";

export interface MeleeAttackNamedGap {
  readonly name: string;
  readonly detail: string;
}

const meleeAttackAnimationGaps: readonly MeleeAttackNamedGap[] = [
  { name: "melee-attack-rate-tween-unported", detail: "PlayAnim takes the rate getRate[i](pawn) (0x10305e75, 0x103030c1, 0x1030be6f) scaled by pawn +0x6b0 and a tween "
    + "from the constant at 0x108a01b0; the getters are not traced to the authored Atk01 to Atk03AnimRate values and pawn +0x6b0 is not served, "
    + "so the chosen clip plays at its source rate with no tween." },
  { name: "attack-shot-count-unported", detail: "SwordAttackProcess stores GetAtkShotNum(name) 0x10312b84 at +0x640; it is not served, so every AttackShot notify of the chosen clip fires." },
  { name: meleeAttackBowActionUnportedReason, detail: "OnAttack 0x104979d4 sets action 2 for CurWeaponType 5 (WT_BOW); the process that NActionProcess runs for "
    + "action 2 is not traced, so a bow attack draws nothing and keeps the current sequence." },
  { name: "melee-attack-linked-pawn-unported", detail: "A linked pawn +0x718 can override action 7 and plays its own GetCurAtkAnimName; the adapter supplies no linked pawn." },
  { name: "melee-attack-six-draw-capture-pending", detail: "No live channel 0 capture of six consecutive 1HS attacks yet (q1.json unresolved)." },
  { name: "throw-attack-capture-pending", detail: "No live WT_THROW attack capture of channel 0 before and after the refused PlayAnim yet (q2.json unresolved)." },
];

const meleeAttackSelectionSource = "AttackPacket slot +0x12c dispatches OnAttack 0x10497900: action 1, or 2 for CurWeaponType 5, or 7 for CurWeaponType 6, and attack state 1. "
  + "SwordAttackProcess 0x10631f3b state 1 draws appRand() % 3 from the shared native stream over [Atk01, Atk02, Atk03]AnimName[CurWeaponType] and plays it on channel 0 "
  + "without loop; success sets state 3, failure calls NActionStop. ThrowAttackProcess 0x10631f7a plays Atk01AnimName[6] and sets state 4 either way "
  + `(rea-in/20261204-attack-anim-q2b q1.json 8e038fc7, q2.json 6d5485fa, manifest 61f0b2c9). ${pawnPlayAnimNoneNameSource}`;

export interface MeleeAttackAnimationInspection {
  readonly attacks: number;
  readonly last: MeleeAttackAnimationChoice | null;
  readonly namedGaps: readonly MeleeAttackNamedGap[];
  readonly source: string;
}

export interface MeleeAttackAnimation {
  select(isLoadedClip: (clip: string) => boolean): MeleeAttackAnimationChoice;
  inspection(): MeleeAttackAnimationInspection;
}

export interface MeleeAttackAnimationOptions {
  readonly pawnPackage: AssetPackage;
  readonly weaponType: () => WeaponAnimTypeRead | null;
  readonly appRand: () => number;
}

export function createMeleeAttackAnimation(options: MeleeAttackAnimationOptions): MeleeAttackAnimation {
  const families = memoizedAnimationFamilyClipsOrReason(options.pawnPackage, "melee-attack-families-unavailable");
  let attacks = 0, last: MeleeAttackAnimationChoice | null = null;
  return {
    select(isLoadedClip) {
      attacks += 1;
      const choice = selectMeleeAttackAnimation(options.weaponType(), families(), options.appRand);
      last = choice.status === "play" && !isLoadedClip(choice.clip) ? { status: "gap", reason: `melee-attack-clip-unlisted:${choice.clip}` } : choice;
      return last;
    },
    inspection: () => ({ attacks, last, namedGaps: meleeAttackAnimationGaps, source: meleeAttackSelectionSource }),
  };
}
