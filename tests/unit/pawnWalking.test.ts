import { describe, expect, it } from "vitest";
import type { Vector3 } from "../../src/shared/math/vector3";
import { singleLineCheck } from "../../src/scene/world/movement/core/lineCheck";
import type { PawnBody } from "../../src/scene/world/movement/core/pawnBody";
import { advancePawnSimulation, pawnMoveGoalFrom, type PawnSimulation, type PawnTraits } from "../../src/scene/world/movement/core/pawnPhysics";
import { INITIAL_PAWN_CATCH_UP } from "../../src/scene/world/movement/core/pawnCatchUpTerm";
import { headingTowards, normalYawRate, turnYawTowards, yawStepForTick } from "../../src/scene/world/movement/core/pawnRotation";
import { npcRunsFromFirstTick, pawnRunStartOfWalkAnimFrame, unservedPawnRunStart } from "../../src/scene/world/movement/core/pawnRunStart";
import { calculatePawnVelocity, currentPawnSpeed, hasPawnArrived, type PawnSpeeds } from "../../src/scene/world/movement/core/pawnVelocity";
import { sameFloorBaseActor, walkPawn } from "../../src/scene/world/movement/core/pawnWalking";
import type { GoldenTrace } from "../support/goldenTrace";
import type { CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import type { CollisionPrimitive } from "../../src/scene/world/movement/core/collisionTrace";
import { expectMovementGoldenTrace, terrainWorldPoint } from "../fixtures/movement/movementCollisionFixtures";
import { rm12FloorFixture, type Rm12FloorFixture } from "../fixtures/movement/pawnFloorPlacementRm12";
import {
  boxVolumeWorld, bspFloorWorld, centreAboveFloor, flatTerrainWorld, floorSlab, pawnContext, pawnRules, standingPawn, syntheticPawnHalfHeight,
  syntheticPawnRadius, terrainQuadCentre,
} from "../fixtures/movement/pawnWorldFixtures";

const frameSeconds = 1 / 60;
const groundSpeeds: PawnSpeeds = { walk: 80, run: 115, swimWalk: null, swimRun: null, flyWalk: null, flyRun: null, nonAttackSpeedRate: 1 };
const servedChargrpWalkAnimFrame = 12;
const servedRunStart = pawnRunStartOfWalkAnimFrame(servedChargrpWalkAnimFrame, pawnRules);
const remotePawn: PawnTraits = { isLocalPlayer: false, runStart: npcRunsFromFirstTick, flies: false };
const localPlayer: PawnTraits = { isLocalPlayer: true, runStart: servedRunStart, flies: false };

function simulationTowards(body: PawnBody, destination: Vector3, runs: boolean): PawnSimulation {
  return { body, yaw: 0, desiredYaw: null, skillCastTurn: null, goal: pawnMoveGoalFrom(body.location, { destination, offset: 0, runs, speeds: groundSpeeds }), moveTimerSeconds: 0, speedGap: null, catchUp: INITIAL_PAWN_CATCH_UP };
}

function advanceFrames(simulation: PawnSimulation, traits: PawnTraits, frameCount: number, world = boxVolumeWorld([floorSlab(0)])): PawnSimulation[] {
  const context = pawnContext(world);
  const frames: PawnSimulation[] = [];
  let current = simulation;
  for (let frame = 0; frame < frameCount; frame += 1) {
    current = advancePawnSimulation(context, current, traits, frameSeconds);
    frames.push(current);
  }
  return frames;
}

function floorProbeHit(location: Vector3, world: CollisionWorld) {
  const probe = pawnRules.pawn.floorProbe;
  return singleLineCheck(world, {
    start: location, end: { ...location, z: location.z - probe }, extent: { x: syntheticPawnRadius, y: syntheticPawnRadius, z: syntheticPawnHalfHeight },
  }, pawnRules);
}

function floorGap(location: Vector3, world = boxVolumeWorld([floorSlab(0)])): number {
  return pawnRules.pawn.floorProbe * (floorProbeHit(location, world)?.time ?? 1);
}

describe("calcVelocity, GetCurSpeed and arrival", () => {
  it("moves at full speed from rest with no acceleration ramp and clamps to the remaining distance over the tick", () => {
    const fromRest = calculatePawnVelocity({ location: { x: 0, y: 0, z: 0 }, destination: { x: 300, y: 400, z: 90 }, offset: 0, speed: 80, tickSeconds: 0.05, measuresVertical: false });
    expect(fromRest).toEqual({ x: Math.fround(48), y: Math.fround(64), z: 0 });
    const nearGoal = calculatePawnVelocity({ location: { x: 0, y: 0, z: 0 }, destination: { x: 3, y: 0, z: 0 }, offset: 1, speed: 80, tickSeconds: 0.05, measuresVertical: false });
    expect(nearGoal.x).toBeCloseTo(40, 4);
  });

  it("measures 3D distance when swimming or flying", () => {
    const velocity = calculatePawnVelocity({ location: { x: 0, y: 0, z: 0 }, destination: { x: 0, y: 0, z: 500 }, offset: 0, speed: 50, tickSeconds: 0.05, measuresVertical: true });
    expect(velocity).toEqual({ x: 0, y: 0, z: 50 });
  });

  it("arrives within the offset plus the arrival slack", () => {
    const query = { location: { x: 0, y: 0, z: 0 }, destination: { x: 10.005, y: 0, z: 40 }, offset: 10, measuresVertical: false };
    expect(hasPawnArrived(query, pawnRules)).toBe(true);
    expect(hasPawnArrived({ ...query, destination: { x: 10.02, y: 0, z: 0 } }, pawnRules)).toBe(false);
  });

  it("walks until MoveTimer passes the served WalkAnimFrameInMove / 30 for a non-npc pawn and runs at once for an npc", () => {
    const query = { speeds: groundSpeeds, environment: "ground" as const, runs: true, runStart: servedRunStart, catchUpSpeed: 0 };
    expect(servedRunStart).toEqual({ kind: "walks-until-limit", walkAnimFrameInMove: 12, limitSeconds: 12 / 30 });
    expect(currentPawnSpeed({ ...query, moveTimerSeconds: 0.4 })).toBe(80);
    expect(currentPawnSpeed({ ...query, moveTimerSeconds: 0.41 })).toBe(115);
    expect(currentPawnSpeed({ ...query, runStart: npcRunsFromFirstTick, moveTimerSeconds: 0 })).toBe(115);
    expect(currentPawnSpeed({ ...query, runs: false, moveTimerSeconds: 3 })).toBe(80);
  });

  it("holds a running ground move on the chargrp-walk-anim-frame-unserved gap, but walks and swims without the run start", () => {
    const query = { speeds: { ...groundSpeeds, swimWalk: 50, swimRun: 50 }, environment: "ground" as const, runs: true, moveTimerSeconds: 3, catchUpSpeed: 0,
      runStart: unservedPawnRunStart("chargrp-not-in-catalog") };
    expect(currentPawnSpeed(query)).toBe("chargrp-walk-anim-frame-unserved");
    expect(currentPawnSpeed({ ...query, runs: false })).toBe(80);
    expect(currentPawnSpeed({ ...query, environment: "water" })).toBe(50);
  });

  it("scales by NonAttackSpeedRate and leaves an environment without speeds unresolved", () => {
    const query = { speeds: { ...groundSpeeds, nonAttackSpeedRate: 1.5 }, environment: "ground" as const, runs: false, runStart: npcRunsFromFirstTick, moveTimerSeconds: 0, catchUpSpeed: 0 };
    expect(currentPawnSpeed(query)).toBe(120);
    expect(currentPawnSpeed({ ...query, environment: "water" })).toBe("speed-unresolved");
  });

  it("scales the run and the walk phase of a run start by the served move multiplier, as the SPD-1 pawn tick sets GroundSpeed", () => {
    const moveMultiplier = Math.fround(1.1);
    const query = { speeds: { ...groundSpeeds, nonAttackSpeedRate: moveMultiplier }, environment: "ground" as const, runs: true, runStart: servedRunStart, catchUpSpeed: 0 };
    expect(currentPawnSpeed({ ...query, moveTimerSeconds: 0.41 })).toBe(Math.fround(115 * moveMultiplier));
    expect(currentPawnSpeed({ ...query, moveTimerSeconds: 0.41 })).toBeCloseTo(126.5, 4);
    expect(currentPawnSpeed({ ...query, moveTimerSeconds: 0.4 })).toBeCloseTo(88, 4);
    expect(currentPawnSpeed({ ...query, runs: false, moveTimerSeconds: 3 })).toBeCloseTo(88, 4);
    expect(currentPawnSpeed({ ...query, speeds: { ...groundSpeeds, nonAttackSpeedRate: null }, moveTimerSeconds: 3 })).toBe("move-multiplier-unserved");
    expect(currentPawnSpeed({ ...query, speeds: { ...groundSpeeds, nonAttackSpeedRate: null }, environment: "water", moveTimerSeconds: 3 })).toBe("move-multiplier-unserved");
  });
});

describe("fixed-rate yaw", () => {
  it("measures headings from +X as FVector::Rotation does, truncating 65535 units per turn, so +Y is 16383 and -X is 32767", () => {
    const origin = { x: 0, y: 0, z: 0 };
    expect(headingTowards(origin, { x: 1, y: 0, z: 0 })).toBe(0);
    expect(headingTowards(origin, { x: 0, y: 1, z: 0 })).toBe(16383);
    expect(headingTowards(origin, { x: -1, y: 0, z: 0 })).toBe(32767);
    expect(headingTowards(origin, { x: 0, y: -1, z: 0 })).toBe(49153);
  });

  it("turns the shorter way by at most the rounded local rate or the truncated rate of other pawns", () => {
    expect(yawStepForTick(frameSeconds, true, normalYawRate(true, pawnRules))).toBe(1500);
    expect(yawStepForTick(0.015, false, normalYawRate(false, pawnRules))).toBe(Math.trunc(65000 * 0.015));
    expect(turnYawTowards(1000, 64536, 500)).toBe(500);
    expect(turnYawTowards(65000, 200, 1500)).toBe(200);
    expect(turnYawTowards(0, 32768, 1500)).toBe(64036);
  });
});

describe("walking with the floor probe and the floor gap band", () => {
  it("walks at 80 units per second for one second and covers 80 units within 0.05", () => {
    const frames = advanceFrames(simulationTowards(standingPawn(centreAboveFloor(0, 0, 0)), { x: 1000, y: 0, z: 0 }, false), remotePawn, 60);
    expect(frames.at(-1)!.body.location.x).toBeCloseTo(80, 1);
    expect(Math.abs(frames.at(-1)!.body.location.x - 80)).toBeLessThan(0.05);
    expect(frames.every(frame => frame.body.mode === "walking")).toBe(true);
  });

  it("walks 0.4 s before the run starts, covering 0.4 * 80 + 0.6 * 115 = 101 units within 0.5", () => {
    const frames = advanceFrames(simulationTowards(standingPawn(centreAboveFloor(0, 0, 0)), { x: 1000, y: 0, z: 0 }, true), localPlayer, 60);
    expect(Math.abs(frames.at(-1)!.body.location.x - 101)).toBeLessThan(0.5);
  });

  it("changes to the run speed one tick after MoveTimer passes the limit, as GetCurSpeed follows the run clip", () => {
    const eighthSecondTick = 0.125, context = pawnContext(boxVolumeWorld([floorSlab(0)]));
    let current = simulationTowards(standingPawn(centreAboveFloor(0, 0, 0)), { x: 1000, y: 0, z: 0 }, true);
    const ticks: { readonly moveTimerSeconds: number; readonly speed: number }[] = [];
    for (let tick = 0; tick < 5; tick += 1) {
      current = advancePawnSimulation(context, current, localPlayer, eighthSecondTick);
      ticks.push({ moveTimerSeconds: current.moveTimerSeconds, speed: current.body.velocity.x });
    }
    expect(ticks).toEqual([{ moveTimerSeconds: 0.125, speed: 80 }, { moveTimerSeconds: 0.25, speed: 80 }, { moveTimerSeconds: 0.375, speed: 80 },
      { moveTimerSeconds: 0.5, speed: 80 }, { moveTimerSeconds: 0.625, speed: 115 }]);
  });

  it("does not move a running pawn whose run start is unserved", () => {
    const unservedPlayer: PawnTraits = { ...localPlayer, runStart: unservedPawnRunStart("chargrp-row-15-not-served") };
    const [frame] = advanceFrames(simulationTowards(standingPawn(centreAboveFloor(0, 0, 0)), { x: 1000, y: 0, z: 0 }, true), unservedPlayer, 1);
    expect(frame).toMatchObject({ speedGap: "chargrp-walk-anim-frame-unserved", moveTimerSeconds: 0, body: { location: { x: 0 } } });
  });

  it("settles a walking pawn into the floor gap band and keeps it there", () => {
    const high = standingPawn({ x: 0, y: 0, z: syntheticPawnHalfHeight + 8 });
    const frames = advanceFrames(simulationTowards(high, { x: 500, y: 0, z: 0 }, false), remotePawn, 30);
    for (const frame of frames.slice(1)) {
      const gap = floorGap(frame.body.location);
      expect(gap).toBeGreaterThanOrEqual(pawnRules.pawn.floorBand.minimum);
      expect(gap).toBeLessThanOrEqual(pawnRules.pawn.floorBand.maximum);
    }
    expect(frames.at(-1)!.body.floor).toMatchObject({ kind: "volume" });
  });

  it("hands the unused time to falling when the floor ends", () => {
    const world = boxVolumeWorld([floorSlab(0, -2048, 0)]);
    const step = walkPawn(pawnContext(world), standingPawn(centreAboveFloor(-5, 0, 0)), { x: 400, y: 0, z: 0 }, 0.1, false);
    expect(step.body.mode).toBe("falling");
    expect(step.body.floor).toBeNull();
    expect(step.body.velocity.z).toBe(0);
    expect(step.unusedSeconds).toBe(0);
    const standing = walkPawn(pawnContext(world), standingPawn(centreAboveFloor(100, 0, 0)), { x: 0, y: 0, z: 0 }, 0.1, false);
    expect(standing).toMatchObject({ body: { mode: "falling" }, unusedSeconds: 0.1 });
  });

  it("pins a declared walk with a turn in a float32 golden trace", () => {
    const start = simulationTowards(standingPawn(centreAboveFloor(0, 0, 0)), { x: -120, y: 160, z: 0 }, true);
    const frames = advanceFrames(start, localPlayer, 150);
    const trace: GoldenTrace = {
      seed: 0, stepSeconds: frameSeconds, columns: ["frame", "x", "y", "z", "velocityX", "velocityY", "yaw", "moving"],
      rows: frames.map((frame, frameIndex) => [frameIndex, frame.body.location.x, frame.body.location.y, frame.body.location.z,
        frame.body.velocity.x, frame.body.velocity.y, frame.yaw, frame.goal === null ? 0 : 1]),
    };
    expect(frames.at(-1)!.goal).toBeNull();
    expect(frames.at(-1)!.yaw).toBe(headingTowards(start.body.location, start.goal!.focalPoint));
    expectMovementGoldenTrace("pawn-walking-turn.golden.json", trace);
  });
});

describe("APawn::physWalking floor settle against the RM-12 flat fixtures (Engine.dll 4dd2f63c 0x1063F750)", () => {
  const floorZ = 0;
  const floors: Readonly<Record<Rm12FloorFixture["primitive"], { readonly world: CollisionWorld; readonly point: { readonly x: number; readonly y: number } }>> = {
    Terrain: { world: flatTerrainWorld(floorZ), point: terrainQuadCentre },
    BSP: { world: bspFloorWorld(floorZ), point: { x: 0, y: 0 } },
  };
  const standingStill = { x: 0, y: 0, z: 0 };
  const pawnWithBottomGap = (primitive: Rm12FloorFixture["primitive"], bottomGap: number, floor: CollisionPrimitive | null): PawnBody => {
    const { point } = floors[primitive];
    return { ...standingPawn({ x: point.x, y: point.y, z: Math.fround(floorZ + syntheticPawnHalfHeight + bottomGap) }), floor };
  };
  const floorPrimitiveOf = (primitive: Rm12FloorFixture["primitive"]) =>
    floorProbeHit(pawnWithBottomGap(primitive, 2.5, null).location, floors[primitive].world)!.primitive;
  const stepStill = (primitive: Rm12FloorFixture["primitive"], body: PawnBody) =>
    walkPawn(pawnContext(floors[primitive].world), body, standingStill, frameSeconds, false).body;

  it.each(["Terrain", "BSP"] as const)("sweeps the full 12 units down when the %s gap is over 2.4 and then rests in the band", primitive => {
    const fixture = rm12FloorFixture(primitive, "downward-settle");
    const settled = stepStill(primitive, pawnWithBottomGap(primitive, 8, floorPrimitiveOf(primitive)));
    expect(settled.location.z).toBeCloseTo(fixture.locationZNominal, 4);
    expect(floorGap(settled.location, floors[primitive].world)).toBeCloseTo(fixture.reportedProbeGapNominal, 4);
    expect(settled.restsInFloorBand).toBe(false);
    const rested = stepStill(primitive, settled);
    expect(rested).toMatchObject({ location: settled.location, restsInFloorBand: true, velocity: standingStill });
  });

  it.each([["Terrain", 1], ["BSP", 2]] as const)("moves a pawn on the same %s floor with a reported gap under 1.9 up to the close-floor fixture", (primitive, bottomGap) => {
    const fixture = rm12FloorFixture(primitive, "close-floor-upward");
    const raised = stepStill(primitive, pawnWithBottomGap(primitive, bottomGap, floorPrimitiveOf(primitive)));
    expect(raised.location.z).toBeCloseTo(fixture.locationZNominal, 4);
    expect(floorGap(raised.location, floors[primitive].world)).toBeCloseTo(fixture.reportedProbeGapNominal, 4);
  });

  it("sweeps down when the floor changed although the reported gap sits in the band", () => {
    const settled = stepStill("Terrain", pawnWithBottomGap("Terrain", 2.65, null));
    expect(settled.location.z).toBeCloseTo(rm12FloorFixture("Terrain", "downward-settle").locationZNominal, 4);
    expect(settled.floor).toEqual(floorPrimitiveOf("Terrain"));
  });

  it("sweeps down rather than up when the floor changed and the reported gap is under 1.9", () => {
    const start = pawnWithBottomGap("Terrain", 1, null);
    const swept = stepStill("Terrain", start);
    expect(swept.location.z).toBe(start.location.z);
    expect(swept.restsInFloorBand).toBe(false);
  });

  it("moves a pawn whose reported gap is only the float32 hit time left over by the 0.5 pullback (SM-3) up by the 2.15 target", () => {
    const terrainTraceBias = pawnRules.backoff.terrain.kind === "fixed-distance" ? pawnRules.backoff.terrain.distance : Number.NaN;
    const start = pawnWithBottomGap("Terrain", terrainTraceBias, floorPrimitiveOf("Terrain"));
    const exactHitTime = terrainTraceBias / pawnRules.pawn.floorProbe;
    expect(floorGap(start.location, floors.Terrain.world)).toBe(pawnRules.pawn.floorProbe * Math.fround(Math.fround(exactHitTime) - exactHitTime));
    const raised = stepStill("Terrain", start);
    expect(raised.location.z).toBeCloseTo(start.location.z + pawnRules.pawn.floorBand.target, 4);
  });

  it("keeps a walking pawn on its settled height across terrain quad boundaries because Base stays the one TerrainInfo", () => {
    const point = terrainWorldPoint(0.6, 1.5);
    const context = pawnContext(floors.Terrain.world);
    const close = standingPawn({ x: point.x, y: point.y, z: Math.fround(floorZ + syntheticPawnHalfHeight + 1) });
    const closeOnItsFloor = { ...close, floor: floorProbeHit(close.location, floors.Terrain.world)!.primitive };
    const settled = walkPawn(context, closeOnItsFloor, standingStill, frameSeconds, false).body;
    expect(settled.location.z).toBeCloseTo(rm12FloorFixture("Terrain", "close-floor-upward").locationZNominal, 4);
    const walkVelocity = { x: 300, y: 0, z: 0 };
    let current = settled;
    const heights: number[] = [];
    const quadIndices = new Set<number>();
    for (let tick = 0; tick < 120; tick += 1) {
      current = walkPawn(context, current, walkVelocity, frameSeconds, false).body;
      heights.push(current.location.z);
      if (current.floor?.kind === "terrain") quadIndices.add(current.floor.quadIndex);
    }
    expect(quadIndices.size).toBeGreaterThan(1);
    expect([...new Set(heights)]).toEqual([settled.location.z]);
  });

  it("keeps Base on the main TerrainInfo when the floor quad changes tile inside the terrain window (SM-2 q7, LineCheckWithQuad 0x1072190a)", () => {
    const westQuad: CollisionPrimitive = { kind: "terrain", tileId: "19_20", cellId: "19_20/chunk-3-2", quadIndex: 5 };
    const eastQuad: CollisionPrimitive = { kind: "terrain", tileId: "20_20", cellId: "20_20/chunk-0-2", quadIndex: 7 };
    expect(sameFloorBaseActor(westQuad, eastQuad)).toBe(true);
    expect(sameFloorBaseActor({ kind: "bsp-tree", tileId: "19_20" }, { kind: "bsp-tree", tileId: "20_20" })).toBe(false);
    expect(sameFloorBaseActor(null, eastQuad)).toBe(false);
  });

  it("rests a pawn on the same floor inside the band with zero velocity and does not move it", () => {
    const start = pawnWithBottomGap("BSP", 3.4, floorPrimitiveOf("BSP"));
    const rested = stepStill("BSP", start);
    expect(rested).toMatchObject({ location: start.location, restsInFloorBand: true, velocity: standingStill });
    expect(stepStill("BSP", rested)).toEqual(rested);
  });
});
