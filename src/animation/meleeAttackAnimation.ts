import {
  drawSwordAttackAnimation, readMeleeAttackOnAttack, readRangedAttackAnimation, type MeleeAttackAnimationChoice,
} from "../assets/native/meleeAttackAnimationSelection";
import { animationFamilyClipsOrUnavailableReason } from "../assets/native/nativeAnimationFamilyClips";
import { authoredAttackAnimationRateOfFamilyKey, type NativeAnimationRates } from "../assets/native/nativeProfileAnimationRates";
import { pawnPlayAnimNoneNameSource } from "../assets/native/pawnPlayAnimSequence";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";
import {
  attackProjectileArrivalUnportedReason, idleMeleeAttackAction, meleeAttackActionAfterMagicCancel, meleeAttackActionAfterNActionStop, meleeAttackActionAfterNativeTick, meleeAttackActionAfterOnAttack, meleeAttackActionSource,
  meleeAttackMagicCancelSource, meleeAttackNActionStopSource, npcAttackAnswers, throwAttackEndAnswers, type PawnNativeActionState, type MeleeAttackChannelZeroRead,
} from "./meleeAttackAction";
import {
  attackAnimRateUnservedGap, attackPlayAnimPacing, attackPlayRateSource, attackRateAnswers, attackSpeedRateUnservedGap,
  type AttackPlayAnimPacing, type AttackPlayAnimProcess,
} from "./meleeAttackPlayRate";
import type { PawnAnimationFamiliesOrFailure } from "./pawnLocomotionAnimation";
import { requireServedPawnSpeedRate } from "./servedPawnSpeedRate";
import { privateStoreReaderSource, type PrivateStoreAction } from "./privateStoreAction";
import {
  meleeAttackStopRw12Answer, meleeAttackStopWaitRequestAfterClipStart, meleeAttackStopWaitRequestOf, type MeleeAttackStopWaitRequest,
  type PawnCurrentWaitAnimation,
} from "./meleeAttackStopWaitRequest";

export const meleeAttackWeaponTypeFailedReason = "melee-attack-weapon-type-failed";

export interface MeleeAttackNamedGap {
  readonly name: string;
  readonly detail: string;
}

const attackShotCountSource = "GetAtkShotNum 0x1062a110 (called at 0x10312b84) takes only the clip name, finds it through the pawn's mesh instance and "
  + "counts the clip's UAnimNotify_AttackShot notifies: -1 without a mesh instance, channel or animation object for the clip, 0 for none; "
  + `MFighter gives 1 for Atk01 to Atk03_1HS, 2 for Atk01 and Atk02_Dual and 1 for Atk01_Bow (${attackRateAnswers} q3.json c8d18002). `
  + "SwordAttackProcess stores it at +0x640, the port's state 3 attackShotCount, counted from the served notify list that also times the shot cues; "
  + `AnimNotify_AttackShot adds one to +0x644 for action 1 only (0x106bd16d, ${throwAttackEndAnswers} q3.json f2f91222) and state 4 follows when `
  + "they are equal, so every AttackShot of the drawn clip fires. AttackShot::Notify 0x106bd0c0 returns at once when +0x640 is 0 or the action is not 1, "
  + "so a bow attack (action 2) runs no Action_Attack, plays no hit sound and leaves +0x644 0, and NPC 30001, whose attack clips carry no notifies, "
  + `went states 1, 3, 5 with no hit (${npcAttackAnswers} q1.json 1f8a96c3, q3.json 9dd21350).`;

const meleeAttackStandingGaps: readonly MeleeAttackNamedGap[] = [
  { name: "melee-attack-linked-pawn-unported", detail: "A linked pawn +0x718 can override action 7 and plays its own GetCurAtkAnimName; the adapter supplies no linked pawn." },
  { name: "melee-attack-stop-wait-drawn-without-a-replacing-cast", detail: "When an accepted MagicSkillUse stops the attack but starts no cast (cast speed 0, no "
    + "clip, a refused init), no clip replaces the AttackStop request, so the native client draws GetCurWaitAnimName at tween 0.1 from 0x1062f921 at once "
    + "(RW-12 q2, case f). The port hands channel 0 back to the next UpdateMovementAnimation, which plays the wait at tween 0.2." },
  { name: "bow-attack-arrow-item-unread", detail: "BowAttackProcess 0x10630e10 calls NActionStop when the arrow item +0x668 is 0; the adapter serves no arrow "
    + `item, so the port plays the bow clip as the live bow attackers with an arrow did (${npcAttackAnswers} q3.json 9dd21350).` },
  { name: attackProjectileArrivalUnportedReason, detail: "Bow state 4 creates the arrow from +0x668 and state 5 releases it; throw state 4 spawns the "
    + "weapongrp projectile class (+0x120) and mesh of the right-hand item +0x6a0, the NpcInfo right-hand id for an NPC, and state 5 releases it. On arrival "
    + "ANProjectile 0x104e2e30 asks the target for GetDefenseItemSound (or the shield, critical or soulshot sound) and GetDamageSound, 0.2 to 0.4 s after "
    + `release live (${npcAttackAnswers} q3.json 9dd21350, q4.json 64a70d7b). No projectile is ported, so a bow or throw attack plays its clip with no `
    + "arrow, spear or arrival hit sounds." },
  { name: "sword-attack-shot-states-four-and-five-untracked", detail: "AnimNotify_AttackShot sets SwordAttackProcess state 4 once +0x644 reaches "
    + `+0x640 (0x106bd16d, ${throwAttackEndAnswers} q3.json f2f91222), and state 4 sets state 5 once the frame passes the attack's effect frame `
    + "(rea-deliveries/20261231-clip-end-tick-rw18, manifest 8af7a434, q1.json ba3ab26d). The port keeps a clip with AttackShots in state 3 and stops "
    + "it in its clip-end tick, as every RW-18 replay with a shot did from state 5; a clip whose last AttackShot or effect frame falls after its end "
    + "would natively stop one tick later. The clip-end states 3 and 4 of such a clip were read in code only (q1.json unresolved[3])." },
];

const currentAttackNameDrawsUnobservableSource = "GetCurAtkAnimName 0x10616f90 returns the playing attack clip with no draw, else draws appRand() % 3 "
  + "only to compare that name with channel 0 at the end of an attack clip; the drawn name never matches and is never played, two draws for a melee "
  + "attack with an AttackShot, three without, one for a bow or throw ending in state 6. appRand is MSVC rand seeded by rdtsc at startup, so the draw "
  + "order cannot be observed and the port makes no such draw (rea-deliveries/20261231-attack-projectile-rw10, manifest 151e1fa9, q6.json ee72280a).";

const meleeAttackSelectionSource = "AttackPacket slot +0x12c dispatches OnAttack 0x10497900: action 1, or 2 for CurWeaponType 5, or 7 for CurWeaponType 6, and attack state 1. "
  + "OnAttack, SwordAttackProcess, GetAtkShotNum and the rate getters test no bNpc (+0x694) and no remote attacker, so the local player, a CharInfo "
  + "character and an NPC run the same path: live NPCs 20001 and 30001 drew appRand once per attack at 0x106319f4, NPC 20301 (1HS atk01, atk02, atk01) "
  + "played the clip of appRand % 3 every time, and a CharInfo MFighter drew 0, 2, 1, 2, 0, 1 for Atk01, Atk03, Atk02, Atk03, Atk01, Atk02_1HS_MFighter "
  + `(${npcAttackAnswers} q1.json 1f8a96c3, q2.json 5054b674). The bow reads Atk01AnimName[5] with no draw (q3.json 9dd21350). `
  + "APawn::EnableSpineRotation 0x1061c7d0, called at 0x10305579 before GetAtkShotNum, does nothing in this build and is left out (q5.json b0ce0c35). "
  + "SwordAttackProcess 0x10631f3b state 1 draws appRand() % 3 from the shared native stream over [Atk01, Atk02, Atk03]AnimName[CurWeaponType] and plays it on channel 0 "
  + "without loop (PlayAnim at 0x10631ab9 inside TickSpecial); success sets state 3, failure calls NActionStop. ThrowAttackProcess 0x10631f7a plays Atk01AnimName[6] and sets state 4 either way "
  + `(rea-in/20261204-attack-anim-q2b q1.json 8e038fc7, q2.json 6d5485fa, manifest 61f0b2c9). ${pawnPlayAnimNoneNameSource} Confirmed ${liveOfflineViewerCaptures}: `
  + "six sword attacks played Atk01, Atk01, Atk03, Atk01, Atk02, Atk01_1HS_MFighter, so the clip is drawn again on every attack and can repeat (q2b-q1 42dba21d); "
  + "with the weapon type forced to 6 OnAttack set action 7, no attack clip started, AtkWait_1HS_MFighter kept playing and the action ended with no AttackShot "
  + `(q2b-q2 88b33846). ${meleeAttackActionSource} ${meleeAttackNActionStopSource} ${meleeAttackStopRw12Answer} ${meleeAttackMagicCancelSource} ${privateStoreReaderSource} ${attackPlayRateSource} ${attackShotCountSource} ${currentAttackNameDrawsUnobservableSource}`;

export interface MeleeAttackClipPlay {
  readonly clip: string;
  readonly pacing: AttackPlayAnimPacing;
}

export interface MeleeAttackAnimationInspection {
  readonly attacks: number;
  readonly last: MeleeAttackAnimationChoice | null;
  readonly lastPlayAnim: MeleeAttackClipPlay | null;
  readonly attackSpeedRate: number | null;
  readonly action: PawnNativeActionState;
  readonly attackStopWaitRequest: MeleeAttackStopWaitRequest | null;
  readonly namedGaps: readonly MeleeAttackNamedGap[];
  readonly source: string;
}

export interface MeleeAttackChannelZeroStep {
  readonly action: PawnNativeActionState;
  readonly clipToPlay: MeleeAttackClipPlay | null;
}

export interface MeleeAttackNativeTick extends MeleeAttackChannelZeroRead {
  readonly isLoadedClip: (clip: string) => boolean;
}

export interface MeleeAttackAnimation {
  runOnAttack(): void;
  action(): PawnNativeActionState;
  tickNativeActionProcess(tick: MeleeAttackNativeTick): MeleeAttackChannelZeroStep;
  stopNativeAction(): void;
  noteChannelZeroClipStarted(clip: string): void;
  runMagicCancel(): void;
  holdPrivateStoreAction(action: PrivateStoreAction): void;
  setServedAttackSpeedRate(served: unknown): void;
  inspection(): MeleeAttackAnimationInspection;
}

export interface MeleeAttackAnimationOptions {
  readonly families: PawnAnimationFamiliesOrFailure;
  readonly weaponType: () => WeaponAnimTypeRead | null;
  readonly appRand: () => number;
  readonly animationRates: NativeAnimationRates | undefined;
  readonly currentWaitAnimation: () => PawnCurrentWaitAnimation;
}

function loadedClipChoiceOrGap(choice: MeleeAttackAnimationChoice, isLoadedClip: (clip: string) => boolean): MeleeAttackAnimationChoice {
  return choice.status === "play" && !isLoadedClip(choice.clip) ? { status: "gap", reason: `melee-attack-clip-unlisted:${choice.clip}` } : choice;
}

const playAnimProcessOfChoice = (choice: MeleeAttackAnimationChoice): AttackPlayAnimProcess =>
  choice.status !== "gap" && choice.process === "SwordAttackProcess" ? "melee" : "ranged";

export function createMeleeAttackAnimation(options: MeleeAttackAnimationOptions): MeleeAttackAnimation {
  const families = animationFamilyClipsOrUnavailableReason(options.families, "melee-attack");
  let attacks = 0, last: MeleeAttackAnimationChoice | null = null, lastPlayAnim: MeleeAttackClipPlay | null = null, action = idleMeleeAttackAction;
  let attackSpeedRate: number | null = null, channelZeroClip: string | null = null, attackStopWaitRequest: MeleeAttackStopWaitRequest | null = null;
  const playAnim = (choice: { readonly key: string; readonly clip: string }, process: AttackPlayAnimProcess): MeleeAttackClipPlay => {
    const authoredAttackAnimRate = authoredAttackAnimationRateOfFamilyKey(options.animationRates, choice.key);
    lastPlayAnim = { clip: choice.clip, pacing: attackPlayAnimPacing(process, authoredAttackAnimRate, attackSpeedRate) };
    return lastPlayAnim;
  };
  const selectAttackInStateOne = (): MeleeAttackAnimationChoice => {
    if (action.process === "SwordAttackProcess") return drawSwordAttackAnimation(families(), options.appRand, options.weaponType);
    if (action.process === "BowAttackProcess" || action.process === "ThrowAttackProcess") return readRangedAttackAnimation(families(), action.process, options.weaponType);
    throw new Error(`Attack state 1 runs no ${action.process} process.`);
  };
  const attackAnimRateUnserved = () => options.animationRates === undefined
    || (lastPlayAnim?.pacing.status === "unserved" && lastPlayAnim.pacing.missingInputs.includes(attackAnimRateUnservedGap.name));
  const namedGaps = (): readonly MeleeAttackNamedGap[] => [...(attackAnimRateUnserved() ? [attackAnimRateUnservedGap] : []),
    ...(attackSpeedRate === null ? [attackSpeedRateUnservedGap] : []), ...meleeAttackStandingGaps];
  return {
    runOnAttack() {
      attacks += 1;
      const onAttack = readMeleeAttackOnAttack(options.weaponType(), families());
      if (onAttack.status === "gap") last = onAttack;
      action = meleeAttackActionAfterOnAttack(onAttack);
    },
    action: () => action,
    tickNativeActionProcess(tick) {
      let clipToPlay: MeleeAttackClipPlay | null = null;
      action = meleeAttackActionAfterNativeTick(action, tick, () => {
        const selected = loadedClipChoiceOrGap(selectAttackInStateOne(), tick.isLoadedClip);
        last = selected;
        if (selected.status === "play") clipToPlay = playAnim(selected, playAnimProcessOfChoice(selected));
        return selected;
      });
      return { action, clipToPlay };
    },
    stopNativeAction() {
      attackStopWaitRequest = meleeAttackStopWaitRequestOf(action, channelZeroClip, options.currentWaitAnimation);
      action = meleeAttackActionAfterNActionStop();
    },
    noteChannelZeroClipStarted(clip) {
      channelZeroClip = clip;
      attackStopWaitRequest = meleeAttackStopWaitRequestAfterClipStart(attackStopWaitRequest, clip);
    },
    runMagicCancel() { action = meleeAttackActionAfterMagicCancel(); },
    holdPrivateStoreAction(storeAction) { action = { process: "private-store", action: storeAction, targetHeld: true }; },
    setServedAttackSpeedRate(served) { attackSpeedRate = requireServedPawnSpeedRate("attackSpeedRate", served); },
    inspection: () => ({ attacks, last, lastPlayAnim, attackSpeedRate, action, attackStopWaitRequest, namedGaps: namedGaps(), source: meleeAttackSelectionSource }),
  };
}
