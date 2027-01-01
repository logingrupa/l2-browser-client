import { moveMultiplierUnservedGapName } from "../scene/world/movement/core/pawnVelocity";
import { npcAnimationFamiliesUnservedGap } from "../assets/native/npcAnimationFamilyGapNames";
import type { PawnRunStart } from "../scene/world/movement/core/pawnRunStart";
import { throwAttackEndAnswers } from "./meleeAttackAction";
import { abnormalVisualEffectTypeServedSource } from "../world/abnormalVisualEffectType";

export interface PawnLocomotionNamedGap {
  readonly name: string;
  readonly detail: string;
}

const runWaitAnswers = "rea-in/20261204-run-wait-rw1 (manifest 812a0cb7, Engine.dll 4dd2f63c)";
export const npcLocomotionAnswers = "rea-deliveries/20261230-npc-locomotion-rw4 (manifest 29b39aa9, Engine.dll 4dd2f63c)";
export const runWalkRateAnswers = "rea-deliveries/20261228-run-wait-rw2 (manifest e03ef9fe, Engine.dll 4dd2f63c)";
const walkStartAnswers = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef, Engine.dll 4dd2f63c)";

export const pawnWeaponTypeUnreadGap: PawnLocomotionNamedGap = { name: "pawn-weapon-type-unread", detail: "Every ordinary ground clip is a "
  + "family entry indexed by CurWeaponType, which is read from the served hand slots; until the first read the weapon type is unknown, so "
  + "UpdateMovementAnimation selects nothing and channel 0 keeps its current clip." };

const locomotionFamiliesUnavailableReason = /^([a-z]+-anim-families-unavailable):(.*)$/s;

export function locomotionFamiliesUnavailableGap(reason: string): PawnLocomotionNamedGap {
  const parsed = locomotionFamiliesUnavailableReason.exec(reason);
  if (parsed === null) throw new Error(`Locomotion families reason ${reason} does not name an unavailable family table.`);
  return { name: parsed[1]!, detail: `${parsed[2]!.trim()} The pawn package serves no RunAnimName, WalkAnimName, WaitAnimName or TurnAnimName `
    + "families, so the selection plays nothing and channel 0 keeps its current clip." };
}

export const constructionClipUntracedGap: PawnLocomotionNamedGap = { name: "pawn-construction-clip-untraced",
  detail: "From construction until UpdateMovementAnimation selects the clip channel 0 holds or plays another, or an attack, skill, preview or death "
    + "clip takes channel 0, channel 0 holds no clip, so the pawn shows its bind pose; what channel 0 holds when a pawn is created before its weapon "
    + "type is known is not traced." };

export const moveMultiplierUnservedGap: PawnLocomotionNamedGap = { name: moveMultiplierUnservedGapName, detail: "Every ordinary ground PlayAnim rate "
  + "multiplies pawn +0x6b4, which UserInfo copies from User +0x1c4 as a float (0x104973b0, 0x104964ff, 0x10435525; q3.json 09f3c723). No server has "
  + "sent moveMultiplier for this pawn, so run, walk, wait and turn clips play at their source rate, and its move is held, since the pawn tick "
  + "scales every walk and run speed by +0x6b4 (rea-deliveries/20261228-ground-speed-spd1 q1.json 6f2ed4ec, 0x105d40a2)." };

export const runAnimRateUnservedGap: PawnLocomotionNamedGap = { name: "pawn-run-anim-rate-unserved", detail: "GetRunAnimRate 0x1061fe20 reads "
  + `RunAnimRate[CurWeaponType] at pawn +0x1180, 1 when 0 (${runWaitAnswers} q3.json 09f3c723; ${runWalkRateAnswers} q4.json 55c00668). The served `
  + "profile carries no animationRates (profile-animation-rates-unserved), the slot's row is unparsed or the weapon type is unread, so Run[w] "
  + "plays at its source rate." };

export const walkAnimRateUnservedGap: PawnLocomotionNamedGap = { name: "pawn-walk-anim-rate-unserved", detail: "The Walk[w] PlayAnim at 0x106255e4 "
  + `passes GetWalkAnimRate() 0x1061fd60, WalkAnimRate[CurWeaponType] at pawn +0x1160 and 1 when 0, times pawn +0x6b4 (${runWalkRateAnswers} `
  + "q4.json 55c00668). The served profile carries no animationRates (profile-animation-rates-unserved), the slot's row is unparsed or the weapon "
  + "type is unread, so Walk[w] plays at its source rate." };

export const actionClipGateUntracedGap: PawnLocomotionNamedGap = { name: "pawn-movement-action-clip-gate-untraced", detail: "While an attack or "
  + "skill clip holds channel 0 the port plays no movement clip and only saves the yaw and resets elapsed move time, or adds to it while moving, as the "
  + "stationary +0x70c bit 0 path does (q2.json cff6a3a7 0x10624d26, 0x10625144, 0x106256a9). APawn::PlayAnim 0x106a7c40 sets +0x70c from its last "
  + `argument (${runWalkRateAnswers} q2.json ebae235e), but the update type that attack, skill and preview plays pass is not traced, so the port `
  + "clears the gate when such a clip takes channel 0. The moving path during an action and whether the TickSpecial gate (+0x2f8 & 0x8000, +0x1734 "
  + "& 1, 0x105d2f70) skips UpdateMovementAnimation during actions are not traced. OnAttack 0x10497900 sets the attack action whatever clip its "
  + "process plays. For a WT_THROW attack whose Atk01AnimName[6] is None the port ends the gate on the tick "
  + `ThrowAttackProcess state 6 clears the action (${throwAttackEndAnswers} q1.json 02fd00aa), so the gate holds through the UpdateMovementAnimation `
  + "of the three ticks that run states 1, 4 and 6, the first being the update after the attack event, and the fourth tick's UpdateMovementAnimation "
  + "owns channel 0; a None sword name holds it through the first update only, whose SwordAttackProcess state 1 stops the action; an accepted "
  + "attack whose action stays untraced (a None bow name or an unresolved weapon type) still holds the gate until the next requested state, and a "
  + "played sword, bow or throw clip ends the gate on its last frame." };

export const pawnLocomotionStandingGaps: readonly PawnLocomotionNamedGap[] = [
  { name: "pawn-run-rate-environment-speed-ratio-unported", detail: "GetRunAnimRate multiplies speed +0x1554 / +0x1550 when envType +0x778 is 1 "
    + "(q3.json 09f3c723); the environment type is not served." },
  { name: "pawn-throw-run-clip-untraced", detail: "WalkAnimName[6] reads None and is not found on all 14 bodies, and RunAnimName[6] is not found "
    + `either (runFound false; ${walkStartAnswers} walk-names.json aed2b266), so a player with CurWeaponType 6 runs from the first tick, but which clip `
    + "channel 0 shows while it runs is untraced: no player item of weapon type 6 was looked up (RW13-5 q5.json 695939ac unresolved)." },
  { name: "pawn-wait-override-unported", detail: "GetCurWaitAnimName 0x10617200 returns the override name +0x17f0 first when flag +0x17ec bit 0 is set "
    + "(q1.json 0bbdaec3); no override is served." },
  { name: "pawn-rider-animations-unported", detail: "A rider (flag +0x714 bit 0) waits on RiderWait, RiderDeathWait when dead, and turns on family "
    + "+0x1070[byte +0x71c] (q1.json 0bbdaec3, q4.json a0868229); no mount is served." },
  { name: "pawn-wait-abnormal-states-unported", detail: "The world entity carries the served abnormalVisualEffectType, the whole mask, and the "
    + "sandbox sends it with set-abnormal-visual-effect, but its runtime consumer is pending (skill-cast/96-wait-movement-plan.md (b) q4): the "
    + "state objects +0x165c follow the mask one tick after it, and GetCurWaitAnimName, after the lobby, bDead and ride tests, selects for 0x40 "
    + "AtkWaitAnimName[w] (+0x88c), for 0x20000 SwimDeathWaitAnimName[w] (+0x110c) and for 0x40000 RiderRunAnimName[1] (+0x108c) on an NPC or "
    + "PcSocialAnimName[12] (+0x103c) on a PC (q1.json 0bbdaec3). It waits for the store rows of plan 96 (c) q4: SwimDeathWaitAnimName[w] as a "
    + "weapon family and RiderRunAnimName[1] and PcSocialAnimName[12] as fixed-index keys, for PC and NPC. No pawn reads the field yet, so every "
    + `mask leaves the wait clip as it is (${abnormalVisualEffectTypeServedSource}).` },
  { name: "pawn-wait-fishing-unported", detail: "While fishing the wait is FishingWait or FishingControl by fishing state (q1.json 0bbdaec3); fishing is "
    + "not served." },
  { name: "pawn-wait-pose-unported", detail: "WaitType 4 (the chair) selects ChairWaitAnimName[w] (+0x94c) (q1.json 0bbdaec3); the OnChairSitPacket "
    + "0x1049e550 fields and clip are unresolved, so no pawn sits on a chair." },
  { name: "pawn-swim-and-physics-0x12-paths-unported", detail: "Wet pawns (physics 3, flag +0x77c bit 0 clear) wait on SwimAttackWaitAnimName[w] "
    + "(+0x112c) in combat stance and SwimWaitAnimName[w] (+0x10ec) in pose 1, and UpdateMovementAnimation has separate swimming and physics 0x12 paths "
    + "(q1.json 0bbdaec3, q2.json cff6a3a7); a Run[w] or Walk[w] that replaces SwimAnimName[w] on channel 0 tweens 0.4 instead of 0.1 "
    + `(${runWalkRateAnswers} q4.json 55c00668). The client has no water physics, so the ground paths run and channel 0 never holds a swim clip.` },
  { name: "pawn-weapon-type-own-player-mode-unported", detail: "The own player's GetItemClassID 0x10482100 (User +0x94 = 1, inventory "
    + "ids) lets a non-weapon through in the right slot, so GetAnimType 0x10485c10 then gives 0 unless a left weapon decides; read in code only "
    + `(${npcLocomotionAnswers} q3.json eeaaceef). Every pawn here, the local player too, resolves CurWeaponType in class-id mode.` },
];

type PawnRunStartBehindWalkSequenceLookup = Extract<PawnRunStart, { readonly kind: "walks-until-limit" | "unserved" }>;

function keptRunStartOfUnresolvedLookup(runStart: PawnRunStartBehindWalkSequenceLookup): string {
  return runStart.kind === "walks-until-limit" ? `the ${runStart.limitSeconds} s WalkAnimFrameInMove window is kept`
    : `the move stays held by ${runStart.gap.name}, although a null lookup would run it from the first tick`;
}

export function walkSequenceLookupUnresolvedGap(reason: string, runStart: PawnRunStartBehindWalkSequenceLookup): PawnLocomotionNamedGap {
  return { name: "pawn-walk-sequence-lookup-unresolved", detail: `${reason}: APawn::FindSeq 0x10616b30 on WalkAnimName[w] decides whether a running `
    + "ground player walks until the WalkAnimFrameInMove / 30 limit or runs from the first tick, and this pawn's lookup is not resolved, so "
    + `${keptRunStartOfUnresolvedLookup(runStart)} as if the walk sequence were found (${walkStartAnswers} RW13-5 q5.json 695939ac).` };
}

export const npcAnimationFamiliesUnservedNamedGap: PawnLocomotionNamedGap = { name: npcAnimationFamiliesUnservedGap, detail: "The served NPC "
  + "profile binds no animationFamilyClips, so UpdateMovementAnimation selects no clip for it and channel 0 stays empty: the NPC shows its bind pose." };

export const npcSpeedUnservedGap: PawnLocomotionNamedGap = { name: "pawn-npc-speed-unserved", detail: "GetRunAnimRate 0x1061fe20 and "
  + "GetWalkAnimRate 0x1061fd60 multiply the npcgrp npc_speed (+0x58) of the row keyed by NpcClassID +0x69c, the NpcInfo id minus 1,000,000, when "
  + `bNpc is set and the row's npc_speed is not 0 (${runWaitAnswers} q3.json 09f3c723; ${runWalkRateAnswers} q3.json adbb3110; `
  + `${npcLocomotionAnswers} q4.json d05dedde). This NPC's npc_speed read found no served npcgrp table (the npcSpeed row names why), so its run and `
  + "walk clips play without it." };

export const npcSpeedNpcIdAbsentGap: PawnLocomotionNamedGap = { name: "pawn-npc-speed-npc-id-absent", detail: "GetRunAnimRate 0x1061fe20 and "
  + "GetWalkAnimRate 0x1061fd60 key the npcgrp npc_speed row by NpcClassID +0x69c, the NpcInfo id minus 1,000,000 "
  + `(${npcLocomotionAnswers} q4.json d05dedde). This NPC spawned without an npcId, so no npcgrp row is read and its run and walk clips play at `
  + "their source rate." };

export const npcSpeedUnreadInput = "pawn-npc-speed-unread";

const spawnMoveTypeUnservedDetail = "The second NpcInfo or CharInfo byte sets MoveType, 1 run and 0 walk, only when the packet creates the pawn "
  + `(0x1049547c, 0x1049652a; ${runWalkRateAnswers} q3.json adbb3110); later changes come through OnChangeMoveType 0x10489080. This spawn carried no `
  + "MoveType, so a moving tick keeps channel 0's clip until a change-move-type arrives.";

export const npcSpawnMoveTypeUnservedGap: PawnLocomotionNamedGap = { name: "npc-spawn-move-type-unserved", detail: spawnMoveTypeUnservedDetail };
export const characterSpawnMoveTypeUnservedGap: PawnLocomotionNamedGap = { name: "character-spawn-move-type-unserved",
  detail: spawnMoveTypeUnservedDetail };

const groundSpeedAnswers = "rea-deliveries/20261228-ground-speed-spd1 (manifest 5011f8c7, Engine.dll 4dd2f63c)";

export const spawnedPawnMoveRecordUnservedGap: PawnLocomotionNamedGap = { name: "spawned-pawn-move-record-unserved", detail: "No server sends a move "
  + "record for a spawned character or NPC, so it stays where it spawned. A served move takes the same speed owner as the local player's move, the "
  + "walk or run speed times the served moveMultiplier, and an NPC's npc_speed scales only its clips "
  + `(${groundSpeedAnswers} q1.json 6f2ed4ec, q3.json 1343b45f).` };
