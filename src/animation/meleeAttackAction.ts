import type { MeleeAttackAnimationChoice, MeleeAttackOnAttackRead } from "../assets/native/meleeAttackAnimationSelection";
import type { PrivateStoreAction } from "./privateStoreAction";

export const throwAttackEndAnswers = "rea-in/20261227-throw-end-ta1 (manifest 88a86060, Engine.dll 4dd2f63c)";
export const npcAttackAnswers = "rea-deliveries/20261230-npc-attacks-rw5 (manifest 9d717dde, Engine.dll 4dd2f63c)";
const bowAttackNoneClipUntracedReason = "bow-attack-none-clip-untraced";
export const attackProjectileArrivalUnportedReason = "attack-projectile-arrival-unported";

export type PawnNativeActionState =
  | { readonly process: "none"; readonly action: 0; readonly targetHeld: boolean }
  | { readonly process: "SwordAttackProcess"; readonly action: 1; readonly attackState: 1; readonly targetHeld: true }
  | { readonly process: "SwordAttackProcess"; readonly action: 1; readonly attackState: 3; readonly clip: string; readonly attackShotCount: number;
    readonly targetHeld: true }
  | { readonly process: "SwordAttackProcess"; readonly action: 1; readonly attackState: 5; readonly clip: string; readonly targetHeld: true }
  | { readonly process: "BowAttackProcess"; readonly action: 2; readonly attackState: 1; readonly targetHeld: true }
  | { readonly process: "BowAttackProcess"; readonly action: 2; readonly attackState: 4; readonly clip: string; readonly targetHeld: true }
  | { readonly process: "ThrowAttackProcess"; readonly action: 7; readonly attackState: 1; readonly targetHeld: true }
  | { readonly process: "ThrowAttackProcess"; readonly action: 7; readonly attackState: 4 | 6; readonly targetHeld: true }
  | { readonly process: "ThrowAttackProcess"; readonly action: 7; readonly attackState: 4; readonly clip: string; readonly targetHeld: true }
  | { readonly process: "private-store"; readonly action: PrivateStoreAction; readonly targetHeld: true }
  | { readonly process: "untraced"; readonly reason: string };

export const idleMeleeAttackAction: PawnNativeActionState = { process: "none", action: 0, targetHeld: false };
const actionClearedWithTargetHeld: PawnNativeActionState = { process: "none", action: 0, targetHeld: true };

export const meleeAttackActionSource = "The action is pawn +0x62c, the attack state the byte pawn +0x394 and the target pawn +0x63c; NActionProcess "
  + "0x10631df0 runs after UpdateMovementAnimation on every tick. With action 0 and the target still set it calls NActionStop at 0x10631e2f (returning to "
  + "0x10631e34), which clears the target and zeroes +0x640. OnAttack returns action 7 and attack state 1, and the TickSpecial of that same native tick "
  + "(NActionProcess return 0x105d2fd0) runs ThrowAttackProcess 0x1062e600 state 1, which sets state 4 whatever PlayAnim did; state 4 moves to state 6 "
  + "when GetCurAnimName(0) differs from GetCurAtkAnimName(), and state 6 under the same test writes attack state 0 (0x1062ee3f) and action 0 (0x1062ee46) "
  + "and leaves +0x63c and +0x640 alone. For a None Atk01AnimName[6] channel 0 keeps a clip that is not the attack clip, so state 4 reaches state 6 on "
  + "the next tick, through state 5 in the same call when the channel 0 frame passes the shot frame 0, and the action clears on the tick after; the port "
  + "holds attack state 1 from the attack event, runs state 1 on the first update after it as that TickSpecial, then takes those steps, and keeps no "
  + "throw item list. A pawn whose channel 0 holds no clip at all keeps state 4 until the next attack (NPC 20001 with item 2507 and no type 6 wait "
  + `name, ${npcAttackAnswers} q4.json 64a70d7b). With a playable Atk01AnimName[6] the live NPC 20296 with throw item 2507 went 1, 4, 5, 6, 0: state 4 `
  + "spawns the weapongrp projectile class (+0x120) of the right-hand item +0x6a0 at the effect frame, state 5 releases it at the end frame and state 6 "
  + "clears the action once another clip plays; the port spawns no projectile, so it holds state 4 while channel 0 plays the throw clip and clears the "
  + "action, target still set, on the first tick another clip plays. BowAttackProcess 0x10630e10 for action 2 reads Atk01AnimName[w] with no draw, "
  + "plays it and sets state 4 (state 4 creates the arrow, 5 releases it, 6 clears the action once another clip plays; live 20301 with a bow played atk01 "
  + "six times without an appRand call, q3.json 9dd21350); the port holds state 4 while channel 0 plays the bow clip and clears the action the same way. "
  + "SwordAttackProcess state 1 also runs in that first TickSpecial (the sword control run reads action 1, state 1 at OnAttack and "
  + "state 3 after the same tick's NActionProcess), so a None sword name holds action 1 through the first update's UpdateMovementAnimation and its "
  + "NActionStop clears action and target in that update. Every attack holds its action and state 1 from the attack event, and state 1 runs in the "
  + "first update after that update's channel 0 advance: at tick 1261 NActionProcess entered with channel 0 still on AtkWait_1HS_MFighter, its frame "
  + "advanced from 0.0592 at OnAttack to 0.0606, and left with Atk03_1HS_MFighter at frame -0.0217, last frame 0.978 (channel +0x14, 1 - 1/46, not the rate at +0xc, AR-1 q6.json 147189e0), state 3 and +0x640 1, so the drawn "
  + "clip, its cues and its end start one update after the event. State 1 draws appRand() % 3 and then reads CurWeaponType "
  + "(rea-in/20261204-attack-anim-q2b q1.json 8e038fc7), so the port reads the weapon type again in that update rather than keeping the attack "
  + "event's read. When another clip takes channel 0 between the event and that update (a targeted "
  + "skill cast, whose NActionStop 0x1049c848 sets attack state 0 in SS-2 q1, a preview or death), the port stops the action there without a draw. "
  + "An ExPlayAnimation clip does not stop it: OnPlayAnimation 0x1048db00 plays with no NActionStop and the action stayed unchanged live "
  + "(rea-deliveries/20261231-wait-movement-rw16 RW16-4 q4.json de0d3bf2, events.json a5741abb), so state 1 still draws over that clip. "
  + "SwordAttackProcess state 3 sets state 5 when channel 0 no longer plays CurAtkAnimName, and state 5 calls NActionStop at 0x10631c44 on the "
  + "same test, so a sword attack clears action and target together (rea-deliveries/20261231-clip-end-tick-rw18, manifest 8af7a434, q1.json "
  + "ba3ab26d). A clip without AttackShot notifies (+0x640 0 or -1) never leaves state 3, so it sets state 5 in its clip-end tick, after the wait "
  + "took channel 0, and stops one tick later, as NPC 30001 did live at ms 5232, 5238 and 5244 (" + npcAttackAnswers + " attack-ticks.jsonl). A clip "
  + "with AttackShots is in state 5 by its end in every RW-18 replay, so it stops in the clip-end tick after that tick's animation update, physics "
  + "and UpdateMovementAnimation; the port does not track its states 4 and 5 and stops it on the first tick channel 0 no longer holds the drawn clip. "
  + `(${throwAttackEndAnswers} q1.json 02fd00aa, q2.json 15df3598, q3.json f2f91222.) Live in the offline viewer with the MFighter weapon type byte `
  + "+0x71d forced to 6 and no WT_THROW item, two runs (dec27-throw.jsonl a2cf466d) read action 7, state 1 at OnAttack and after each native tick: action 7, "
  + "state 4, target set; action 7, state 6; action 0, state 0, target set; target cleared and +0x640 0, while channel 0 kept Wait_1HS_MFighter throughout. The +0x640 value -1 is "
  + "GetAtkShotNum's clip-not-found result (0x1062a136); no throw state reads it, and AnimNotify_AttackShot counts shots against it only for action 1 "
  + "(0x106bd16d). The earlier q2b-q2 log skipped the tick that cleared the action because it wrote a state row only when one of its chosen fields "
  + "changed and +0x394 was not among them.";

export const meleeAttackNActionStopSource = "OnDie 0x10490b50, and OnChangeWaitType 0x1049bbc0 past its same wait type check, call NActionStop "
  + "(0x1030bef6 to 0x10630720), which stops a running attack or cast and clears the action state, not movement; when an attack clip plays it first "
  + "requests the wait clip, which the handler's own clip replaces at once (rea-deliveries/20261229-sit-death-rw3, manifest 5184585a, q2.json "
  + "e3d9cae9). The port clears the action and the target, so no attack plays after death or a wait type change.";

export function pawnHoldsNativeAction(state: PawnNativeActionState): boolean {
  return state.process !== "none" && state.process !== "untraced";
}

export function meleeAttackActionAfterNActionStop(): PawnNativeActionState {
  return idleMeleeAttackAction;
}

export const magicCancelRw9Answers = "rea-deliveries/20261231-magic-cancel-rw9 (manifest 1af7fcfc, Engine.dll 4dd2f63c)";

export const meleeAttackMagicCancelSource = "MagicCancel 0x10512760, which OnReceiveMagicSkillCanceled 0x10489ae0 calls for any character the 0x49 "
  + "object id names, tests no action: it sets action +0x62c and target +0x63c to 0 and leaves the attack state +0x394, the shot counters +0x640 and "
  + "+0x644 and the projectile list +0x38c, so a sword attack cut before its AttackShot plays no hit and the next UpdateMovementAnimation starts "
  + `AtkWait at tween 0.2 (${magicCancelRw9Answers} q3.json, cases.json melee before and after the hit). The port clears the action and the target.`;

export function meleeAttackActionAfterMagicCancel(): PawnNativeActionState {
  return idleMeleeAttackAction;
}

export function meleeAttackActionAfterOnAttack(onAttack: MeleeAttackOnAttackRead): PawnNativeActionState {
  if (onAttack.status === "gap") return { process: "untraced", reason: onAttack.reason };
  switch (onAttack.process) {
    case "SwordAttackProcess": return { process: "SwordAttackProcess", action: 1, attackState: 1, targetHeld: true };
    case "BowAttackProcess": return { process: "BowAttackProcess", action: 2, attackState: 1, targetHeld: true };
    case "ThrowAttackProcess": return { process: "ThrowAttackProcess", action: 7, attackState: 1, targetHeld: true };
  }
}

function actionAfterStateOne(choice: MeleeAttackAnimationChoice, attackShotCountOfClip: (clip: string) => number): PawnNativeActionState {
  if (choice.status === "gap") return { process: "untraced", reason: choice.reason };
  switch (choice.process) {
    case "SwordAttackProcess": return choice.status === "keep-current" ? idleMeleeAttackAction
      : { process: "SwordAttackProcess", action: 1, attackState: 3, clip: choice.clip, attackShotCount: attackShotCountOfClip(choice.clip), targetHeld: true };
    case "BowAttackProcess": return choice.status === "keep-current" ? { process: "untraced", reason: bowAttackNoneClipUntracedReason }
      : { process: "BowAttackProcess", action: 2, attackState: 4, clip: choice.clip, targetHeld: true };
    case "ThrowAttackProcess": return choice.status === "keep-current" ? { process: "ThrowAttackProcess", action: 7, attackState: 4, targetHeld: true }
      : { process: "ThrowAttackProcess", action: 7, attackState: 4, clip: choice.clip, targetHeld: true };
  }
}

type SwordAttackActionPastStateOne = Exclude<Extract<PawnNativeActionState, { process: "SwordAttackProcess" }>, { attackState: 1 }>;

function swordAttackActionAfterNativeTick(state: SwordAttackActionPastStateOne, channelZeroClip: string | null): PawnNativeActionState {
  if (channelZeroClip === state.clip) return state;
  if (state.attackState === 3 && state.attackShotCount <= 0) return { process: "SwordAttackProcess", action: 1, attackState: 5, clip: state.clip, targetHeld: true };
  return idleMeleeAttackAction;
}

type ThrowAttackActionPastStateOne = Exclude<Extract<PawnNativeActionState, { process: "ThrowAttackProcess" }>, { attackState: 1 }>;

function throwAttackActionAfterNativeTick(state: ThrowAttackActionPastStateOne, channelZeroClip: string | null): PawnNativeActionState {
  if ("clip" in state) return channelZeroClip === state.clip ? state : actionClearedWithTargetHeld;
  if (state.attackState === 6) return actionClearedWithTargetHeld;
  return channelZeroClip === null ? state : { ...state, attackState: 6 };
}

export interface MeleeAttackChannelZeroRead {
  readonly clip: string | null;
  readonly replacedSinceAttackEvent: boolean;
  readonly attackShotCountOfClip: (clip: string) => number;
}

export function meleeAttackActionAfterNativeTick(state: PawnNativeActionState, channelZero: MeleeAttackChannelZeroRead,
  selectAttackInStateOne: () => MeleeAttackAnimationChoice): PawnNativeActionState {
  if (state.process === "none") return idleMeleeAttackAction;
  if (state.process === "untraced" || state.process === "private-store") return state;
  if (state.attackState === 1) {
    return channelZero.replacedSinceAttackEvent ? idleMeleeAttackAction : actionAfterStateOne(selectAttackInStateOne(), channelZero.attackShotCountOfClip);
  }
  switch (state.process) {
    case "SwordAttackProcess": return swordAttackActionAfterNativeTick(state, channelZero.clip);
    case "BowAttackProcess": return channelZero.clip === state.clip ? state : actionClearedWithTargetHeld;
    case "ThrowAttackProcess": return throwAttackActionAfterNativeTick(state, channelZero.clip);
  }
}
