import type { MovementNativeRules } from "./movementRules";

export const chargrpWalkAnimFrameUnservedGapName = "chargrp-walk-anim-frame-unserved";
export type ChargrpWalkAnimFrameUnservedGapName = typeof chargrpWalkAnimFrameUnservedGapName;

export interface PawnRunStartGap {
  readonly name: ChargrpWalkAnimFrameUnservedGapName;
  readonly detail: string;
}

export type PawnWalkSequenceFamilyStatus = "unreferenced" | "missing";

export type PawnWalkSequenceLookup =
  | { readonly kind: "found" }
  | { readonly kind: "not-found"; readonly key: string; readonly familyStatus: PawnWalkSequenceFamilyStatus }
  | { readonly kind: "unresolved"; readonly reason: string };

export type PawnRunStart =
  | { readonly kind: "npc-runs-from-first-tick" }
  | { readonly kind: "walks-until-limit"; readonly walkAnimFrameInMove: number; readonly limitSeconds: number }
  | { readonly kind: "unserved"; readonly gap: PawnRunStartGap }
  | { readonly kind: "runs-without-walk-sequence"; readonly key: string; readonly familyStatus: PawnWalkSequenceFamilyStatus };

export type PawnRunPhase = "walking" | "running" | "unserved";

export const pawnRunStartSource = "OnUserInfo 0x10497396 and OnCharInfo 0x104964e7 write pawn WalkAnimFrameInMove +0x6cc at spawn from the chargrp row "
  + "of the pawn's body type, int +0x178 (column walkanimframe). On a running ground move UpdateMovementAnimation 0x10624cc0 adds dt to MoveTimer "
  + "+0x6c0 and plays RunAnimName[w] once MoveTimer > WalkAnimFrameInMove / the double 30.0 at 0x1089d2f0, WalkAnimName[w] before; APawn::GetCurSpeed "
  + "0x1061eaf0 reads the same fields, so the run speed starts one tick after the run clip; an NPC runs from the first tick. GIsL2NetLogin is True "
  + "in the stock l2.ini and GL2ReplayMode is off, so the offline run branch does not apply (rea-deliveries/20261228-run-wait-rw2 q1.json, "
  + "manifest e03ef9fe, Engine.dll 4dd2f63c). Before that window GetCurSpeed (blocks 0x1061eb45, 0x1061ebb1) and UpdateMovementAnimation 0x106254a9 "
  + "call APawn::FindSeq 0x10616b30 (thunk 0x10303f85) on WalkAnimName[w] +0x7ac for a player on a running ground move, never for an NPC (+0x694 mask "
  + "0x4) or a walking move; FindSeq returns null for None and for a name no linked animation object of the mesh holds, and a null lookup takes the "
  + "run speed and RunAnimName[w] from the first tick. Live: WalkAnimName[1] None and a name not in the mesh both played Run_1HS_MFighter at ms 1 "
  + "(caller 0x1062557d) with getCurSpeed 120 on tick 1, while Walk_1HS_MFighter held through MoveTimer 0.3981 and Run_1HS_MFighter came at 0.4012 "
  + "(rea-deliveries/20261231-wait-movement-rw13 RW13-5 q5.json 695939ac, events.json 399213bf, ticks.jsonl fb1488ae, walk-names.json aed2b266, "
  + "manifest af1319ef).";

export const npcRunsFromFirstTick: PawnRunStart = Object.freeze({ kind: "npc-runs-from-first-tick" });

export function pawnRunStartOfWalkAnimFrame(walkAnimFrameInMove: number, rules: MovementNativeRules): PawnRunStart {
  return Object.freeze({ kind: "walks-until-limit", walkAnimFrameInMove, limitSeconds: walkAnimFrameInMove / rules.pawn.runStartFramesPerSecond });
}

export function unservedPawnRunStart(reason: string): PawnRunStart {
  const gap: PawnRunStartGap = { name: chargrpWalkAnimFrameUnservedGapName, detail: `${reason}: no served chargrp walkanimframe is known for this `
    + "pawn, so its run start limit is unknown; a running ground move holds the pawn and the run gait keeps the channel 0 clip." };
  return Object.freeze({ kind: "unserved", gap });
}

export function pawnRunStartAfterWalkSequence(runStart: PawnRunStart, lookupWalkSequence: () => PawnWalkSequenceLookup): PawnRunStart {
  if (runStart.kind === "npc-runs-from-first-tick") return runStart;
  const lookup = lookupWalkSequence();
  if (lookup.kind !== "not-found") return runStart;
  return Object.freeze({ kind: "runs-without-walk-sequence", key: lookup.key, familyStatus: lookup.familyStatus });
}

export function pawnRunPhaseAt(runStart: PawnRunStart, moveTimerSeconds: number): PawnRunPhase {
  switch (runStart.kind) {
    case "npc-runs-from-first-tick": return "running";
    case "runs-without-walk-sequence": return "running";
    case "unserved": return "unserved";
    case "walks-until-limit": return moveTimerSeconds > runStart.limitSeconds ? "running" : "walking";
  }
}

export function describePawnRunStart(runStart: PawnRunStart): string {
  switch (runStart.kind) {
    case "npc-runs-from-first-tick": return "runs from the first tick";
    case "runs-without-walk-sequence": return `runs from the first tick: ${runStart.key} not found (${runStart.familyStatus})`;
    case "unserved": return `run start ${runStart.gap.name}`;
    case "walks-until-limit": return `walk speed for the first ${runStart.limitSeconds} s`;
  }
}
