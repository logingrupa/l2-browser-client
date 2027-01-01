import { pawnPlayAnimNoneNameSource } from "../assets/native/pawnPlayAnimSequence";
import { pawnRunStartSource } from "../scene/world/movement/core/pawnRunStart";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";
import { magicCancelRw9Answers } from "./meleeAttackAction";
import { runWalkRateAnswers } from "./pawnLocomotionNamedGaps";

export const pawnLocomotionSelectionSource = "UpdateMovementAnimation 0x10624cc0 runs each TickSpecial before NActionProcess. Ordinary stationary ground: "
  + "y = (Rotation.Yaw - saved yaw +0x173c) / (1000 dt) when dt != 0; |y| > 1 plays GetCurTurnAnimName() (TurnAnimName[w] +0x78c, getter 0x10617620) "
  + "on channel 0 when it differs, at rate pawn +0x6b4 with tween float 0.1 (0x1089df54); otherwise when elapsed move time +0x6c0 != 0 or channel 0 is not "
  + "GetCurWaitAnimName(), PlayAnim(0, wait, pawn +0x6b4, tween float 0.2 at 0x108a052c, loop), then elapsed move time 0. GetCurWaitAnimName 0x10617200 "
  + "for a standing pawn is AtkWaitAnimName[w] (+0x88c) while controller +0x41c bit 1 is set (AutoAttackStart 0x10488dc0 and an accepted OnAttack "
  + "0x10497983 set it, AutoAttackStop 0x10488e00 clears it), else WaitAnimName[w] (+0x86c). Moving ground: elapsed move time += dt; the walk gait "
  + "(controller +0x434 != 1) plays WalkAnimName[w] (+0x7ac) at GetWalkAnimRate() times pawn +0x6b4 when channel 0 differs, the run gait plays "
  + "WalkAnimName[w] until the run start limit and RunAnimName[w] (getter 0x10341640, +0x7cc) at GetRunAnimRate() times pawn +0x6b4 on the first tick "
  + `above it, both with tween float 0.1 (0x1089df54; ${runWalkRateAnswers} q4.json 55c00668); SetAnimRate runs only when the rate changed, and a None name or the name channel 0 already plays skips `
  + "PlayAnim but still reaches that rate check (wait 0x1062506a, turn 0x1062506f). The yaw is saved every tick, and the stationary +0x70c bit 0 "
  + "path (0x10624d26 to 0x10625144) plays nothing but still resets elapsed move time and saves the yaw (0x106256a9) "
  + `(rea-in/20261204-run-wait-rw1 q1.json 0bbdaec3, q2.json cff6a3a7, q3.json 09f3c723, q4.json a0868229, manifest 812a0cb7). ${pawnPlayAnimNoneNameSource} `
  + `Confirmed ${liveOfflineViewerCaptures} rw1-q1 5a41f521: with a sword, AutoAttackStart switched channel 0 from Wait_1HS_MFighter to `
  + "AtkWait_1HS_MFighter on the next pawn tick and AutoAttackStop switched it back on the next tick. " + pawnRunStartSource
  + " MagicCancel 0x10512760 tests no action: when channel 0 plays the CastShort, CastMid, CastLong, CastEnd or MagicShot name of the current weapon "
  + "type it plays PlayAnim(0, GetCurWaitAnimName(), +0x6b4, 0, 1, 0) at once, and it always clears +0x70c bit 0 (rea-deliveries/20261230-cast-stop-rw6 "
  + `q1, cases.json Ice Bolt cancel at 1500 ms, caller 0x105128a7; ${magicCancelRw9Answers} q3.json, q5.json: the throw atk01 of NPC 20296 equals its `
  + "MagicShot name and the atkwait cast slots of NPC 18013 match too, while a sword attack clip or SpAtk01 matches none and waits for the next "
  + "UpdateMovementAnimation). The moving test is the length of the whole Velocity (0x10624d46), not Acceleration or a move goal. At Physics 2 "
  + "with Velocity != 0 (0x10625210 to 0x106252ed) it plays FallAnimName[w] (+0x7ec) when not None, else WaitAnimName[w] (+0x86c), with "
  + "PlayAnim(0, clip, +0x6b4, tween float 0.1 at 0x1089df54, loop, type 0) every tick (caller 0x106252ef), tests no bDead and returns before the "
  + "+0x70c and +0x710 gate, elapsed move time and the yaw save; the teleport and landing ticks take the standing branch, DeathWait with tween 0.2 "
  + "(rea-deliveries/20261231-wait-movement-rw13 manifest af1319ef, RW13-8 q8.json b4864ea8, RW13-2 q2.json 6b70b5ba).";
