import { npcLocomotionAnswers, runWalkRateAnswers, type PawnLocomotionNamedGap } from "./pawnLocomotionNamedGaps";
import { nativeActionStopRw6Answers } from "./skillCastNativeActionStopGaps";

export const waitPoseAnswers = `${runWalkRateAnswers} q2.json ebae235e, pose-sequence.json 1b0bf2a4, rw2-pose.jsonl de646388`;

export const sitStandAnimRateUnservedGap: PawnLocomotionNamedGap = { name: "pawn-sit-stand-anim-rate-unserved", detail: "OnChangeWaitType plays "
  + "Sit[w] at GetSitAnimRate() and Stand[w] at GetStandAnimRate(), SitAnimRate and StandAnimRate per mesh type (live 1.2745 and 1.0131, pose-sequence "
  + "events 1 and 6). The recipe keeps them as unread rate rows (recipes/actors/character-animation-families.json meshTypes[].unreadRateRows) and no "
  + `served profile carries them, so Sit[w] and Stand[w] play at their source rate (${waitPoseAnswers}).` };

const updateMovementAnimTypeTwoUnportedGap: PawnLocomotionNamedGap = { name: "pawn-update-movement-anim-type-two-unported", detail: "A "
  + "moving pawn skips UpdateMovementAnimation only when UpdateMovementAnimType +0x710 is 2, which was read in code only (q2.json unresolved[1]). "
  + "Every play-once clip ported here passes update type 1, so a move always breaks the gate." };

const waitPoseWeaponVariantsUncapturedGap: PawnLocomotionNamedGap = { name: "pawn-wait-pose-weapon-variants-uncaptured", detail: "Only the "
  + "no-weapon sit, stand and death clips were captured live (q2.json unresolved[1]); the port reads every [w] family from the served "
  + "animation families." };

export const sitDeathRw3Answers = "rea-deliveries/20261229-sit-death-rw3 (manifest 5184585a, Engine.dll 4dd2f63c)";

const sitDeathAnimNpcUnportedGap: PawnLocomotionNamedGap = { name: "pawn-sit-death-anim-npc-unported", detail: "GetDeathAnimName 0x10614b70 "
  + "returns SitDeathAnimName (+0xe6c)[w] at WaitType 0 when the pawn has one, and GetDeathWaitAnimName 0x10614c60 returns SitDeathWaitAnimName "
  + "(+0xe8c)[w] the same way; GetCurWaitAnimName 0x10617200 checks bDead before WaitType. Only range_golem (LineageMonster.int) has these rows and "
  + "no player body does, so a player that dies sitting plays Death[w], then DeathWait[w], and keeps WaitType 0; the NPC rows are not ported "
  + `(${sitDeathRw3Answers} q1.json f388d0c2).` };

const dieAbnormalAppendixAndWyvernUnportedGap: PawnLocomotionNamedGap = { name: "pawn-die-abnormal-appendix-and-wyvern-unported",
  detail: "OnDie 0x10490b50 also calls DeleteAllAbnormalState 0x10313250 (the abnormal state objects +0x165c, AbnormalVisualEffectLifeTime +0x17d8 "
    + "to 0) and DeleteAllAppendixEffect 0x10305af1 (the appendix effects +0x1694, AppendixEffectType +0x17dc to 0), and a rider whose RidePawn +0x718 "
    + "has CurRideType +0x71c 2 (the wyvern) queues two actions; DisableSpineRotation 0x103141e6 does nothing in this build. No abnormal state, "
    + `appendix effect or mount is served, so none of them is ported (${sitDeathRw3Answers} q2.json e3d9cae9).` };

const localPlayerStopMoveExtrasUnportedGap: PawnLocomotionNamedGap = { name: "local-player-stop-move-extras-unported", detail: "The local "
  + "player's StopMove 0x1056d240 also calls DeleteLandMark(0), clears the keyboard, joypad and permanent move flags and, online, sends packet 0x48 "
  + "with position and yaw; OnChangeWaitType type 0 also resets keyboard moving or, online, sends FinishRotating and clears bTurning, and OnDie "
  + "clears bTurning (+0x6dc bit 1). The port clears only the move goal and the action, so none of them is ported "
  + `(${sitDeathRw3Answers} q2.json e3d9cae9).` };

const nActionStopSkillCastUnportedGap: PawnLocomotionNamedGap = { name: "pawn-nactionstop-skill-cast-unported", detail: "OnChangeWaitType, past "
  + "its same wait type check, and OnDie call NActionStop 0x10630720, whose action 5 call 0x103035b2 jumps to MagicStop 0x10512160. The port ends "
  + "the local player's skill cast there (native-action-stop: no later slice, AttackShot, stage 2 sound or shot effect; the EffectActor list is "
  + "destroyed, which cuts the voices it owns; the caster turn end restores the yaw rate; the handler clip keeps channel 0). Not ported: the "
  + "+0x370 actors, pawn lights of type 2, the SpelledNEffect lists, User +0x1e0, a waiting equip change applied by NPrimeActionEnd, and the "
  + "tween 0 wait request MagicStop makes only on a CastShort, CastMid, CastLong, CastEnd or MagicShot clip, which Death or Sit replaces in the "
  + "same call (wait pose blend not measured; none on MagicThrow or SpAtk) "
  + `(${sitDeathRw3Answers} q2.json e3d9cae9; ${nativeActionStopRw6Answers} q1, q2, q5, q9).` };

export const spawnedPawnHandlerStopsUnportedGap: PawnLocomotionNamedGap = { name: "spawned-pawn-handler-stops-unported", detail: "OnChangeWaitType, "
  + "past its same wait type check, and OnDie stop every pawn's movement through controller +0x320 (AController::StopMove 0x1056cdd0) and its "
  + "action through NActionStop. A spawned pawn gets no move record and runs no OnAttack, so the port stops only the local player "
  + `(${sitDeathRw3Answers} q2.json e3d9cae9). A spawned pawn set to run that dies keeps its run: Death[w] takes channel 0 and the next moving tick `
  + "plays Run[w] over it, which loops while the pawn is dead until a set-animation idle stops it and the stationary tick plays DeathWait[w]." };

const remotePawnWaitTypeLocationSnapUnportedGap: PawnLocomotionNamedGap = { name: "remote-pawn-wait-type-location-snap-unported",
  detail: "OnChangeWaitType passes its location to AdjustPawnLocation 0x1048e300 before the same wait type check: another player's pawn that is "
    + "alive, more than 200 units from its feet in 3D and holds no reserved move points (+0x424 0) is moved there through FarMoveActor and placed on "
    + "the ground under it; the local player's pawn never moves (live: 150 units stayed, 250 snapped, dead stayed). The sandbox sends each "
    + `entity's own position, so the snap never triggers, and the port does not run it (${sitDeathRw3Answers} q6.json 6aaac43b).` };

const movingWithoutMoveRecordGap: PawnLocomotionNamedGap = { name: "pawn-moving-without-move-record", detail: "An accepted move sets WaitType "
  + "0, 2 or 4 back to 1 with no Stand clip. A pawn set to run through set-animation, and every spawned pawn, moves with no move record "
  + "(createNativeSliceRuntime.ts), so its WaitType stays: a sitting pawn moves on its movement clips and stops back on SitWait[w], and a fake dead "
  + "player stays on DeathWait[w] once it is past frame 0 (bSameAnim)." };

const sameAnimExceptionsUnportedGap: PawnLocomotionNamedGap = { name: "pawn-same-anim-exceptions-unported", detail: "CheckSameAnim 0x1062a250 "
  + "sets bSameAnim (+0x164c bit 1) while a player lies on DeathWait past frame 0, dead or at WaitType 2, and UpdateMovementAnimation then returns at "
  + "once (live: a dead player played no turn). By the code it skips swimming pawns and pawns with bLongDeathWaitAnim (+0x164c bit 2), and also sets "
  + "bSameAnim for a sitting pawn on SitWait whose action state +0x62c is 9 or 10. No swim, bLongDeathWaitAnim or action state is served, so the "
  + `port stops only a dead or fake dead player on DeathWait[w] past frame 0 (${sitDeathRw3Answers} q3.json 49298ae8).` };

const teleportWaitTypeWriteUntracedGap: PawnLocomotionNamedGap = { name: "pawn-teleport-wait-type-write-untraced", detail: "The teleport "
  + "handler writes WaitType 0 (0x1049b9ac); when and what it plays is not traced, so a teleport leaves WaitType alone." };

export const npcDeadTeleportFallUnportedGap: PawnLocomotionNamedGap = { name: "npc-dead-teleport-fall-unported", detail: "OnMoveToLocation "
  + "0x104941f6 and the OnMoveToPawn, OnMoveToActor, OnMoveBackwardToLocation, OnFlyToLocation, OnValidateLocation, OnStopMove and AdjustPawnLocation "
  + "handlers return on bDead, so a dead pawn's move never reaches its locomotion and the port drops it at the input; UpdateMovementAnimation has no "
  + "bDead test on its moving path. OnTeleportToLocation 0x1049b7a0 has none either: it places a dead NPC 10 units above the sent point, the corpse "
  + "falls on FallAnimName[w] or WaitAnimName[w] for about 0.12 s, then returns to DeathWait[w] (live on 20001 and 30001). No NPC teleport is "
  + `served, so the fall is not ported (${npcLocomotionAnswers} q2.json b33b6a21).` };

const spawnWaitTypeUnservedGap: PawnLocomotionNamedGap = { name: "pawn-spawn-wait-type-unserved", detail: "NpcInfo 0x10495476 and CharInfo "
  + "0x10496521 write WaitType and only NpcInfo writes bDead (0x10495492); no entity field carries them yet, so every pawn spawns standing (WaitType "
  + "1) and alive, also after a CharInfo resend." };

export const pawnWaitTypeStandingGaps: readonly PawnLocomotionNamedGap[] = [sitStandAnimRateUnservedGap, sitDeathAnimNpcUnportedGap,
  updateMovementAnimTypeTwoUnportedGap, waitPoseWeaponVariantsUncapturedGap, dieAbnormalAppendixAndWyvernUnportedGap, localPlayerStopMoveExtrasUnportedGap,
  nActionStopSkillCastUnportedGap, remotePawnWaitTypeLocationSnapUnportedGap, movingWithoutMoveRecordGap, sameAnimExceptionsUnportedGap,
  teleportWaitTypeWriteUntracedGap, spawnWaitTypeUnservedGap];

const waitAnimationClipUnresolvedGapPrefix = "wait-anim-clip-unresolved";

export function waitAnimationClipUnresolvedGap(family: string, cause: string): PawnLocomotionNamedGap {
  return { name: `${waitAnimationClipUnresolvedGapPrefix}:${family}`, detail: `${cause}. The ${family} play failed, so APawn::PlayAnim 0x106a7c40 `
    + "left the gate clear; WaitType and bDead are written and the next UpdateMovementAnimation selects the current wait." };
}
