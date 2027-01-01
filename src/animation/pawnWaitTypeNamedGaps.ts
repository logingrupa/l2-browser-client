import { npcLocomotionAnswers, runWalkRateAnswers, type PawnLocomotionNamedGap } from "./pawnLocomotionNamedGaps";
import { nativeActionStopRw6Answers } from "./skillCastNativeActionStopGaps";

export const waitPoseAnswers = `${runWalkRateAnswers} q2.json ebae235e, pose-sequence.json 1b0bf2a4, rw2-pose.jsonl de646388`;

export const sitStandAnimRateUnservedGap: PawnLocomotionNamedGap = { name: "pawn-sit-stand-anim-rate-unserved", detail: "OnChangeWaitType plays "
  + "Sit[w] at GetSitAnimRate() and Stand[w] at GetStandAnimRate(), SitAnimRate and StandAnimRate per mesh type (live 1.2745 and 1.0131, pose-sequence "
  + "events 1 and 6). The recipe keeps them as unread rate rows (recipes/actors/character-animation-families.json meshTypes[].unreadRateRows) and no "
  + `served profile carries them, so Sit[w] and Stand[w] play at their source rate (${waitPoseAnswers}).` };

const updateMovementAnimTypeTwoUnportedGap: PawnLocomotionNamedGap = { name: "pawn-update-movement-anim-type-two-unported", detail: "A "
  + "moving pawn skips UpdateMovementAnimation only when UpdateMovementAnimType +0x710 is 2. Live, a type 2 Social_nod_MFighter held a move's run clip "
  + "back until its AnimEnd cleared +0x710 and the gate, and Run_1HS_MFighter then played in that AnimEnd tick (rea-deliveries/20261231-clip-end-tick-rw18, "
  + "manifest 8af7a434, clip-end-ticks.json 9b27a8c3). Every play-once clip ported here passes update type 1, so a move always breaks the gate." };

const waitPoseWeaponVariantsUncapturedGap: PawnLocomotionNamedGap = { name: "pawn-wait-pose-weapon-variants-uncaptured", detail: "Only the "
  + "no-weapon sit, stand and death clips were captured live (q2.json unresolved[1]); the port reads every [w] family from the served "
  + "animation families." };

export const sitDeathRw3Answers = "rea-deliveries/20261229-sit-death-rw3 (manifest 5184585a, Engine.dll 4dd2f63c)";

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
  + "+0x370 actors, pawn lights of type 2, the SpelledNEffect lists, User +0x1e0 and the "
  + "tween 0 wait request MagicStop makes only on a CastShort, CastMid, CastLong, CastEnd or MagicShot clip, which Death or Sit replaces in the "
  + "same call (wait pose blend not measured; none on MagicThrow or SpAtk) "
  + `(${sitDeathRw3Answers} q2.json e3d9cae9; ${nativeActionStopRw6Answers} q1, q2, q5, q9).` };

const remotePawnWaitTypeLocationSnapUnportedGap: PawnLocomotionNamedGap = { name: "remote-pawn-wait-type-location-snap-unported",
  detail: "OnChangeWaitType passes its location to AdjustPawnLocation 0x1048e300 before the same wait type check: another player's pawn that is "
    + "alive, more than 200 units from its feet in 3D and holds no reserved move points (+0x424 0) is moved there through FarMoveActor and placed on "
    + "the ground under it; the local player's pawn never moves (live: 150 units stayed, 250 snapped, dead stayed). The sandbox sends each "
    + `entity's own position, so the snap never triggers, and the port does not run it (${sitDeathRw3Answers} q6.json 6aaac43b).` };

export const waitMovementRw13Rw16Answers = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) and "
  + "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275), Engine.dll 4dd2f63c";

const movingWithoutMoveRecordGap: PawnLocomotionNamedGap = { name: "pawn-moving-without-move-record", detail: "An accepted move sets WaitType "
  + "0, 2 or 4 back to 1 with no Stand clip. A pawn set to run through set-animation, and every spawned pawn, moves with no move record "
  + "(createNativeSliceRuntime.ts), so its WaitType stays: a sitting pawn moves on its movement clips and stops back on SitWait[w], and a fake dead "
  + "player stays on DeathWait[w], frozen after two checks past frame 0 (bSameAnim)." };

const sameAnimExceptionsUnportedGap: PawnLocomotionNamedGap = { name: "pawn-same-anim-exceptions-unported", detail: "The port runs CheckSameAnim "
  + "0x1062a250 only for a player lying on DeathWait[w] past frame 0, dead or at WaitType 2: SamePoseStat counts two checks, then FreezeAnimAt holds "
  + "channel 0 and UpdateMovementAnimation returns at once. Not ported: the CLEAR for bRide, a missing mesh instance or not IsRendered (vtable +0x218, "
  + "so an off-screen corpse freezes here and not natively); Controller null; action 9 or 10 without 0x2000 holding SitWait[w] at WaitType 0 (the "
  + "private store); 0x400 or 0x800 holding any clip; the swim skip at Physics 3; the GL2UseSkipAnim and GL2KeepMinFrameRate return of 1. After an "
  + "unhold without a new clip only the wait rate check of UpdateMovementAnimation (SetAnimRate) resumes the clip, so with no served moveMultiplier "
  + `the clip stays frozen (${waitMovementRw13Rw16Answers}: RW13-1 q1.json 1ba48635, RW16-2 q2.json 1b9de641; ${sitDeathRw3Answers} q3.json 49298ae8).` };

const sameAnimLinkedSkeletalMeshSource = "CheckSameAnim walks the pawn+0x66c list from the last entry and takes the CLEAR, keeping SamePoseStat, "
  + "when an entry is a UExtraSkeletalMeshInstance whose 64-bit +0xb4|+0xb8 is 0 (je 0x1062a319); stock draws never set it (SetOwner 0x10363110 and "
  + "SetClient 0x10676800 ran 0 times in 7611 draws), and SetPawnResource fills that list only for players, from an armor _add cell with a mesh "
  + "(6408, the skirt on the seven female bodies) or a weapongrp row with add_bone (fishing rods 6529 to 6534 and 7560, bows 7575 to 7578 and 8220)";

const sameAnimLinkedMeshInstanceClassUnverifiedGap: PawnLocomotionNamedGap = { name: "pawn-same-anim-linked-mesh-instance-class-unverified",
  detail: `${sameAnimLinkedSkeletalMeshSource}. The port blocks the hold for every such item; the skirt FFighter_m013_l_ad00 and the bow `
  + "draconic_bow_m00_wp were seen as ExtraSkeletalMeshInstance, the fishing rods' instance class was not shown, and no dead player with a "
  + `linked mesh was captured (${waitMovementRw13Rw16Answers}: RW16-3 q3.json 085398d5, linked-mesh.json 6cef0415).` };

export function sameAnimLinkedSkeletalMeshUnreadGap(reasons: readonly string[]): PawnLocomotionNamedGap {
  return { name: "pawn-same-anim-linked-skeletal-mesh-unread", detail: `${sameAnimLinkedSkeletalMeshSource}. This player's armor or weapon read `
    + `is not resolved (${reasons.join(", ")}), so the port cannot tell whether the list holds an entry and lets the hold run `
    + `(${waitMovementRw13Rw16Answers}: RW16-3 q3.json 085398d5).` };
}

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

export const pawnWaitTypeStandingGaps: readonly PawnLocomotionNamedGap[] = [sitStandAnimRateUnservedGap, updateMovementAnimTypeTwoUnportedGap,
  waitPoseWeaponVariantsUncapturedGap, dieAbnormalAppendixAndWyvernUnportedGap, localPlayerStopMoveExtrasUnportedGap,
  nActionStopSkillCastUnportedGap, remotePawnWaitTypeLocationSnapUnportedGap, movingWithoutMoveRecordGap, sameAnimExceptionsUnportedGap,
  sameAnimLinkedMeshInstanceClassUnverifiedGap, teleportWaitTypeWriteUntracedGap, spawnWaitTypeUnservedGap];

const waitAnimationClipUnresolvedGapPrefix = "wait-anim-clip-unresolved";

export function waitAnimationClipUnresolvedGap(family: string, cause: string): PawnLocomotionNamedGap {
  return { name: `${waitAnimationClipUnresolvedGapPrefix}:${family}`, detail: `${cause}. The ${family} play failed, so APawn::PlayAnim 0x106a7c40 `
    + "left the gate clear; WaitType and bDead are written and the next UpdateMovementAnimation selects the current wait." };
}
