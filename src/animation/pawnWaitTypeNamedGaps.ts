import { npcLocomotionAnswers, runWalkRateAnswers, type PawnLocomotionNamedGap } from "./pawnLocomotionNamedGaps";
import { nativeActionStopRw6Answers } from "./skillCastNativeActionStopGaps";
import { fallAnimationNameUnservedReason } from "../assets/native/pawnLocomotionAnimationSelection";
import { privateStoreTypeServedSource } from "../world/privateStoreType";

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

export const waitMovementRw13Rw16Answers = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) and "
  + "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275), Engine.dll 4dd2f63c";

const movementFollowupsRw24Answers = "rea-deliveries/20270101-movement-followups-rw24 (manifest 176fdfc5)";

export const onStopMoveRw24Source = `${movementFollowupsRw24Answers} RW24-1 q1.json aee3f7fc, `
  + "stop-remote-player.json addc10f0, Engine.dll 4dd2f63c UGameEngine::OnStopMove 0x10491c80: it returns for a dead pawn (Controller +0x41c bit 0, "
  + "0x10491c9e), runs AdjustPawnLocation with the packet point, then the controller's StopMove (Acceleration 0, DesiredRotation = Rotation, "
  + "velocity kept until the next physics step), and never reads the heading";

const dieAbnormalAppendixAndWyvernUnportedGap: PawnLocomotionNamedGap = { name: "pawn-die-abnormal-appendix-and-wyvern-unported",
  detail: "OnDie 0x10490b50 also calls DeleteAllAbnormalState 0x10313250 (the abnormal state objects +0x165c, AbnormalVisualEffectLifeTime +0x17d8 "
    + "to 0) and DeleteAllAppendixEffect 0x10305af1 (the appendix effects +0x1694, AppendixEffectType +0x17dc to 0), and a rider whose RidePawn +0x718 "
    + "has CurRideType +0x71c 2 (the wyvern) queues two actions; DisableSpineRotation 0x103141e6 does nothing in this build. The entity carries "
    + "the served abnormalVisualEffectType, but its consumer is pending (pawn-wait-abnormal-states-unported), so no pawn holds the state objects "
    + "or the lifetime DeleteAllAbnormalState clears; no appendix effect or mount is served. None of the three is ported "
    + `(${sitDeathRw3Answers} q2.json e3d9cae9).` };

const localPlayerStopMoveExtrasUnportedGap: PawnLocomotionNamedGap = { name: "local-player-stop-move-extras-unported", detail: "The port "
  + "runs StopMove as the move goal clear and, for the local player, one report-position with no cadence report after it. Native 0x48 goes "
  + "out inside StopMove, before PlayAnim (events.json case a, ms 807); the port queues the report with the stop-time feet and yaw and sends it on "
  + "the first advance with resident collision, so a StopMove while the cells load sends it late, and after a failed load never. "
  + "With no goal the yaw holds and no velocity is driven, which covers DesiredRotation = Rotation and Acceleration 0. Native 0x48 sends the "
  + "cylinder centre truncated by ftol 0x107a6660 and the raw Rotation.Yaw (case a [72,10555,95034,-3429,0,0], floor 23 lower); the "
  + "port sends f32 feet and a 16-bit yaw. OnTeleportToLocation runs StopMove before FarMoveActor, but the port places the pawn first, so a "
  + "teleport's report carries the placed location. A stop record of the local player still turns it to the record heading, which the sandbox "
  + "sends to face an attack target, while OnStopMove never reads the heading (RW24-1). Not ported: DeleteLandMark(0), the +0xa08 and +0xa18 keyboard, joypad and permanent bits, "
  + "the camera walk AirSpeed and Destination, and the base clears of bNotRotationMoving, bIsWalking (+0x14e8 bit 2), +0x2f8 bit 14, pawn +0x88 "
  + "bit 0, Focus, FocalPoint, MoveTarget and ReservedMove*; remote pawns run AController::StopMove on sit, stand, die and teleport (callers "
  + "0x1049bc32, 0x10490be3 and 0x1049b84f, 78 NPC teleport rows in events.json) but serve no goal, so the port skips it; a teleport's "
  + "placement still clears the presenter goal. StopMove does not clear bTurning (+0x6dc bit 1): OnChangeWaitType type 0 sends "
  + "FinishRotating 0x4b and clears it at 0x1049bcae, and OnDie clears it; the port has no turning flag "
  + `(${sitDeathRw3Answers} q2.json e3d9cae9; ${waitMovementRw13Rw16Answers}: RW13-9 q9.json cb42b4bc, events.json 399213bf, RW13-8 q8.json b4864ea8).` };

const nActionStopSkillCastUnportedGap: PawnLocomotionNamedGap = { name: "pawn-nactionstop-skill-cast-unported", detail: "OnChangeWaitType, past "
  + "its same wait type check, and OnDie call NActionStop 0x10630720, whose action 5 call 0x103035b2 jumps to MagicStop 0x10512160. The port ends "
  + "the local player's skill cast there (native-action-stop: no later slice, AttackShot, stage 2 sound or shot effect; the EffectActor list is "
  + "destroyed, which cuts the voices it owns; the caster turn end restores the yaw rate; the handler clip keeps channel 0). Not ported: the "
  + "+0x370 actors, pawn lights of type 2, the SpelledNEffect lists, User +0x1e0 and the "
  + "tween 0 wait request MagicStop makes only on a CastShort, CastMid, CastLong, CastEnd or MagicShot clip, which Death or Sit replaces in the "
  + "same call (wait pose blend not measured; none on MagicThrow or SpAtk) "
  + `(${sitDeathRw3Answers} q2.json e3d9cae9; ${nativeActionStopRw6Answers} q1, q2, q5, q9).` };

const adjustPawnLocationFarMoveUnportedGap: PawnLocomotionNamedGap = { name: "adjust-pawn-location-far-move-unported",
  detail: "The movement presenter runs AdjustPawnLocation 0x1048e300 on a change-wait-type, a move origin and a stop (adjustPawnLocationToServerPoint). "
    + "Not ported: the FindSpot and encroachment refusal of FarMoveActor 0x105c0360 (a snap into a static mesh, time 0 at the trace start, stayed "
    + "put natively and moves in the port), bJustTeleported, SetZone and the attached actors; ReservedMovePoint +0x424, which nothing in Engine.dll "
    + "adds to. Environment +0x778 is not served, so a pawn in the swimming or flying mode takes the point, an inference from the live water case "
    + "(falling, Environment 0, traced); the stop snap was live only on flat terrain (q1.json unresolved[2]). A move of a pawn whose spawn trace has not run still places it at the move origin with no trace; a trace onto a cell "
    + "that is not resident puts the feet on the server point and holds the pawn until the cell is resident, then traces (native traces at once, "
    + "with the level loaded); later records measure the 200 units from there, and outside every cell footprint the pawn stays held on the point "
    + "as collision-cell-absent. The 200, 20, 30, 30 and 30 are code rows until the movement "
    + `recipe promotes them (${waitMovementRw13Rw16Answers}: RW13-6 q6.json f3608ac2, events.json 399213bf; ${sitDeathRw3Answers} q6.json 6aaac43b; `
    + `${onStopMoveRw24Source}).` };

const movingWithoutMoveRecordGap: PawnLocomotionNamedGap = { name: "pawn-moving-without-move-record", detail: "An accepted move sets WaitType "
  + "0, 2 or 4 back to 1 with no Stand clip. A pawn set to run through set-animation, and every spawned pawn, moves with no move record "
  + "(createNativeSliceRuntime.ts), so its WaitType stays: a sitting pawn moves on its movement clips and stops back on SitWait[w], and a fake dead "
  + "player stays on DeathWait[w], frozen after two checks past frame 0 (bSameAnim)." };

const sameAnimExceptionsUnportedGap: PawnLocomotionNamedGap = { name: "pawn-same-anim-exceptions-unported", detail: "The port runs CheckSameAnim "
  + "0x1062a250 for a player lying on DeathWait[w] past frame 0, dead or at WaitType 2, and for a pawn with the private store action 9 or 10 sitting "
  + "on SitWait[w] past frame 0 at WaitType 0: SamePoseStat counts two checks, then FreezeAnimAt holds channel 0 and UpdateMovementAnimation returns "
  + "at once. Not ported: the CLEAR for bRide, a missing mesh instance or not IsRendered (vtable +0x218, so an off-screen corpse freezes here and "
  + "not natively); Controller null; CheckAbnormalState(0x2000), BIGHEAD by its class name, which turns the store hold off: it reads the abnormal "
  + "state objects +0x165c, which follow the mask +0x17d0 one tick after the packet, and no abnormal visual effect mask is served, so a store pawn "
  + "always holds (RW13-4 q4.json d9722bb9); 0x400 or 0x800 holding any clip; the swim skip at Physics 3; the GL2UseSkipAnim and GL2KeepMinFrameRate "
  + "return of 1. After an unhold without a new clip only the wait rate check of UpdateMovementAnimation (SetAnimRate) resumes the clip, so with no "
  + `served moveMultiplier the clip stays frozen (${waitMovementRw13Rw16Answers}: RW13-1 q1.json 1ba48635, RW16-1 q1.json 21044deb, RW16-2 q2.json `
  + `1b9de641; ${sitDeathRw3Answers} q3.json 49298ae8).` };

const sameAnimLinkedSkeletalMeshSource = "CheckSameAnim walks the pawn+0x66c list from the last entry and takes the CLEAR, keeping SamePoseStat, "
  + "when an entry is a UExtraSkeletalMeshInstance whose 64-bit +0xb4|+0xb8 is 0 (je 0x1062a319); stock draws never set it (SetOwner 0x10363110 and "
  + "SetClient 0x10676800 ran 0 times in 7611 draws), and SetPawnResource fills that list only for players, from an armor _add cell with a mesh "
  + "(6408, the skirt on the seven female bodies) or a weapongrp row with add_bone (fishing rods 6529 to 6534 and 7560, bows 7575 to 7578 and 8220)";

const sameAnimLinkedMeshOtherItemsUncapturedGap: PawnLocomotionNamedGap = { name: "pawn-same-anim-linked-mesh-other-items-uncaptured",
  detail: `${sameAnimLinkedSkeletalMeshSource}. The port blocks the hold for every such item. Live dead players confirm it for the bow 7575 `
  + "and the fishing rod 6529 in the CharInfo two-hand field, read linked through their weapongrp add_bone rows, and for a linked read of the "
  + "skirt 6408 on FFighter, whose armor route stays unresolved while its mesh pairing is undecoded: +0xb4|+0xb8 stayed 0, +0x164c and +0x16c4 "
  + "stayed 0 and DeathWait[w] looped at rate 15 "
  + "in all 428, 375 and 470 wait ticks, while the sword control froze 31 ticks (0.21 s) into DeathWait_MFighter; turned at 20000 units a second, "
  + "the linked corpses played TurnAnimName[w] (Walk_Bow_MFighter, Walk_Pole_MFighter, Walk_1HS_FFighter) and went back to DeathWait[w], the "
  + "frozen one kept its pose. The other rods (6530 to 6534, 7560), bows (7576 to 7578, 8220) and the skirt on the six other female bodies "
  + "were not captured; the dead players ran with the stock GPU skinning on, and RW16-3 covers the other setting "
  + `(${movementFollowupsRw24Answers} RW24-3 q3.json b01622c5 unresolved[0] and unresolved[1], `
  + `dead-with-linked-mesh.json 1ed26e41; ${waitMovementRw13Rw16Answers}: RW16-3 q3.json 085398d5, linked-mesh.json 6cef0415).` };

export function sameAnimLinkedSkeletalMeshUnreadGap(reasons: readonly string[]): PawnLocomotionNamedGap {
  return { name: "pawn-same-anim-linked-skeletal-mesh-unread", detail: `${sameAnimLinkedSkeletalMeshSource}. This player's armor or weapon read `
    + `is not resolved (${reasons.join(", ")}), so the port cannot tell whether the list holds an entry and lets the hold run `
    + `(${waitMovementRw13Rw16Answers}: RW16-3 q3.json 085398d5).` };
}

const teleportRw13Source = `${waitMovementRw13Rw16Answers}: RW13-8 q8.json b4864ea8`;

const teleportOwnPawnSeamlessUnportedGap: PawnLocomotionNamedGap = { name: "pawn-teleport-own-pawn-seamless-unported", detail: "Only the "
  + "player's own pawn in seamless mode runs 0x1049b8dc to 0x1049b9c0 of OnTeleportToLocation 0x1049b7a0: the fade or L2_Teleport, "
  + "ResetMusicControll (+0x328), the observer +0xa48 and WaitType 4 to 0 at 0x1049b9ac. Any other teleport calls FarMoveActor and returns, so it "
  + `writes no WaitType; the port writes none for any pawn (${teleportRw13Source}).` };

const teleportSelectedActorClearUnportedGap: PawnLocomotionNamedGap = { name: "pawn-teleport-selected-actor-clear-unported", detail: "A "
  + "teleport of a pawn with a controller calls SetSelectedActor(0) (vtable +0x360) before StopMove and clears bAttackIntend (+0x41c bit 2) "
  + "before NActionStop. The port runs StopMove and NActionStop, but neither the selected actor nor bAttackIntend has an owner, so both stay "
  + `(${teleportRw13Source}).` };

const teleportTickPhysicsOrderGap: PawnLocomotionNamedGap = { name: "pawn-teleport-tick-physics-order", detail: "OnTeleportToLocation "
  + "leaves Physics 1 (events.json 4110 ms physics34 1); the next pawn tick shows Physics 2 with velocity 0 and no base (ticks.jsonl tick 1052), "
  + "and the fall velocity starts one tick later (tick 1053, v.z -5.248). What sets Physics 2 with no motion is not traced, so the port sets "
  + `the fall in the handler and the first advance already moves the pawn, one tick early (${teleportRw13Source}).` };

const fallRateWaterVolumeUnmodelledGap: PawnLocomotionNamedGap = { name: "pawn-fall-rate-water-volume-unmodelled", detail: "The Physics 2 "
  + "branch of UpdateMovementAnimation (0x10625210 to 0x106252ed) scales the rate +0x6b4 by clamp(1 - 0.5 * +0x300 / H, 0, 1) when "
  + `PhysicsVolume +0x4c0 bit 0 is set and H != 0. No physics volume flag is modelled, so the fall plays at +0x6b4 (${teleportRw13Source}).` };

export const fallAnimNameUnservedGap: PawnLocomotionNamedGap = { name: fallAnimationNameUnservedReason, detail: "The Physics 2 branch "
  + "of UpdateMovementAnimation (0x10625210 to 0x106252ed) plays FallAnimName[w] (+0x7ec, property-names.json f11ccd87) when it is not None, else "
  + "WaitAnimName[w] (+0x86c). This pawn's animation families serve no FallAnimName row, so None cannot be told from a name, and every falling tick "
  + `keeps the clip channel 0 already plays (${teleportRw13Source}).` };

export const npcTeleportUnservedGap: PawnLocomotionNamedGap = { name: "npc-teleport-unserved", detail: "OnMoveToLocation 0x104941f6 "
  + "and the OnMoveToPawn, OnMoveToActor, OnMoveBackwardToLocation, OnFlyToLocation, OnValidateLocation, OnStopMove and AdjustPawnLocation "
  + "handlers return on bDead, so the movement presenter drops a dead pawn's move and stop records and its AdjustPawnLocation. OnTeleportToLocation 0x1049b7a0 has no bDead test: it places a dead NPC at f32((H + 10) + z), the corpse falls on FallAnimName[w] or WaitAnimName[w] with tween 0.1 for about "
  + "0.12 s, then DeathWait[w] returns with tween 0.2 (live on 20001 and 30001). The port runs that teleport and fall for any pawn, but the sandbox "
  + `sends a TeleportToLocation only for the local player, so no NPC teleport is served (${teleportRw13Source}; ${npcLocomotionAnswers} q2.json b33b6a21).` };

export const npcStopMoveControllerTurnUnverifiedGap: PawnLocomotionNamedGap = { name: "npc-stop-move-controller-turn-unverified", detail: "StopMove "
  + "0x47 never reads its heading for any pawn, and OnStopMove calls the controller's StopMove (vtable +0x320), which in AController::StopMove "
  + "0x1056cdd0 sets MoveTarget and Focus to null, FocalPoint to the pawn's location, DesiredRotation to Rotation and bRotateToDesired to 0. "
  + "No turn target outlives the stop, so the port holds an NPC's yaw where the stop finds it and keeps no move heading to finish the turn "
  + "toward. Only player pawns were run, where APlayerController::Tick turns the pawn only while a latent action runs (0x105d5246); the "
  + "AController and AIController tick 0x105d2110 has no such test, so what turns an NPC after the stop, if anything, is unverified "
  + `(${onStopMoveRw24Source}, unresolved[1]).` };

const spawnWaitTypeUnservedGap: PawnLocomotionNamedGap = { name: "pawn-spawn-wait-type-unserved", detail: "NpcInfo 0x10495476 and CharInfo "
  + "0x10496521 write WaitType and only NpcInfo writes bDead (0x10495492); no entity field carries them yet, so every pawn spawns standing (WaitType "
  + "1) and alive, also after a CharInfo resend." };

const privateStoreReaderLimitsGap: PawnLocomotionNamedGap = { name: "pawn-private-store-reader-limits", detail: "Every update event "
  + "re-sends the whole entity, so the port runs the UserInfo and CharInfo store reader on a spawn with a served privateStoreType and on a change of "
  + "the served value only; a resend of the same type, which natively runs NActionStop again and sets 9 or 10 again, is not modelled. The +0x62c "
  + "writers that skip NActionStop are not in the action owner: OnReceiveMagicSkillUse 5 (0x1049c929, 0x1049ce2e, 0x1049d16c), OnSkillRemainSec 5 "
  + "(0x1048b781), MagicProcess 0x10511ec4, SpelledTargetDestroyNotify 0x10513043 and the UInput::Exec debug commands (action-writers.json eb69d1e9). "
  + "Whether a live server sends UserInfo with type 7 to an observer was not seen, and the UI call at the start of the observer handlers 0x1049e130 "
  + "and 0x1049e430 was skipped (q1.json unresolved[0] and unresolved[1]); the adapter serves no ObserverStart 0xdf or ObserverEnd 0xe0, which leave "
  + "+0x62c alone. No store case replays a move record, and the port's move runs no NActionStop, so a move keeps action 9 or 10 "
  + `(${privateStoreTypeServedSource}).` };
const playAnimationEventUnconsumedGap: PawnLocomotionNamedGap = { name: "pawn-play-animation-event-unconsumed", detail: "ExPlayAnimation 0xfe "
  + "sub 0x59, format dcdS (object id, an unused byte, the kind, the clip name into a buffer of 0x80), reaches UGameEngine::OnPlayAnimation "
  + "0x1048db00 through its reader 0x1042b280, which passes the whole kind dword (0x1042b36d) and zero-extends only the unused byte; "
  + "OnPlayAnimation reads only the kind's low byte (mov al, byte ptr [ebp + 0x10]). The adapter serves it as the play-animation event with that "
  + "low byte as kind and the clip as sent, an empty clip being None, and the sandbox sends it through play-animation, rejecting a clip longer "
  + "than 0x80 UTF-16 characters. The unit of the 0x80 stays unresolved (the reader frame leaves 0x88 bytes from ebp - 0xac to ebp - 0x24, so "
  + "it may count bytes), and so does what the unpacker 0x103034e5 does with a longer name. No runtime plays it yet: "
  + "kind 0 plays the named clip, kind 1 PcSocialAnimName[1] (+0x1010) for a player or NpcSocialAnimName[1] (+0x1060) for an NPC, with a None name "
  + "keeping the running clip, and other kinds do nothing; each at rate +0x6b4, tween 0.3, no loop and update type 2, so the gate and the RW13-2 "
  + "slide follow. Plan 96 (b) ports it, and pawn-update-movement-anim-type-two-unported stays until then "
  + `(${waitMovementRw13Rw16Answers}: RW16-4 q4.json de0d3bf2).` };

export const pawnWaitTypeStandingGaps: readonly PawnLocomotionNamedGap[] = [sitStandAnimRateUnservedGap, updateMovementAnimTypeTwoUnportedGap,
  waitPoseWeaponVariantsUncapturedGap, dieAbnormalAppendixAndWyvernUnportedGap, localPlayerStopMoveExtrasUnportedGap,
  nActionStopSkillCastUnportedGap, adjustPawnLocationFarMoveUnportedGap, movingWithoutMoveRecordGap, sameAnimExceptionsUnportedGap,
  sameAnimLinkedMeshOtherItemsUncapturedGap, teleportOwnPawnSeamlessUnportedGap, teleportSelectedActorClearUnportedGap,
  teleportTickPhysicsOrderGap, fallRateWaterVolumeUnmodelledGap, spawnWaitTypeUnservedGap, privateStoreReaderLimitsGap, playAnimationEventUnconsumedGap];

const waitAnimationClipUnresolvedGapPrefix = "wait-anim-clip-unresolved";

export function waitAnimationClipUnresolvedGap(family: string, cause: string): PawnLocomotionNamedGap {
  return { name: `${waitAnimationClipUnresolvedGapPrefix}:${family}`, detail: `${cause}. The ${family} play failed, so APawn::PlayAnim 0x106a7c40 `
    + "left the gate clear; WaitType and bDead are written and the next UpdateMovementAnimation selects the current wait." };
}
