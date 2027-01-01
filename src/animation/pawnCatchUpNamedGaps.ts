import { catchUpTermDelivery } from "../scene/world/movement/core/pawnCatchUpTerm";
import { moveFacingRw24Source } from "../scene/world/movement/core/pawnRotation";
import type { PawnLocomotionNamedGap } from "./pawnLocomotionNamedGaps";

export const pawnCatchUpNamedGaps: readonly PawnLocomotionNamedGap[] = [
  { name: "validate-location-wait-pose-unknown", detail: "OnValidateLocation 0x1048f050 returns when Controller +0x41c bit 0 (bDead) is set or "
    + "WaitType +0x435 is not 1. A spawned pawn whose model has not loaded keeps its wait type changes queued and has no WaitType yet, so its "
    + `correct record is ignored until the model loads (${catchUpTermDelivery}).` },
  { name: "validate-location-idle-speed-unserved", detail: "An idle remote pawn with action 0 and a 2D server distance above 2 and below 200 walks "
    + "to the server point at GetCurSpeed(-1) * m after T = 0 and AddMoveTo(server, server) (0x1048f325 to 0x1048f3a9, RW16-6 '25 across, 20 up'). "
    + "A spawned pawn that never received a move record has no walk, run or multiplier input (spawned-pawn-move-record-unserved), so it stays." },
  { name: "validate-location-native-action-partial", detail: "The idle branch does nothing when pawn action +0x62c is not 0. The attack "
    + "actions and the private store actions 9 and 10 (meleeAttackAction, privateStoreAction) feed that test; the skill cast action 5 is not wired "
    + "to movement yet." },
  { name: "validate-location-own-pawn-teleport-untraced", detail: "The own pawn is teleported to the point by 0x10310708 and takes the heading "
    + "(+0x1cc, 0x1048f580). The port places its centre on the point with zero velocity and keeps its goal; whether 0x10310708 raises it, keeps "
    + "the move or stops it was not traced." },
  { name: "validate-location-move-toward-unported", detail: "A pawn in MoveToward (latent 503) measures the ValidateLocation difference from "
    + "MoveTarget +0x3f0 and does nothing when MoveTarget is null (0x1048f23b); the presenter moves only to destinations and ignores move.targetId." },
  { name: "move-facing-controller-scope-unverified", detail: "Every pawn with a move goal turns toward the FocalPoint set with the goal, as "
    + "APlayerController::Tick turns the CharInfo players of RW24-2, at movement.yawRate.otherPawn for every remote pawn. The NPC controller tick "
    + "0x105d2110, an NPC's RotationRate and the own player's rotating camera mode were not traced. The port takes FocalPoint = f32(Destination + "
    + "f32(Destination - Location)) after the move's AdjustPawnLocation, as AddMoveTo is; only 'twice the way' and x 10036 were delivered, the "
    + "native formula and its rounding were not traced. The desired yaw is kept after the goal ends, so an arrival mid-turn finishes the turn, "
    + "since the only traced reset is StopMove's DesiredRotation = Rotation (RW24-1) and the physics turn has no latent-action test; no arrival "
    + "mid-turn was captured. A skill cast turn writes the same desired yaw, and a goal whose FocalPoint is the pawn's location keeps it, where "
    + `FVector::Rotation would give 0 (not traced; ${moveFacingRw24Source}).` },
  { name: "catch-up-term-held-with-pawn", detail: "The native pawn tick has no hold. While the presenter holds a pawn (collision not resident, a "
    + "speed gap) its MoveTimer and T do not count, and T counts the same capped frame seconds (movement.substeps.frameCap) as the physics." },
  { name: "catch-up-velocity-limit-offset", detail: "CalcVelocity 0x10639950 replaces the velocity by d / dt when |Velocity| * dt > |d| with no "
    + "offset term; the port keeps the move offset and compares against distance - offset." },
  { name: "local-player-stuck-rule-under-catch-up", detail: "A catch-up term can bring the local player's medium speed to 0 or near it while "
    + "its goal stays. The native pawn then walks in place until T runs out; the port keeps the lineage2js stuck rule (report.stuckRule), which "
    + "sends cannot-move and drops the goal after less than 2 units in 0.6 s." },
];
