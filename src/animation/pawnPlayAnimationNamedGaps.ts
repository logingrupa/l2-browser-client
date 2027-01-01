import type { PawnLocomotionNamedGap } from "./pawnLocomotionNamedGaps";
import { waitMovementRw13Rw16Answers } from "./pawnWaitTypeNamedGaps";

const exPlayAnimationRw16Answers = `${waitMovementRw13Rw16Answers}: RW16-4 q4.json de0d3bf2, events.json a5741abb`;
const apawnPlayAnimRw18Bytes = "rea-deliveries/20261231-clip-end-tick-rw18 (manifest 8af7a434) q1.json ba3ab26d, APawn::PlayAnim 0x106a7c40 replay rows "
  + "0x106a7c40 to 0x106a7f41";

export const exPlayAnimationSource = "ExPlayAnimation 0xfe sub 0x59, format dcdS (object id, an unused byte, the kind, the clip name), reaches "
  + "UGameEngine::OnPlayAnimation 0x1048db00 through its reader 0x1042b280, and OnPlayAnimation reads only the kind's low byte. Kind 0 plays the "
  + "named clip (0x1048db30), kind 1 PcSocialAnimName[1] (+0x1010) or, for bNpc (+0x694 & 4), NpcSocialAnimName[1] (+0x1060), and any other kind "
  + "returns; the play is PlayAnim(0, clip, +0x6b4, tween float 0.3 at 0x10891398, loop 0, update type 2) with no NActionStop, no bDead test and no "
  + "WaitType write. APawn::PlayAnim returns on a None name before any write (jne 0x106a7d82), otherwise sets +0x710 to the type and +0x70c bit 0, "
  + "and clears both when the play fails. Live on a remote MFighter, kind 0 Social_bow_MFighter played once with gate 1 and type 2 and WaitType "
  + "and the action unchanged, and the first tick after it already advanced the clip; kind 1 and kind 2 changed nothing "
  + `(${exPlayAnimationRw16Answers}; ${apawnPlayAnimRw18Bytes}).`;

export const socialAnimNameOneUnservedGap: PawnLocomotionNamedGap = { name: "pawn-play-animation-social-anim-name-one-unserved", detail: "ExPlayAnimation "
  + "kind 1 plays PcSocialAnimName[1] (+0x1010) for a player or NpcSocialAnimName[1] (+0x1060) for an NPC (0x1048db3f, 0x1048db64, 0x1048db77), "
  + "and a None name keeps the running clip and the gate (live on MFighter, whose PcSocialAnimName[1] is None: the kind 1 after-state equals its "
  + "before-state). No served profile or NPC template carries either row: the player aliases serve PcSocialAnimName[2] to [13] and the NPC "
  + "family reader keeps NpcSocialAnimName unread. So a kind 1 event changes nothing here and is not read as None until the store rows of "
  + `skill-cast/96-wait-movement-plan.md (c) land (${exPlayAnimationRw16Answers}).` };

export const exPlayAnimationUnresolvedCasesGap: PawnLocomotionNamedGap = { name: "pawn-play-animation-unresolved-cases", detail: "The reader "
  + "plays only when users.Find(id) gives e.type == 1 with a user and a pawn, and only a remote player was run, with no NPC case. The unit of the "
  + "0x80 name buffer stays unresolved (the reader frame leaves 0x88 bytes from ebp - 0xac to ebp - 0x24), and so does what the unpacker "
  + "0x103034e5 does with a longer name; clmods.dll and orc.dll are packed and were not searched, and which server events send the packet is not "
  + "known from the client. Not captured live: a play during an attack or a cast, on a dead pawn (the port plays it, as OnPlayAnimation tests no "
  + "bDead), a replay of the running clip, or on a pawn whose model has not loaded. APawn::PlayAnim fails the play and clears +0x710 and the "
  + "+0x70c gate bit when the pawn's +0x104 is 0 (load at 0x106a7d6b, jne at 0x106a7d73, clears at 0x106a7d75 and 0x106a7d7b); the delivery "
  + "does not name +0x104, and the port reads a pawn whose model has not loaded, or unloads with plays still queued, as that case. The port plays the event at the start "
  + "of the next animation update, before CheckSameAnim, so a wait type transition queued in the same frame still plays after it in the movement "
  + "update whatever the packet order. A kind 0 name is matched to the mesh clips exact-case; the delivery does not state whether the mesh "
  + "lookup folds case. Linked skeletal meshes (+0x66c) also get the PlayAnim, with the results ANDed at 0x106a7eec, seen only in the bytes "
  + `(${exPlayAnimationRw16Answers}; ${apawnPlayAnimRw18Bytes}).` };

export function exPlayAnimationClipAbsentGap(clip: string): PawnLocomotionNamedGap {
  return { name: `pawn-play-animation-clip-absent:${clip}`, detail: `ExPlayAnimation kind 0 named ${clip}, which this mesh does not carry. `
    + "APawn::PlayAnim writes the type, then clears it and the gate when the mesh instance PlayAnim returns 0 (0x106a7f58 to 0x106a7f68, RW13-2 "
    + "q2.json 6b70b5ba: a failed play sets both back to 0), so the port clears the gate. What channel 0 plays after a missing sequence is not "
    + `stated, so the port keeps its clip (${exPlayAnimationRw16Answers}; ${apawnPlayAnimRw18Bytes}).` };
}
