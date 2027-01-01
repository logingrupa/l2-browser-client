import type { PawnLocomotionAnimationChoice } from "../assets/native/pawnLocomotionAnimationSelection";
import type { MeleeAttackActionState } from "./meleeAttackAction";
import type { PawnAnimationRate } from "./pawnMovementAnimationRates";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export const meleeAttackStopRw12Answer = "rea-deliveries/20261231-cast-attack-stop-rw12 (manifest 7699f5d8, Engine.dll 4dd2f63c) q2.json 3be5f877 claim RW12-2: "
  + "NActionStop 0x10630720 calls AttackStop 0x1062f880 for actions 1, 2 and 8, never for the throw action 7. When GetCurAnimName(0) equals "
  + "GetCurAtkAnimName() it calls PlayAnim(0, GetCurWaitAnimName(), +0x6b4, 0.1 from 0x1089df54, loop 1, type 0) from 0x1062f921; GetCurWaitAnimName "
  + "gives DeathWait once OnDie has set bDead before its NActionStop. In all 11 captured stops the request returned 1 and the Power Strike, Death or "
  + "Sit PlayAnim replaced it in the same packet or the next pawn tick, before a draw (events.json 01e78a49 sword states 3 and 5). The port records "
  + "the request and the clip that replaced it without playing it; it leaves the arrow item +0x668 alone and holds no projectile in the hand to destroy. "
  + "SS-2 q1 (rea-in 20261204-skill-attack-drop-ss2 q1.json cea2cd37, NActionStop at 0x1049c848) agrees: "
  + `${liveOfflineViewerCaptures} channel 0 read AtkWait_1HS_MFighter when the handler returned and SpAtk01_1HS_MFighter on the next tick (ss2-q1 67d8602d).`;

export const attackStopWaitTweenSeconds = Math.fround(0.1);

export interface PawnCurrentWaitAnimation {
  readonly choice: PawnLocomotionAnimationChoice;
  readonly rate: PawnAnimationRate;
}

export interface MeleeAttackStopWaitRequest {
  readonly stoppedAttackClip: string;
  readonly wait: PawnLocomotionAnimationChoice;
  readonly rate: PawnAnimationRate;
  readonly tweenSeconds: number;
  readonly loop: true;
  readonly replacedBy: string | null;
}

export function meleeAttackStopWaitRequestOf(action: MeleeAttackActionState, channelZeroClip: string | null,
  currentWaitAnimation: () => PawnCurrentWaitAnimation): MeleeAttackStopWaitRequest | null {
  if (action.process !== "SwordAttackProcess" && action.process !== "BowAttackProcess") return null;
  if (!("clip" in action) || action.clip !== channelZeroClip) return null;
  const { choice, rate } = currentWaitAnimation();
  return { stoppedAttackClip: action.clip, wait: choice, rate, tweenSeconds: attackStopWaitTweenSeconds, loop: true, replacedBy: null };
}

export function meleeAttackStopWaitRequestAfterClipStart(request: MeleeAttackStopWaitRequest | null, clip: string): MeleeAttackStopWaitRequest | null {
  return request !== null && request.replacedBy === null ? { ...request, replacedBy: clip } : request;
}
