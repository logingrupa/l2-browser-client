import { afterEach, describe, expect, it, vi } from "vitest";
import { float32Vector, type Vector3 } from "../../src/shared/math/vector3";
import { singleLineCheck, type LineCheckHit } from "../../src/scene/world/movement/core/lineCheck";
import {
  ADJUST_PAWN_LOCATION_CONSTANTS, adjustPawnLocationToServerPoint, type AdjustPawnLocationSubject, type ServerPointAdjustment,
} from "../../src/scene/world/movement/core/adjustPawnLocationToServerPoint";
import type { PawnSimulation } from "../../src/scene/world/movement/core/pawnPhysics";
import { INITIAL_PAWN_CATCH_UP } from "../../src/scene/world/movement/core/pawnCatchUpTerm";
import type { PawnBody } from "../../src/scene/world/movement/core/pawnBody";
import { boxVolumeWorld, pawnContext, pawnRules, standingPawn } from "../fixtures/movement/pawnWorldFixtures";
import { pinnedWaitMovementRw13FixtureText } from "./support/waitMovementRw13Fixture";

vi.mock("../../src/scene/world/movement/core/lineCheck", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/scene/world/movement/core/lineCheck")>();
  return { ...original, singleLineCheck: vi.fn(original.singleLineCheck) };
});

type SourceTriple = readonly [number, number, number];

interface LiveTrace {
  readonly start: SourceTriple;
  readonly end: SourceTriple;
  readonly extent: readonly [number, number];
  readonly location: SourceTriple;
  readonly normal: SourceTriple;
  readonly time: number;
}

interface SnapCaseRow {
  readonly event: string;
  readonly value: SourceTriple | null;
  readonly snapTo?: SourceTriple;
  readonly collision?: readonly [number, number];
  readonly traces?: readonly LiveTrace[];
  readonly physics34?: number;
  readonly velocity?: SourceTriple;
  readonly location?: SourceTriple;
}

interface AdjustClaim {
  readonly id: string;
  readonly pseudocode: string;
  readonly replay: readonly { readonly va: string; readonly disasm: string }[];
}

const lineCheckSpy = vi.mocked(singleLineCheck);
const livingRemotePawn: AdjustPawnLocationSubject = { isLocalPlayer: false, isDead: false };
const residentEverywhere = () => true;
const emptyWorldContext = pawnContext(boxVolumeWorld([]));
const snapCases = (JSON.parse(pinnedWaitMovementRw13FixtureText("events.json")) as { readonly cases: Readonly<Record<string, readonly SnapCaseRow[]>> }).cases;
const adjustClaim = (JSON.parse(pinnedWaitMovementRw13FixtureText("q6.json")) as { readonly claims: readonly AdjustClaim[] }).claims[0]!;
const vectorOf = ([x, y, z]: SourceTriple): Vector3 => ({ x, y, z });
const rowOf = (caseName: string, event: string) => snapCases[caseName]!.find(row => row.event === event)!;

function simulationAt(body: PawnBody): PawnSimulation {
  return { body, yaw: 0, desiredYaw: null, skillCastTurn: null, goal: null, moveTimerSeconds: 0, speedGap: null, catchUp: INITIAL_PAWN_CATCH_UP };
}

function liveSnap(caseName: string) {
  const from = rowOf(caseName, "snapFrom"), result = rowOf(caseName, "snapResult");
  const [radius, height] = from.collision!;
  const body: PawnBody = { ...standingPawn(vectorOf(from.value!)), collisionRadius: radius, collisionHeight: height };
  return { body, serverPoint: float32Vector(vectorOf(from.snapTo!)), traces: result.traces!, resultCentre: result.value! };
}

const liveHit = (trace: LiveTrace): LineCheckHit => ({
  time: trace.time, normal: vectorOf(trace.normal), location: vectorOf(trace.location), primitive: { kind: "bsp-tree", tileId: "live" }, source: "bsp-collision-tree",
});

function placedSimulation(adjustment: ServerPointAdjustment): PawnSimulation {
  if (adjustment.kind !== "placed") throw new Error(`expected a placement, got ${adjustment.kind}`);
  return adjustment.simulation;
}

const tracedSegments = () => lineCheckSpy.mock.calls.map(([, query]) => ({ start: query.start, end: query.end, extent: query.extent }));
const liveSegments = (traces: readonly LiveTrace[]) => traces.map(trace => ({
  start: vectorOf(trace.start), end: vectorOf(trace.end), extent: { x: trace.extent[0], y: trace.extent[0], z: trace.extent[1] },
}));

describe("UGameEngine::AdjustPawnLocation 0x1048e300 (RW13-6, rw13 q6.json f3608ac2)", () => {
  afterEach(() => { lineCheckSpy.mockClear(); });

  it("RW13-6 pins 200, 20, 30, 30 and 30 to the replayed disassembly, and the raise to the movement floor rows", () => {
    expect(adjustClaim.id).toBe("RW13-6");
    const disassembly = adjustClaim.replay.map(row => row.disasm).join("; ");
    expect(disassembly).toContain("fcomp qword ptr [0x1089de88]; fnstsw ax; test ah, 0x41; jne 0x1048e54f");
    expect(disassembly).toContain("fadd qword ptr [0x1089f9a8]");
    expect(disassembly).toContain("fsub qword ptr [0x1089d2f0]");
    expect(disassembly).toContain("fld qword ptr [0x1089d2f0]; add eax, 1; cmp eax, 0x1e");
    expect(disassembly).toContain("fmul qword ptr [0x10891488]");
    expect(disassembly).toContain("fcom qword ptr [0x10891478]");
    expect(disassembly).toContain("fsubr qword ptr [0x10891468]; fadd dword ptr [esp + 0x44]; fstp dword ptr [esp + 0x44]");
    expect(adjustClaim.pseudocode).toContain("top = point.z + CollisionHeight + 20;  bottom = point.z - 30");
    expect(adjustClaim.pseudocode).toContain("for n in 0..29:");
    expect(adjustClaim.pseudocode).toContain("if |feet - point| <= 200: return");
    const { snapDistance, traceRaise, traceDrop, traceWidenStep, traceTryCount } = ADJUST_PAWN_LOCATION_CONSTANTS;
    expect([snapDistance, traceRaise, traceDrop, traceWidenStep, traceTryCount].map(row => [row.value, row.status])).toEqual([
      [200, "confirmed-interlude"], [20, "confirmed-interlude"], [30, "confirmed-interlude"], [30, "confirmed-interlude"], [30, "confirmed-interlude"]]);
    expect(traceTryCount.provenance).toContain("cmp eax, 0x1e");
    expect([pawnRules.pawn.floorProbe, pawnRules.pawn.floorBand.minimum, pawnRules.pawn.floorBand.target]).toEqual([12, 1.899999976158142, 2.150000035762787]);
  });

  it.each(["snap onto floor", "snap onto slope"])("RW13-6 %s: one trace from point z + H + 20 to point z - 30, and the centre on the hit (events.json 399213bf)", caseName => {
    const { body, serverPoint, traces, resultCentre } = liveSnap(caseName);
    expect(traces).toHaveLength(1);
    lineCheckSpy.mockReturnValueOnce(liveHit(traces[0]!));
    const placed = placedSimulation(adjustPawnLocationToServerPoint(emptyWorldContext, simulationAt(body), serverPoint, livingRemotePawn, residentEverywhere));
    expect(tracedSegments()).toEqual(liveSegments(traces));
    expect(placed.body.location).toEqual(vectorOf(traces[0]!.location));
    resultCentre.forEach((coordinate, axis) => expect([placed.body.location.x, placed.body.location.y, placed.body.location.z][axis]).toBeCloseTo(coordinate, 3));
  });

  it.each(["snap onto water", "snap 2500 above the ground"])("RW13-6 %s: 30 misses widen both ends by 30 each, then the centre is the raw point", caseName => {
    const { body, serverPoint, traces, resultCentre } = liveSnap(caseName);
    expect(traces).toHaveLength(30);
    const placed = placedSimulation(adjustPawnLocationToServerPoint(emptyWorldContext, simulationAt(body), serverPoint, livingRemotePawn, residentEverywhere));
    expect(tracedSegments()).toEqual(liveSegments(traces));
    expect(placed.body.location).toEqual(serverPoint);
    expect(placed.body.location).toEqual(float32Vector(vectorOf(resultCentre)));
  });

  it("RW13-6 snap onto water keeps a falling pawn's velocity (0, 0, -743.7678) and clears only the base (FarMoveActor 0x105c0360)", () => {
    const { body, serverPoint } = liveSnap("snap onto water");
    const after = rowOf("snap onto water", "state after the step");
    expect(after).toMatchObject({ physics34: 2, velocity: [0, 0, -743.7678], location: [4616, 68500, -4323] });
    const falling: PawnBody = { ...body, mode: "falling", velocity: vectorOf(after.velocity!), floor: { kind: "bsp-tree", tileId: "live" }, restsInFloorBand: true };
    const running: PawnSimulation = { ...simulationAt(falling), yaw: 1234, moveTimerSeconds: 0.7054,
      goal: { destination: { x: 1, y: 2, z: 3 }, focalPoint: { x: 2, y: 4, z: 6 }, offset: 0, runs: true, speeds: { walk: 80, run: 120, swimWalk: null, swimRun: null, flyWalk: null, flyRun: null, nonAttackSpeedRate: 1 } } };
    const placed = placedSimulation(adjustPawnLocationToServerPoint(emptyWorldContext, running, serverPoint, livingRemotePawn, residentEverywhere));
    expect(placed).toEqual({ ...running, body: { ...falling, location: vectorOf(after.location!), floor: null, restsInFloorBand: false } });
  });

  it("RW13-6 raises a hit within the first 15.8 percent of the trace by 2.15 - f32(12t), rounded once (0x1048e4e4)", () => {
    const hitZ = Math.fround(100.3), hitTime = Math.fround(0.0008);
    const reportedGap = Math.fround(12 * hitTime);
    const roundedOnce = Math.fround(hitZ + (pawnRules.pawn.floorBand.target - reportedGap));
    expect(roundedOnce).not.toBe(Math.fround(hitZ + Math.fround(pawnRules.pawn.floorBand.target - reportedGap)));
    lineCheckSpy.mockReturnValueOnce({ ...liveHit(liveSnap("snap onto floor").traces[0]!), time: hitTime, location: { x: 0, y: 0, z: hitZ } });
    const body = standingPawn({ x: 300, y: 0, z: 120 });
    const placed = placedSimulation(adjustPawnLocationToServerPoint(emptyWorldContext, simulationAt(body), { x: 0, y: 0, z: 100 }, livingRemotePawn, residentEverywhere));
    expect(placed.body.location).toEqual({ x: 0, y: 0, z: roundedOnce });
    expect(roundedOnce).toBe(102.4404067993164);
  });

  it("RW13-6 treats a hit whose centre is exactly z 0 as a miss and widens the next trace by 30 (0x1048e494)", () => {
    const realHit = { ...liveHit(liveSnap("snap onto floor").traces[0]!), time: 0.5, location: { x: 0, y: 0, z: -40 } };
    lineCheckSpy.mockReturnValueOnce({ ...realHit, location: { x: 0, y: 0, z: 0 } }).mockReturnValueOnce(realHit);
    const body = standingPawn({ x: 300, y: 0, z: -20 });
    const placed = placedSimulation(adjustPawnLocationToServerPoint(emptyWorldContext, simulationAt(body), { x: 0, y: 0, z: -43 }, livingRemotePawn, residentEverywhere));
    expect(tracedSegments().map(segment => [segment.start.z, segment.end.z])).toEqual([[-43 + 23 + 20, -43 - 30], [-43 + 23 + 20 + 30, -43 - 30 - 30]]);
    expect(placed.body.location).toEqual(realHit.location);
  });

  it.each(["swimming", "flying"] as const)("RW13-6 a %s pawn takes the raw point with no trace, the port-mode stand-in for Environment +0x778 and Physics 4", mode => {
    const body = standingPawn({ x: 300, y: 0, z: 0 }, mode);
    const placed = placedSimulation(adjustPawnLocationToServerPoint(emptyWorldContext, simulationAt(body), { x: 0, y: 0, z: -50 }, livingRemotePawn, () => false));
    expect(placed.body.location).toEqual({ x: 0, y: 0, z: -50 });
    expect(lineCheckSpy).not.toHaveBeenCalled();
  });

  it("RW13-6 keeps a dead pawn, the local player and a feet point within 200 units in 3D, and traces just past 200", () => {
    const body = standingPawn({ x: 0, y: 0, z: 23 });
    const adjustOf = (point: Vector3, subject: AdjustPawnLocationSubject) =>
      adjustPawnLocationToServerPoint(emptyWorldContext, simulationAt(body), point, subject, residentEverywhere).kind;
    expect(adjustOf({ x: 200, y: 0, z: 0 }, livingRemotePawn)).toBe("kept");
    expect(adjustOf({ x: 120, y: 0, z: -160 }, livingRemotePawn)).toBe("kept");
    expect(adjustOf({ x: Math.fround(200.0001), y: 0, z: 0 }, livingRemotePawn)).toBe("placed");
    expect(adjustOf({ x: 250, y: 0, z: 0 }, { isLocalPlayer: true, isDead: false })).toBe("kept");
    expect(adjustOf({ x: 250, y: 0, z: 0 }, { isLocalPlayer: false, isDead: true })).toBe("kept");
    expect(lineCheckSpy).toHaveBeenCalledTimes(30);
  });

  it("RW13-6 puts the feet on the server point and waits without a trace while the ground under it has no resident collision", () => {
    const body = { ...standingPawn({ x: 0, y: 0, z: 23 }), velocity: { x: -119.8595, y: 0, z: 0 } };
    const waiting = adjustPawnLocationToServerPoint(emptyWorldContext, simulationAt(body), { x: 250, y: 0, z: 7 }, livingRemotePawn, () => false);
    expect(waiting).toEqual({ kind: "awaits-ground-collision", simulation: simulationAt({ ...body, location: { x: 250, y: 0, z: 7 + body.collisionHeight } }) });
    expect(lineCheckSpy).not.toHaveBeenCalled();
  });
});
