import { confirmedInterludeConstantRow } from "../../../../shared/referenceConstant";
import { float32Vector, float32VectorSize, type Vector3 } from "../../../../shared/math/vector3";
import { singleLineCheck } from "./lineCheck";
import { pawnExtent, type PawnBody, type PawnPhysicsContext } from "./pawnBody";
import { speedEnvironmentByMode, type PawnSimulation } from "./pawnPhysics";

export interface AdjustPawnLocationSubject {
  readonly isLocalPlayer: boolean;
  readonly isDead: boolean;
}

export type ServerPointAdjustment =
  | { readonly kind: "kept" }
  | { readonly kind: "placed"; readonly simulation: PawnSimulation }
  | { readonly kind: "awaits-ground-collision"; readonly simulation: PawnSimulation };

type ServerPointBranch = "kept" | "takes-point" | "traces-ground";

const adjustPawnLocationDelivery = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-6 q6.json f3608ac2, Engine.dll 4dd2f63c "
  + "UGameEngine::AdjustPawnLocation 0x1048e300";

export const adjustPawnLocationSource = `${adjustPawnLocationDelivery}: it returns for a dead pawn (Controller +0x41c bit 0), for a feet point `
  + "f32(Location.z - CollisionHeight) within 200 units of the server point in 3D, and for the player's own pawn; Environment +0x778 1 or 2 or "
  + "Physics 4 takes the point as the centre; otherwise up to 30 box traces of extent (R, R, H) run from point z + H + 20 down to point z - 30, "
  + "each miss widening both ends by 30, and the first hit whose Location.z is not 0 wins; when all 30 miss the centre is the raw point; a hit "
  + "with f32(12 * Time) under 1.9 rises by 2.15 - f32(12 * Time), rounded once; FarMoveActor 0x105c0360 then writes the location and clears "
  + "the base, never the velocity, acceleration, destination, MoveTimer or the animation (live: floor and slope hit on the first trace, water and "
  + "2500 above missed 30 times and took the raw point, a falling pawn kept velocity (0, 0, -743.7678), a running pawn kept its clip, goal and "
  + "MoveTimer; events.json 399213bf, ticks.jsonl fb1488ae).";

export const ADJUST_PAWN_LOCATION_CONSTANTS = {
  snapDistance: confirmedInterludeConstantRow("adjust-pawn-location.snap-distance", 200,
    `${adjustPawnLocationDelivery} at 0x1048e378: fcomp qword ptr [0x1089de88] (the double 200.0) after the Size call, test ah 0x41, return when <= 200`),
  traceRaise: confirmedInterludeConstantRow("adjust-pawn-location.trace-raise", 20,
    `${adjustPawnLocationDelivery} at 0x1048e3f1: fadd qword ptr [0x1089f9a8] (the double 20.0) onto CollisionHeight, then point z, fstp the top`),
  traceDrop: confirmedInterludeConstantRow("adjust-pawn-location.trace-drop", 30,
    `${adjustPawnLocationDelivery} at 0x1048e3f1: fsub qword ptr [0x1089d2f0] (the double 30.0) from point z, fstp the bottom`),
  traceWidenStep: confirmedInterludeConstantRow("adjust-pawn-location.trace-widen-step", 30,
    `${adjustPawnLocationDelivery} at 0x1048e46b: a miss adds qword ptr [0x1089d2f0] (the double 30.0) to the top and subtracts it from the bottom, each stored as f32`),
  traceTryCount: confirmedInterludeConstantRow("adjust-pawn-location.trace-try-count", 30,
    `${adjustPawnLocationDelivery} at 0x1048e46b and 0x1048e4c3: cmp eax, 0x1e loops while fewer than 30 tries ran; a count of 30 takes the raw point`),
} as const;

function serverPointBranch(body: PawnBody, serverPoint: Vector3, subject: AdjustPawnLocationSubject): ServerPointBranch {
  if (subject.isDead || subject.isLocalPlayer) return "kept";
  const feetZ = Math.fround(body.location.z - body.collisionHeight);
  const feetToPoint = float32Vector({ x: body.location.x - serverPoint.x, y: body.location.y - serverPoint.y, z: feetZ - serverPoint.z });
  if (float32VectorSize(feetToPoint) <= ADJUST_PAWN_LOCATION_CONSTANTS.snapDistance.value) return "kept";
  return speedEnvironmentByMode[body.mode] === "ground" ? "traces-ground" : "takes-point";
}

export interface GroundTraceServerPoint {
  readonly point: Vector3;
  readonly traceDrop: number;
}

export function groundLocationUnderServerPoint(context: PawnPhysicsContext, body: PawnBody, serverPoint: GroundTraceServerPoint): Vector3 {
  const { traceRaise, traceWidenStep, traceTryCount } = ADJUST_PAWN_LOCATION_CONSTANTS;
  const { floorProbe, floorBand } = context.rules.pawn;
  const extent = pawnExtent(body);
  const { point } = serverPoint;
  let top = Math.fround(point.z + (body.collisionHeight + traceRaise.value));
  let bottom = Math.fround(point.z - serverPoint.traceDrop);
  let hitLocation: Vector3 = point, hitTime = 1;
  for (let tryIndex = 0; tryIndex < traceTryCount.value; tryIndex += 1) {
    const start = { x: point.x, y: point.y, z: top }, end = { x: point.x, y: point.y, z: bottom };
    const hit = singleLineCheck(context.world, { start, end, extent, ...context.surroundings }, context.rules);
    hitTime = hit === null ? 1 : hit.time;
    if (hit !== null && hit.location.z !== 0) { hitLocation = hit.location; break; }
    top = Math.fround(top + traceWidenStep.value);
    bottom = Math.fround(bottom - traceWidenStep.value);
  }
  const reportedGap = Math.fround(hitTime * floorProbe);
  if (reportedGap >= floorBand.minimum) return hitLocation;
  return { ...hitLocation, z: Math.fround(hitLocation.z + (floorBand.target - reportedGap)) };
}

const centreWithFeetOnServerPoint = (body: PawnBody, serverPoint: Vector3): Vector3 =>
  ({ ...serverPoint, z: Math.fround(serverPoint.z + body.collisionHeight) });

export function placedKeepingMotion(simulation: PawnSimulation, location: Vector3): PawnSimulation {
  return { ...simulation, body: { ...simulation.body, location, floor: null, restsInFloorBand: false } };
}

export function adjustPawnLocationToServerPoint(context: PawnPhysicsContext, simulation: PawnSimulation, serverPoint: Vector3,
  subject: AdjustPawnLocationSubject, groundCollisionIsResident: (point: Vector3) => boolean): ServerPointAdjustment {
  const branch = serverPointBranch(simulation.body, serverPoint, subject);
  if (branch === "kept") return { kind: "kept" };
  if (branch === "takes-point") return { kind: "placed", simulation: placedKeepingMotion(simulation, serverPoint) };
  return groundTraceAdjustment(context, simulation, { point: serverPoint, traceDrop: ADJUST_PAWN_LOCATION_CONSTANTS.traceDrop.value }, groundCollisionIsResident);
}

export function groundTraceAdjustment(context: PawnPhysicsContext, simulation: PawnSimulation, serverPoint: GroundTraceServerPoint,
  groundCollisionIsResident: (point: Vector3) => boolean): ServerPointAdjustment {
  if (!groundCollisionIsResident(serverPoint.point)) {
    return { kind: "awaits-ground-collision", simulation: placedKeepingMotion(simulation, centreWithFeetOnServerPoint(simulation.body, serverPoint.point)) };
  }
  return { kind: "placed", simulation: placedKeepingMotion(simulation, groundLocationUnderServerPoint(context, simulation.body, serverPoint)) };
}
