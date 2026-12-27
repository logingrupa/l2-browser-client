import {
  drawSwordAttackAnimation, meleeAttackBowActionUnportedReason, readMeleeAttackOnAttack, type MeleeAttackAnimationChoice,
} from "../assets/native/meleeAttackAnimationSelection";
import { memoizedAnimationFamilyClipsOrReason } from "../assets/native/nativeAnimationFamilyClips";
import { pawnPlayAnimNoneNameSource } from "../assets/native/pawnPlayAnimSequence";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";
import {
  idleMeleeAttackAction, meleeAttackActionAfterNativeTick, meleeAttackActionAfterOnAttack, meleeAttackActionSource, throwAttackEndAnswers,
  throwAttackPlayableClipCodeOnlyReason, type MeleeAttackActionState, type MeleeAttackChannelZeroRead,
} from "./meleeAttackAction";

export const meleeAttackWeaponTypeFailedReason = "melee-attack-weapon-type-failed";

export interface MeleeAttackNamedGap {
  readonly name: string;
  readonly detail: string;
}

const meleeAttackAnimationGaps: readonly MeleeAttackNamedGap[] = [
  { name: "melee-attack-rate-tween-unported", detail: "PlayAnim takes the rate getRate[i](pawn) (0x10305e75, 0x103030c1, 0x1030be6f) scaled by pawn +0x6b0 and a tween "
    + "from the constant at 0x108a01b0; the getters are not traced to the authored Atk01 to Atk03AnimRate values and pawn +0x6b0 is not served, "
    + "so the chosen clip plays at its source rate with no tween and starts at frame 0 on the first update, where the sword control run read frame -0.0217 "
    + "at rate 0.978 after PlayAnim (dec27-throw.jsonl a2cf466d tick 1261)." },
  { name: "attack-shot-count-unported", detail: "SwordAttackProcess stores GetAtkShotNum(name) 0x10312b84 at +0x640; it is not served, so every AttackShot notify of "
    + `the chosen clip fires. AnimNotify_AttackShot reads +0x640 only for action 1 (0x106bd16d, ${throwAttackEndAnswers} q3.json f2f91222).` },
  { name: meleeAttackBowActionUnportedReason, detail: "OnAttack 0x104979d4 sets action 2 for CurWeaponType 5 (WT_BOW); the process that NActionProcess runs for "
    + "action 2 is not traced, so a bow attack draws nothing, keeps the current sequence and leaves the action untraced." },
  { name: "melee-attack-linked-pawn-unported", detail: "A linked pawn +0x718 can override action 7 and plays its own GetCurAtkAnimName; the adapter supplies no linked pawn." },
  { name: "melee-attack-stop-wait-unported", detail: "SS-2 q1 (rea-in 20261204-skill-attack-drop-ss2 q1.json cea2cd37, manifest 1af05ad0, Engine.dll 4dd2f63c): "
    + "a targeted skill cast stops the attack through NActionStop at 0x1049c848, whose AttackStop requests a looping wait on channel 0 when channel 0 plays "
    + "GetCurAtkAnimName(), then sets attackState 0. The wait name comes from the 0x10306ee2 call at 0x1062f8c7, GetCurWaitAnimName, whose standing and combat stance "
    + "cases are ported (rea-in/20261204-run-wait-rw1 q1.json 0bbdaec3), but GetCurAtkAnimName is not tied to the drawn Atk clip and the skill cast clip "
    + "replaces channel 0 in the same update. So the attack clip keeps playing until the skill cast clip replaces it, with no wait between, while "
    + `${liveOfflineViewerCaptures} channel 0 read AtkWait_1HS_MFighter when the handler returned and SpAtk01_1HS_MFighter on the next tick (ss2-q1 67d8602d).` },
  { name: "throw-attack-forced-weapon-type-only", detail: `The WT_THROW captures ${liveOfflineViewerCaptures} forced the weapon type byte pawn +0x71d `
    + `to 6 (q2b-q2 88b33846), as did ${throwAttackEndAnswers} dec27-throw.jsonl a2cf466d; no real WT_THROW item was equipped (weapon item +0x6a0 0), so `
    + "no throw item spawned and no projectile flew, and the port spawns none." },
  { name: throwAttackPlayableClipCodeOnlyReason, detail: "With a playable Atk01AnimName[6] ThrowAttackProcess state 4 compares the channel 0 frame with "
    + "GetAttackEffFrame or the AttackShot notify time, adds the throw item from weapon item +0x6a0 and enters state 5, which releases it past "
    + `GetAttackEndEffFrame before state 6 (${throwAttackEndAnswers} q2.json 15df3598, 0x1062e77f, 0x1062eb91). That path is read from code only, so the `
    + "port plays such a clip once from the attack event, one update before a TickSpecial state 1 would, runs none of those states and names the action untraced." },
];

const meleeAttackSelectionSource = "AttackPacket slot +0x12c dispatches OnAttack 0x10497900: action 1, or 2 for CurWeaponType 5, or 7 for CurWeaponType 6, and attack state 1. "
  + "SwordAttackProcess 0x10631f3b state 1 draws appRand() % 3 from the shared native stream over [Atk01, Atk02, Atk03]AnimName[CurWeaponType] and plays it on channel 0 "
  + "without loop (PlayAnim at 0x10631ab9 inside TickSpecial); success sets state 3, failure calls NActionStop. ThrowAttackProcess 0x10631f7a plays Atk01AnimName[6] and sets state 4 either way "
  + `(rea-in/20261204-attack-anim-q2b q1.json 8e038fc7, q2.json 6d5485fa, manifest 61f0b2c9). ${pawnPlayAnimNoneNameSource} Confirmed ${liveOfflineViewerCaptures}: `
  + "six sword attacks played Atk01, Atk01, Atk03, Atk01, Atk02, Atk01_1HS_MFighter, so the clip is drawn again on every attack and can repeat (q2b-q1 42dba21d); "
  + "with the weapon type forced to 6 OnAttack set action 7, no attack clip started, AtkWait_1HS_MFighter kept playing and the action ended with no AttackShot "
  + `(q2b-q2 88b33846). ${meleeAttackActionSource}`;

export interface MeleeAttackAnimationInspection {
  readonly attacks: number;
  readonly last: MeleeAttackAnimationChoice | null;
  readonly action: MeleeAttackActionState;
  readonly namedGaps: readonly MeleeAttackNamedGap[];
  readonly source: string;
}

export interface MeleeAttackChannelZeroStep {
  readonly action: MeleeAttackActionState;
  readonly clipToPlay: string | null;
}

export interface MeleeAttackNativeTick extends MeleeAttackChannelZeroRead {
  readonly isLoadedClip: (clip: string) => boolean;
}

export interface MeleeAttackAnimation {
  runOnAttack(isLoadedClip: (clip: string) => boolean): MeleeAttackChannelZeroStep;
  tickNativeActionProcess(tick: MeleeAttackNativeTick): MeleeAttackChannelZeroStep;
  inspection(): MeleeAttackAnimationInspection;
}

export interface MeleeAttackAnimationOptions {
  readonly pawnPackage: AssetPackage;
  readonly weaponType: () => WeaponAnimTypeRead | null;
  readonly appRand: () => number;
}

function loadedClipChoiceOrGap(choice: MeleeAttackAnimationChoice, isLoadedClip: (clip: string) => boolean): MeleeAttackAnimationChoice {
  return choice.status === "play" && !isLoadedClip(choice.clip) ? { status: "gap", reason: `melee-attack-clip-unlisted:${choice.clip}` } : choice;
}

export function createMeleeAttackAnimation(options: MeleeAttackAnimationOptions): MeleeAttackAnimation {
  const families = memoizedAnimationFamilyClipsOrReason(options.pawnPackage, "melee-attack-families-unavailable");
  let attacks = 0, last: MeleeAttackAnimationChoice | null = null, action = idleMeleeAttackAction;
  return {
    runOnAttack(isLoadedClip) {
      attacks += 1;
      const onAttack = readMeleeAttackOnAttack(options.weaponType(), families());
      if (onAttack.status === "sword") { action = meleeAttackActionAfterOnAttack(onAttack); return { action, clipToPlay: null }; }
      const choice = onAttack.status === "throw" ? loadedClipChoiceOrGap(onAttack.choice, isLoadedClip) : onAttack;
      last = choice;
      action = meleeAttackActionAfterOnAttack(choice.status === "gap" ? choice : { status: "throw", choice });
      return { action, clipToPlay: choice.status === "play" ? choice.clip : null };
    },
    tickNativeActionProcess(tick) {
      let clipToPlay: string | null = null;
      action = meleeAttackActionAfterNativeTick(action, tick, curWeaponType => {
        const drawn = loadedClipChoiceOrGap(drawSwordAttackAnimation(curWeaponType, families(), options.appRand), tick.isLoadedClip);
        last = drawn;
        if (drawn.status === "play") clipToPlay = drawn.clip;
        return drawn;
      });
      return { action, clipToPlay };
    },
    inspection: () => ({ attacks, last, action, namedGaps: meleeAttackAnimationGaps, source: meleeAttackSelectionSource }),
  };
}
