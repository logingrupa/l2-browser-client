import { describe, expect, it } from "vitest";
import type { Vector3 } from "../../src/shared/math/vector3";
import {
  addMoveToCatchUpTerm, catchUpAfterPawnTick, INITIAL_PAWN_CATCH_UP, PAWN_CATCH_UP_CONSTANTS, validateLocationMediumSpeed, ZERO_CATCH_UP_TERM,
  type PawnCatchUpState,
} from "../../src/scene/world/movement/core/pawnCatchUpTerm";
import { advancePawnSimulation, pawnMoveGoalFrom, type PawnSimulation, type PawnTraits } from "../../src/scene/world/movement/core/pawnPhysics";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { calculatePawnVelocity, type PawnSpeeds } from "../../src/scene/world/movement/core/pawnVelocity";
import { boxVolumeWorld, centreAboveFloor, floorSlab, pawnContext, standingPawn, waterBox } from "../fixtures/movement/pawnWorldFixtures";
import { pinnedWaitMovementRw13FixtureText } from "./support/waitMovementRw13Fixture";
import { pinnedWaitMovementRw16FixtureText } from "./support/waitMovementRw16Fixture";

const rw13Citation = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-7 q7.json 683efb84, events.json 399213bf, ticks.jsonl fb1488ae";
const rw16Citation = "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) RW16-5 q5.json 6e313e5d, RW16-6 q6.json b89c6884, events.json a5741abb";
const fixtureDigits = 4;

type SourceTriple = readonly [number, number, number];

interface TermCase {
  readonly server: SourceTriple;
  readonly target: SourceTriple;
  readonly time: number;
  readonly term: number;
  readonly clearedAfterMs: number;
}

interface DecodedConstant {
  readonly va: string;
  readonly bytesHex: string;
  readonly float32?: number;
  readonly float64?: number;
}

interface ReplayRow {
  readonly rowIndex?: string | number;
  readonly disasm?: string;
  readonly decodedValues?: { readonly cases?: Readonly<Record<string, TermCase>> } | DecodedConstant;
}

type ClaimFile = { readonly claims: readonly { readonly replay: readonly ReplayRow[] }[] };

interface Rw13EventRow {
  readonly event: string;
  readonly args?: readonly number[];
  readonly location?: SourceTriple;
  readonly catchTime6d0?: number;
  readonly catchSpeed6d4?: number;
}

const q7 = JSON.parse(pinnedWaitMovementRw13FixtureText("q7.json")) as ClaimFile;
const termCases = (q7.claims[0]!.replay.find(row => row.rowIndex === "terms")!.decodedValues as { readonly cases: Readonly<Record<string, TermCase>> }).cases;
const decodedConstantsOf = (claimFile: string): readonly DecodedConstant[] => (JSON.parse(pinnedWaitMovementRw13FixtureText(claimFile)) as ClaimFile).claims
  .flatMap(claim => claim.replay.map(row => row.decodedValues)).filter((decoded): decoded is DecodedConstant => decoded !== undefined && "va" in decoded);
const rw13Events = (JSON.parse(pinnedWaitMovementRw13FixtureText("events.json")) as { readonly cases: Readonly<Record<string, readonly Rw13EventRow[]>> }).cases;
const rw13TickLines = pinnedWaitMovementRw13FixtureText("ticks.jsonl").split("\n").filter(line => line.length > 0);
const rw13TickColumns = (JSON.parse(rw13TickLines[0]!) as { readonly columns: readonly string[] }).columns;
const rw13TickRows = rw13TickLines.slice(1).map(line => JSON.parse(line) as readonly unknown[]);
const rw16Events = JSON.parse(pinnedWaitMovementRw16FixtureText("events.json")) as Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;

const vectorOf = ([x, y, z]: SourceTriple): Vector3 => ({ x, y, z });
const rw13TickValue = (caseName: string, tick: number, column: string): number => {
  const row = rw13TickRows.find(candidate => candidate[0] === caseName && candidate[1] === tick);
  if (row === undefined) throw new Error(`${caseName} has no tick ${tick}.`);
  return row[rw13TickColumns.indexOf(column)] as number;
};
const stateAfterTheStep = (caseName: string) => rw13Events[caseName]!.find(row => row.event === "state after the step")!;
const multiplierOfCase = (caseName: string) => Math.fround(Number(/multiplier ([\d.]+)/.exec(caseName)![1]));

describe(`AController::AddMoveTo 0x1056c2a0 catch-up term against the RW13-7 replay (${rw13Citation})`, () => {
  it("RW13-7 gives T = f32(L / s * m) and V = f32(f32(p - L) / T) from 2D distances for all eight server position cases", () => {
    expect(Object.keys(termCases)).toHaveLength(8);
    for (const [caseName, termCase] of Object.entries(termCases)) {
      const state = stateAfterTheStep(caseName);
      const term = addMoveToCatchUpTerm({ server: vectorOf(termCase.server), target: vectorOf(termCase.target), location: vectorOf(state.location!),
        baseSpeed: rw13TickValue(caseName, 1, "getCurSpeed"), moveMultiplier: multiplierOfCase(caseName) });
      expect(term.remainingSeconds, caseName).toBeCloseTo(termCase.time, fixtureDigits);
      expect(term.speed, caseName).toBeCloseTo(termCase.term, fixtureDigits);
      expect(term.remainingSeconds, caseName).toBeCloseTo(state.catchTime6d0!, fixtureDigits);
      expect(term.speed, caseName).toBeCloseTo(state.catchSpeed6d4!, fixtureDigits);
    }
  });

  it("RW13-7 takes s = GetCurSpeed(-1) at packet time, 120 for the second move, which replaces T and V at once", () => {
    const secondMove = "second move before the term runs out, second";
    const [serverX, serverY, serverZ, targetX, targetY, targetZ] = rw13Events[secondMove]!.find(row => row.event === "AddMoveTo")!.args!;
    const state = stateAfterTheStep(secondMove);
    const term = addMoveToCatchUpTerm({ server: { x: serverX!, y: serverY!, z: serverZ! }, target: { x: targetX!, y: targetY!, z: targetZ! },
      location: vectorOf(state.location!), baseSpeed: rw13TickValue("second move before the term runs out", 114, "getCurSpeed"), moveMultiplier: 1 });
    expect(term.remainingSeconds).toBeCloseTo(state.catchTime6d0!, fixtureDigits);
    expect(term.speed).toBe(state.catchSpeed6d4);
  });

  it("RW13-7 guards: s <= 0, m <= 0 and L = 0 give T = V = 0 (RW16-6 '25 across, 20 up' called AddMoveTo(server, server) and left term6d0 0)", () => {
    const query = { server: { x: 10, y: 0, z: 0 }, target: { x: 200, y: 0, z: 0 }, location: { x: 0, y: 0, z: 0 }, baseSpeed: 40, moveMultiplier: 1 };
    expect(addMoveToCatchUpTerm({ ...query, baseSpeed: 0 })).toEqual(ZERO_CATCH_UP_TERM);
    expect(addMoveToCatchUpTerm({ ...query, moveMultiplier: 0 })).toEqual(ZERO_CATCH_UP_TERM);
    const rows = rw16Events["server point 25 across, 20 up"]!;
    const [serverX, serverY, serverZ, targetX, targetY, targetZ] = rows.find(row => "addMoveTo16" in row)!.addMoveTo16 as readonly number[];
    const location = rows.find(row => row.onValidateLocation16 === "done")!;
    expect([serverX, serverY, serverZ]).toEqual([targetX, targetY, targetZ]);
    expect(location.term6d0).toBe(0);
    expect(addMoveToCatchUpTerm({ ...query, server: { x: serverX!, y: serverY!, z: serverZ! }, target: { x: targetX!, y: targetY!, z: targetZ! },
      location: vectorOf(location.location as SourceTriple) })).toEqual(ZERO_CATCH_UP_TERM);
  });

  it(`RW16-5 'slow walk, server 150 behind' at m 0.5 gives T 4.375 and V -34.2857, a medium speed of -14.2857 (${rw16Citation})`, () => {
    const [serverX, serverY, serverZ, targetX, targetY, targetZ] = rw16Events["slow walk, server 150 behind"]!.find(row => "addMoveTo16" in row)!
      .addMoveTo16 as readonly number[];
    const moveMultiplier = 0.5, baseSpeed = 40;
    const term = addMoveToCatchUpTerm({ server: { x: serverX!, y: serverY!, z: serverZ! }, target: { x: targetX!, y: targetY!, z: targetZ! },
      location: { x: 10436, y: 94834, z: -3430.1619 }, baseSpeed, moveMultiplier });
    expect(term).toEqual({ remainingSeconds: 4.375, speed: Math.fround(-150 / 4.375) });
    expect(Math.fround(baseSpeed * moveMultiplier + term.speed)).toBeCloseTo(-14.2857, fixtureDigits);
  });

  it("RW13-7 OnValidateLocation writes f32((dist2D(D, L) - dist2D(D, server)) / T + m * s) with T the float 3.0 at 0x108822fc", () => {
    const state = rw13Events["ValidateLocation in the middle of a move, packet"]!.find(row => row.event === "state after the step")!;
    const destination = vectorOf(rw13Events["ValidateLocation in the middle of a move"]!.find(row => row.event === "AddMoveTo")!.args!.slice(3, 6) as unknown as SourceTriple);
    const serverInferredFromTheLoggedSpeed = { x: 10320, y: 94834, z: -3429.6365 };
    const speed = validateLocationMediumSpeed({ destination, location: vectorOf(state.location!), server: serverInferredFromTheLoggedSpeed, baseSpeed: 120,
      moveMultiplier: 1 });
    expect(speed).toBeCloseTo(133.3861, fixtureDigits);
    expect(state.catchTime6d0).toBe(PAWN_CATCH_UP_CONSTANTS.validateLocationMoveSeconds.value);
    expect(PAWN_CATCH_UP_CONSTANTS.validateLocationMoveSeconds.provenance).toContain("0x108822fc");
    expect(PAWN_CATCH_UP_CONSTANTS.validateLocationIdleDistance.value).toBe(2);
    expect(PAWN_CATCH_UP_CONSTANTS.validateLocationTraceDistance.value).toBe(200);
  });

  it("each OnValidateLocation constant is the value its cited delivery file decodes: 3.0, 2.0 and 200.0 in RW13-7 q7.json, the trace drop 10.0 in RW13-8 q8.json", () => {
    const decodedConstant = (claimFile: string, address: string) => decodedConstantsOf(claimFile).find(decoded => decoded.va === address)!;
    const { validateLocationMoveSeconds, validateLocationIdleDistance, validateLocationTraceDistance, validateLocationTraceDrop } = PAWN_CATCH_UP_CONSTANTS;
    expect(decodedConstant("q7.json", "0x108822fc").float32).toBe(validateLocationMoveSeconds.value);
    expect(decodedConstant("q7.json", "0x1085b788").float64).toBe(validateLocationIdleDistance.value);
    expect(decodedConstant("q7.json", "0x1089de88").float64).toBe(validateLocationTraceDistance.value);
    expect(decodedConstantsOf("q7.json").map(decoded => decoded.va)).not.toContain("0x1089de78");
    expect(q7.claims[0]!.replay.map(row => row.disasm).join("; ")).toContain("fsub qword ptr [0x1089de78]; fstp dword ptr [esp + 0x24]");
    expect(decodedConstant("q8.json", "0x1089de78")).toEqual({ va: "0x1089de78", bytesHex: "0000000000002440", float64: validateLocationTraceDrop.value });
    expect(validateLocationTraceDrop.provenance).toContain("RW13-8 q8.json b4864ea8");
    expect([validateLocationMoveSeconds, validateLocationIdleDistance, validateLocationTraceDistance, validateLocationTraceDrop].map(row => row.status))
      .toEqual(Array(4).fill("confirmed-interlude"));
  });

  it("RW13-7 the pawn tick counts T down by the frame seconds, clears T and V together at T <= 0, rebuilds the speed from V and drops a one-tick override", () => {
    const running: PawnCatchUpState = { term: { remainingSeconds: 0.01, speed: 8 }, rebuiltSpeed: 0, mediumSpeedOverride: { environment: "ground", speed: 133 } };
    expect(catchUpAfterPawnTick(running, 0.004)).toEqual({ term: { remainingSeconds: Math.fround(0.01 - 0.004), speed: 8 }, rebuiltSpeed: 8, mediumSpeedOverride: null });
    expect(catchUpAfterPawnTick(running, 0.01)).toEqual(INITIAL_PAWN_CATCH_UP);
    expect(catchUpAfterPawnTick(INITIAL_PAWN_CATCH_UP, 0.5)).toEqual(INITIAL_PAWN_CATCH_UP);
  });
});

describe("CalcVelocity 0x10639950 takes the medium speed with no clamp (RW16-5)", () => {
  const far = { location: { x: 0, y: 0, z: 0 }, destination: { x: -350, y: 0, z: 0 }, offset: 0, tickSeconds: 0.004, measuresVertical: false };

  it("walks a negative speed away from the target and replaces it by d / dt toward the target only within one step", () => {
    expect(calculatePawnVelocity({ ...far, speed: Math.fround(-14.2857) }).x).toBeCloseTo(14.2857, fixtureDigits);
    const near = calculatePawnVelocity({ ...far, destination: { x: -0.04, y: 0, z: 0 }, speed: -14.2857 });
    expect(near.x).toBeCloseTo(-10, fixtureDigits);
    expect(calculatePawnVelocity({ ...far, speed: 120 }).x).toBe(-120);
    expect(calculatePawnVelocity({ ...far, destination: { x: -0.2, y: 0, z: 0 }, speed: 120 }).x).toBeCloseTo(-50, fixtureDigits);
  });
});

describe("advancePawnSimulation reads the speeds rebuilt at the previous pawn tick (RW13-7, RW16-2 tick order)", () => {
  const groundSpeeds: PawnSpeeds = { walk: 40, run: 120, swimWalk: 50, swimRun: 50, flyWalk: null, flyRun: null, nonAttackSpeedRate: 1 };
  const walker: PawnTraits = { isLocalPlayer: false, runStart: npcRunsFromFirstTick, flies: false };

  it("moves the first tick after AddMoveTo at the old speed and the second at s * m + V (rows 6712 and 6713)", () => {
    const context = pawnContext(boxVolumeWorld([floorSlab(0)]));
    const body = standingPawn(centreAboveFloor(0, 0, 0));
    const start: PawnSimulation = { body, yaw: 0, desiredYaw: null, skillCastTurn: null, moveTimerSeconds: 0,
      speedGap: null, goal: pawnMoveGoalFrom(body.location, { destination: centreAboveFloor(-220, 0, 0), offset: 0, runs: false, speeds: groundSpeeds }),
      catchUp: { ...INITIAL_PAWN_CATCH_UP, term: { remainingSeconds: 4.5, speed: Math.fround(40 / 4.5) } } };
    const first = advancePawnSimulation(context, start, walker, 0.0032);
    expect(first.body.velocity.x).toBeCloseTo(-40, fixtureDigits);
    expect(first.catchUp.term.remainingSeconds).toBeCloseTo(rw13TickValue("run, multiplier 1.0, server position +40", 1, "catchTime6d0"), fixtureDigits);
    const second = advancePawnSimulation(context, first, walker, 0.0041);
    expect(second.body.velocity.x).toBeCloseTo(-rw13TickValue("run, multiplier 1.0, server position +40", 2, "groundSpeed1550"), fixtureDigits);
  });

  it("uses one medium speed for every substep of a split swimming frame, so a term ending inside the frame still covers all of it", () => {
    const context = pawnContext(boxVolumeWorld([waterBox([0, 0, 0], [2048, 2048, 512])]));
    const body = standingPawn({ x: 0, y: 0, z: 0 }, "swimming");
    const swimming: PawnSimulation = { body, yaw: 0, desiredYaw: null, skillCastTurn: null, moveTimerSeconds: 0, speedGap: null,
      goal: pawnMoveGoalFrom(body.location, { destination: { x: 1000, y: 0, z: 0 }, offset: 0, runs: false, speeds: groundSpeeds }),
      catchUp: { term: { remainingSeconds: 0.03, speed: 20 }, rebuiltSpeed: 20, mediumSpeedOverride: null } };
    const first = advancePawnSimulation(context, swimming, walker, 0.1);
    expect(first.body.location.x).toBeCloseTo(7, fixtureDigits);
    expect(first.catchUp).toEqual(INITIAL_PAWN_CATCH_UP);
    const overridden = advancePawnSimulation(context, { ...first, catchUp: { ...first.catchUp, mediumSpeedOverride: { environment: "water", speed: 30 } } }, walker, 0.1);
    expect(overridden.body.location.x - first.body.location.x).toBeCloseTo(3, fixtureDigits);
    expect(overridden.catchUp.mediumSpeedOverride).toBeNull();
    const rebuilt = advancePawnSimulation(context, overridden, walker, 0.1);
    expect(rebuilt.body.location.x - overridden.body.location.x).toBeCloseTo(5, fixtureDigits);
  });
});
