import type { MeleeAttackAnimationChoice } from "../assets/native/meleeAttackAnimationSelection";

export const throwAttackEndAnswers = "rea-in/20261227-throw-end-ta1 (manifest 88a86060, Engine.dll 4dd2f63c)";
export const throwAttackPlayableClipCodeOnlyReason = "throw-attack-playable-clip-code-only";

export type MeleeAttackActionState =
  | { readonly process: "none"; readonly action: 0; readonly targetHeld: boolean }
  | { readonly process: "SwordAttackProcess"; readonly action: 1; readonly clip: string; readonly targetHeld: true }
  | { readonly process: "ThrowAttackProcess"; readonly action: 7; readonly attackState: 4 | 6; readonly targetHeld: true }
  | { readonly process: "untraced"; readonly reason: string };

export const idleMeleeAttackAction: MeleeAttackActionState = { process: "none", action: 0, targetHeld: false };

export const meleeAttackActionSource = "The action is pawn +0x62c, the attack state the byte pawn +0x394 and the target pawn +0x63c; NActionProcess "
  + "0x10631df0 runs after UpdateMovementAnimation on every tick. With action 0 and the target still set it calls NActionStop at 0x10631e2f (returning to "
  + "0x10631e34), which clears the target and zeroes +0x640. ThrowAttackProcess 0x1062e600 state 1 runs in the OnAttack tick and sets state 4 whatever "
  + "PlayAnim did; state 4 moves to state 6 when GetCurAnimName(0) differs from GetCurAtkAnimName(), and state 6 under the same test writes attack state 0 "
  + "(0x1062ee3f) and action 0 (0x1062ee46) and leaves +0x63c and +0x640 alone. For a None Atk01AnimName[6] channel 0 keeps a clip that is not the "
  + "attack clip, so state 4 reaches state 6 on the next tick, through state 5 in the same call when the channel 0 frame passes the shot frame 0, and the "
  + "action clears on the tick after; the port takes those steps and keeps no throw item list. SwordAttackProcess state 5 calls NActionStop at 0x10631c44 once channel 0 "
  + "no longer plays its clip, so a sword attack clears action and target together; the port runs that stop on the first tick channel 0 no longer holds the "
  + "drawn clip and does not separate sword states 3 and 5. A None sword name stops the action in the OnAttack tick. "
  + `(${throwAttackEndAnswers} q1.json 02fd00aa, q2.json 15df3598, q3.json f2f91222.) Live in the offline viewer with the MFighter weapon type byte `
  + "+0x71d forced to 6 and no WT_THROW item, two runs (dec27-throw.jsonl a2cf466d) read after each native tick: action 7, state 4, target set; action 7, "
  + "state 6; action 0, state 0, target set; target cleared and +0x640 0, while channel 0 kept Wait_1HS_MFighter throughout. The +0x640 value -1 is "
  + "GetAtkShotNum's clip-not-found result (0x1062a136); no throw state reads it, and AnimNotify_AttackShot counts shots against it only for action 1 "
  + "(0x106bd16d). The earlier q2b-q2 log skipped the tick that cleared the action because it wrote a state row only when one of its chosen fields "
  + "changed and +0x394 was not among them.";

export function meleeAttackActionAfterOnAttack(choice: MeleeAttackAnimationChoice): MeleeAttackActionState {
  if (choice.status === "gap") return { process: "untraced", reason: choice.reason };
  if (choice.process === "ThrowAttackProcess") {
    return choice.status === "play" ? { process: "untraced", reason: throwAttackPlayableClipCodeOnlyReason }
      : { process: "ThrowAttackProcess", action: 7, attackState: 4, targetHeld: true };
  }
  return choice.status === "play" ? { process: "SwordAttackProcess", action: 1, clip: choice.clip, targetHeld: true } : idleMeleeAttackAction;
}

export function meleeAttackActionAfterNativeTick(state: MeleeAttackActionState, channelZeroClip: string | null): MeleeAttackActionState {
  switch (state.process) {
    case "none": return idleMeleeAttackAction;
    case "SwordAttackProcess": return channelZeroClip === state.clip ? state : idleMeleeAttackAction;
    case "ThrowAttackProcess": return state.attackState === 4 ? { ...state, attackState: 6 } : { process: "none", action: 0, targetHeld: true };
    case "untraced": return state;
  }
}
