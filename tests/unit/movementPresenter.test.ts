import { describe, expect, it } from "vitest";
import type { SourcePosition, WorldPosition } from "../../src/world/sourceFrame";
import type { SourceCollisionCylinder, WorldEvent } from "../../src/world/worldTypes";
import { createCollisionWorld, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import {
  createMovementPresenter, MovementPresenterError, type MovementIntent, type MovementPresenter,
} from "../../src/scene/world/movement/movementPresenter";
import { rm12FloorFixture } from "../fixtures/movement/pawnFloorPlacementRm12";
import { blockingBox, boxVolumeWorld, bspFloorWorld, floorSlab, pawnRules, syntheticPawnHalfHeight, waterBox } from "../fixtures/movement/pawnWorldFixtures";
import { npcRunsFromFirstTick, unservedPawnRunStart, type PawnRunStart } from "../../src/scene/world/movement/core/pawnRunStart";

const frameSeconds = 1 / 60;
const localPlayerId = "local-player";
const feetZ = 3;

interface TimedIntent {
  readonly frame: number;
  readonly intent: MovementIntent;
}

function presenterOn(world: CollisionWorld, runStart: PawnRunStart = npcRunsFromFirstTick) {
  const intents: TimedIntent[] = [];
  let frame = 0;
  const presenter = createMovementPresenter({
    collisionWorld: world, rules: pawnRules, reportIntent: intent => intents.push({ frame, intent }),
    pawnTraits: entityId => ({ isLocalPlayer: entityId === localPlayerId, runStart, flies: false }),
  });
  const advanceFrames = (frameCount: number) => {
    for (let index = 0; index < frameCount; index += 1) {
      frame += 1;
      presenter.advance(frameSeconds);
    }
  };
  return { presenter, intents, advanceFrames };
}

const moveEvent = (entityId: string, origin: SourcePosition, destination: SourcePosition, moveType = 0): WorldEvent => ({
  type: "move", entityId, origin, destination, moveType, speeds: { walk: 80, run: 115, nonAttackSpeedRate: 1 }, collision: { radius: 9, height: syntheticPawnHalfHeight },
});

const swimmingMoveEvent = (entityId: string, origin: SourcePosition, destination: SourcePosition): WorldEvent => ({
  type: "move", entityId, origin, destination, moveType: 0, speeds: { walk: 80, run: 115, swimWalk: 50, swimRun: 70, nonAttackSpeedRate: 1 }, collision: { radius: 9, height: syntheticPawnHalfHeight },
});

const spawnEvent = (entityId: string, position: WorldPosition, collision: SourceCollisionCylinder | null): WorldEvent => ({
  type: "spawn", collision,
  entity: { id: entityId, kind: "monster", displayName: entityId, position, orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle" },
});

const pawnOf =(presenter: MovementPresenter, entityId: string) => presenter.inspection().pawns.find(pawn => pawn.entityId === entityId)!;

describe("movementPresenter applies server movement through the MOVE-01 port", () => {
  it("walks a pawn to its move goal along the floor, turning at the local yaw rate, and stops there", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 0, y: 200, z: feetZ }));
    advanceFrames(1);
    expect(pawnOf(presenter, localPlayerId).heading).toBe(1500);
    advanceFrames(240);
    const pawn = pawnOf(presenter, localPlayerId);
    expect(pawn.hasMoveGoal).toBe(false);
    expect(pawn.heading).toBe(16384);
    expect(Math.abs(pawn.feetPosition.y - 200)).toBeLessThanOrEqual(pawnRules.pawn.arrivalSlack);
    expect(pawn).toMatchObject({ mode: "walking", heldReason: null, floor: { kind: "volume" } });
  });

  it("reads one pawn's source cylinder by id, and none for a pawn it does not present", () => {
    const { presenter } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 0, y: 200, z: feetZ }));
    const pawn = pawnOf(presenter, localPlayerId);
    expect(presenter.pawnSourceCylinder(localPlayerId)).toEqual({ location: { ...pawn.location }, collisionRadiusUnits: pawn.collisionRadius, yawUnits: pawn.heading });
    expect(presenter.pawnSourceCylinder("not-presented")).toBeNull();
  });

  it("reports the local position every second while moving plus once after the stop", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 400, y: 0, z: feetZ }));
    advanceFrames(7 * 60);
    const reports = intents.filter(entry => entry.intent.type === "report-position");
    expect(reports).toHaveLength(5);
    expect(intents.filter(entry => entry.intent.type === "cannot-move")).toHaveLength(0);
    reports.slice(1).forEach((report, index) => expect(report.frame - reports[index]!.frame).toBeGreaterThanOrEqual(60));
    const stoppedFeet = pawnOf(presenter, localPlayerId).feetPosition;
    expect(reports.at(-1)!.intent).toEqual({ type: "report-position", position: stoppedFeet, heading: 0 });
    expect(reports.at(-2)!.frame).toBeLessThan(5 * 60);
    expect(reports.at(-1)!.frame).toBeGreaterThan(5 * 60);
  });

  it("stops locally and sends cannot-move once when a wall blocks progress", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0), blockingBox([132, 0, 256], [32, 512, 256])]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 300, y: 0, z: feetZ }));
    advanceFrames(4 * 60);
    const cannotMove = intents.filter(entry => entry.intent.type === "cannot-move");
    expect(cannotMove).toHaveLength(1);
    const pawn = pawnOf(presenter, localPlayerId);
    expect(pawn.hasMoveGoal).toBe(false);
    expect(pawn.feetPosition.x).toBeLessThan(100 - 9);
    expect(pawn.feetPosition.y).toBe(0);
    expect(cannotMove[0]!.intent).toEqual({ type: "cannot-move", position: pawn.feetPosition, heading: 0 });
  });

  it("holds a pawn whose collision has not loaded and reports collision-not-ready for it", () => {
    const world = createCollisionWorld();
    world.requireCell("90_90/unloaded", { minimumX: -512, minimumY: -512, maximumX: 512, maximumY: 512 });
    const { presenter, intents, advanceFrames } = presenterOn(world);
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 300, y: 0, z: feetZ }));
    advanceFrames(90);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({
      heldReason: "collision-not-ready", hasMoveGoal: true, feetPosition: { x: 0, y: 0, z: feetZ },
    });
    expect(intents).toEqual([]);
  });

  it("holds a pawn outside every collision cell and reports collision-cell-absent instead of letting it fall", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 4200, y: 0, z: feetZ }, { x: 4500, y: 0, z: feetZ }));
    advanceFrames(90);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({
      heldReason: "collision-cell-absent", hasMoveGoal: true, feetPosition: { x: 4200, y: 0, z: feetZ },
    });
    expect(intents).toEqual([]);
  });

  it("holds a walking pawn at the frame that would end outside every collision cell, so it stops inside the last cell footprint", () => {
    const cellFootprintMaximumX = 4096;
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0, 2048, 6144)]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: cellFootprintMaximumX - 6, y: 0, z: feetZ }, { x: 4500, y: 0, z: feetZ }));
    advanceFrames(90);
    const pawn = pawnOf(presenter, localPlayerId);
    expect(pawn).toMatchObject({ heldReason: "collision-cell-absent", hasMoveGoal: true, mode: "walking", readiness: "no-collision-cell" });
    expect(pawn.feetPosition.x).toBeGreaterThan(cellFootprintMaximumX - 6);
    expect(pawn.feetPosition.x).toBeLessThan(cellFootprintMaximumX);
    expect(intents.filter(entry => entry.intent.type === "cannot-move")).toEqual([]);
  });

  it("holds a local pawn whose move record lacks the swim speed as speed-unresolved without reporting cannot-move", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(-600), waterBox([0, 0, -250], [2048, 2048, 250])]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: -300 }, { x: 0, y: 0, z: -400 }));
    advanceFrames(90);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({
      heldReason: "speed-unresolved", hasMoveGoal: true, feetPosition: { x: 0, y: 0, z: -300 },
    });
    expect(intents).toEqual([]);
  });

  it("holds a move record without a served move multiplier on move-multiplier-unserved without reporting cannot-move", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent({ ...moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 0, y: 200, z: feetZ }), speeds: { walk: 80, run: 115 } } as WorldEvent);
    advanceFrames(60);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ heldReason: "move-multiplier-unserved", hasMoveGoal: true, feetPosition: { x: 0, y: 0 } });
    expect(intents).toEqual([]);
  });

  it("holds a running pawn with no served chargrp walkanimframe on chargrp-walk-anim-frame-unserved, and walks it on the walk move type", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]), unservedPawnRunStart("chargrp-not-in-catalog"));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 0, y: 200, z: feetZ }, pawnRules.pawn.runMoveType));
    advanceFrames(60);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ heldReason: "chargrp-walk-anim-frame-unserved", hasMoveGoal: true, feetPosition: { x: 0, y: 0 } });
    expect(intents).toEqual([]);
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 0, y: 200, z: feetZ }, pawnRules.pawn.walkMoveType));
    advanceFrames(60);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ heldReason: null, hasMoveGoal: true });
    expect(pawnOf(presenter, localPlayerId).feetPosition.y).toBeGreaterThan(70);
  });

  it("restarts the stuck window after a hold so a resumed swim is not reported as cannot-move", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(-600), waterBox([0, 0, -250], [2048, 2048, 250])]));
    const swimMove = swimmingMoveEvent(localPlayerId, { x: 0, y: 0, z: -300 }, { x: 0, y: 0, z: -400 });
    presenter.applyEvent(swimMove);
    advanceFrames(1);
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: -300 }, { x: 0, y: 0, z: -400 }));
    advanceFrames(60);
    expect(pawnOf(presenter, localPlayerId).heldReason).toBe("speed-unresolved");
    presenter.applyEvent(swimMove);
    advanceFrames(1);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ heldReason: null, hasMoveGoal: true });
    expect(intents.filter(entry => entry.intent.type === "cannot-move")).toEqual([]);
  });

  it("snaps a remote pawn to a move origin farther than the snap threshold and walks the local pawn from where it stands", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent("remote", { x: 0, y: 0, z: feetZ }, { x: 0, y: 0, z: feetZ }));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 0, y: 0, z: feetZ }));
    advanceFrames(1);
    presenter.applyEvent(moveEvent("remote", { x: 150, y: 0, z: feetZ }, { x: 150, y: 0, z: feetZ }));
    expect(pawnOf(presenter, "remote").feetPosition.x).toBe(0);
    presenter.applyEvent(moveEvent("remote", { x: 500, y: 0, z: feetZ }, { x: 500, y: 0, z: feetZ }));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 500, y: 0, z: feetZ }, { x: 500, y: 0, z: feetZ }));
    expect(pawnOf(presenter, "remote").feetPosition.x).toBe(500);
    expect(pawnOf(presenter, localPlayerId).feetPosition.x).toBe(0);
  });

  it("applies stop, correct and teleport records by entity", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent("remote", { x: 0, y: 0, z: feetZ }, { x: 400, y: 0, z: feetZ }));
    advanceFrames(30);
    presenter.applyEvent({ type: "stop", entityId: "remote", position: { x: 40, y: 0, z: feetZ }, heading: 8192 });
    expect(pawnOf(presenter, "remote")).toMatchObject({ hasMoveGoal: false, heading: 8192 });
    presenter.applyEvent({ type: "correct", entityId: "remote", position: { x: 64, y: 32, z: feetZ }, heading: 100 });
    expect(pawnOf(presenter, "remote")).toMatchObject({ feetPosition: { x: 64, y: 32, z: feetZ }, heading: 100 });
    presenter.applyEvent({ type: "teleport", entityId: "remote", position: { x: -300, y: 50, z: 0 } });
    expect(pawnOf(presenter, "remote").mode).toBe("falling");
    advanceFrames(60);
    expect(pawnOf(presenter, "remote")).toMatchObject({ mode: "walking", hasMoveGoal: false });
    expect(pawnOf(presenter, "remote").feetPosition.z).toBeLessThan(5);
  });

  it("RW13-8 OnTeleportToLocation 0x1049b7f0 places the centre at f32((H + 10) + z), with H added once (rw13 q8.json b4864ea8)", () => {
    const { presenter } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(spawnEvent("npc-1", { x: 0, y: 0, z: 0 }, { radius: 9, height: syntheticPawnHalfHeight }));
    presenter.applyEvent({ type: "teleport", entityId: "npc-1", position: { x: -300, y: 50, z: -40 } });
    const teleported = pawnOf(presenter, "npc-1");
    expect(teleported.location).toEqual({ x: -300, y: 50, z: syntheticPawnHalfHeight + pawnRules.pawn.teleportRaise - 40 });
    expect(teleported.feetPosition.z).toBe(pawnRules.pawn.teleportRaise - 40);
    expect(pawnRules.rows.find(row => row.id === "movement.teleportRaise")).toMatchObject({ status: "corrected-interlude",
      interludeEvidence: "Engine.dll 4dd2f63c L2NetNotify::OnTeleportToLocation 0x1049B7F0, double 10.0 at 0x1089DE78",
      provenance: expect.stringContaining("the pawn centre is f32((H + this) + z) with H added once") });
  });

  it("RW13-8 movementAnimationBranch follows the whole velocity (0x10624d46) and hasMoveGoal follows the goal: teleport standing, fall, land standing", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(spawnEvent("npc-1", { x: 0, y: 0, z: 0 }, { radius: 9, height: syntheticPawnHalfHeight }));
    presenter.applyEvent({ type: "teleport", entityId: "npc-1", position: { x: -300, y: 50, z: 0 } });
    expect(pawnOf(presenter, "npc-1")).toMatchObject({ mode: "falling", movementAnimationBranch: "standing", hasMoveGoal: false });
    advanceFrames(1);
    expect(pawnOf(presenter, "npc-1")).toMatchObject({ mode: "falling", movementAnimationBranch: "falling", hasMoveGoal: false });
    advanceFrames(60);
    expect(pawnOf(presenter, "npc-1")).toMatchObject({ mode: "walking", movementAnimationBranch: "standing", hasMoveGoal: false });
  });

  it("RW13-8 a pawn with a move goal and zero velocity reads standing, and moving once the walk gives it a velocity", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent("remote", { x: 0, y: 0, z: feetZ }, { x: 400, y: 0, z: feetZ }));
    expect(pawnOf(presenter, "remote")).toMatchObject({ hasMoveGoal: true, movementAnimationBranch: "standing" });
    advanceFrames(2);
    expect(pawnOf(presenter, "remote")).toMatchObject({ hasMoveGoal: true, movementAnimationBranch: "moving", mode: "walking" });
  });

  it("gives a spawned pawn with no move event its simulated location: the spawn trace, then the walking settle", () => {
    const { presenter, advanceFrames } = presenterOn(bspFloorWorld(0));
    presenter.applyEvent(spawnEvent("npc-1", { x: 0, y: 0, z: 0 }, { radius: 9, height: syntheticPawnHalfHeight }));
    expect(pawnOf(presenter, "npc-1")).toMatchObject({ location: { x: 0, y: 0, z: syntheticPawnHalfHeight }, feetPosition: { x: 0, y: 0, z: 0 }, hasMoveGoal: false, heading: 16384 });
    advanceFrames(2);
    const settled = pawnOf(presenter, "npc-1");
    expect(settled).toMatchObject({ mode: "walking", heldReason: null, hasMoveGoal: false, floor: { kind: "bsp-tree" } });
    expect(settled.location.z).toBeCloseTo(rm12FloorFixture("BSP", "downward-settle").locationZNominal, 4);
    expect(settled.feetPosition.z).toBeCloseTo(settled.location.z - syntheticPawnHalfHeight, 4);
  });

  it("keeps a spawn at its incoming position until its collision cell is resident and simulates no pawn without a cylinder", () => {
    const world = createCollisionWorld();
    world.requireCell("90_90/unloaded", { minimumX: -512, minimumY: -512, maximumX: 512, maximumY: 512 });
    const { presenter, advanceFrames } = presenterOn(world);
    presenter.applyEvent(spawnEvent("npc-1", { x: 0, y: 0.5, z: 0 }, { radius: 9, height: syntheticPawnHalfHeight }));
    presenter.applyEvent(spawnEvent("npc-2", { x: 0, y: 0, z: 0 }, null));
    advanceFrames(30);
    expect(presenter.inspection().pawns.map(pawn => pawn.entityId)).toEqual(["npc-1"]);
    expect(pawnOf(presenter, "npc-1")).toMatchObject({
      heldReason: "collision-not-ready", feetPosition: { x: 0, y: 0, z: 50 }, location: { x: 0, y: 0, z: 50 + syntheticPawnHalfHeight },
    });
  });

  it("refuses an unknown entity and malformed movement records with named errors", () => {
    const { presenter } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    expect(() => presenter.applyEvent({ type: "stop", entityId: "ghost", position: { x: 0, y: 0, z: 0 }, heading: 0 })).toThrow(MovementPresenterError);
    expect(() => presenter.applyEvent({ type: "stop", entityId: "ghost", position: { x: 0, y: 0, z: 0 }, heading: 0 })).toThrow(/unknown entity ghost/);
    expect(() => presenter.applyEvent(moveEvent("a", { x: 0, y: 0, z: 0 }, { x: Number.NaN, y: 0, z: 0 }))).toThrow(/destination/);
    expect(() => presenter.applyEvent({ ...moveEvent("a", { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }), speeds: { walk: -1, run: 115 } } as WorldEvent)).toThrow(/speed walk/);
    expect(() => presenter.applyEvent({ ...moveEvent("a", { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }), speeds: { walk: 80 } } as WorldEvent)).toThrow(/speed run/);
    expect(() => presenter.applyEvent(moveEvent("a", { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 0.5))).toThrow(/moveType/);
    presenter.applyEvent(moveEvent("a", { x: 0, y: 0, z: feetZ }, { x: 1, y: 0, z: feetZ }));
    expect(() => presenter.applyEvent({ type: "correct", entityId: "a", position: { x: 0, y: 0, z: 0 }, heading: 1.5 })).toThrow(/heading/);
    expect(() => presenter.applyEvent({ type: "despawn", entityId: "a" })).not.toThrow();
  });

  it("ends a running move where the pawn stands, keeping its heading, as StopMove 0x1056cdd0 does in OnDie and OnChangeWaitType", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 400, y: 0, z: feetZ }, pawnRules.pawn.runMoveType));
    advanceFrames(30);
    const running = pawnOf(presenter, localPlayerId);
    expect(running.hasMoveGoal).toBe(true);
    presenter.stopMove(localPlayerId);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ hasMoveGoal: false, feetPosition: running.feetPosition, heading: running.heading });
    advanceFrames(60);
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ hasMoveGoal: false, feetPosition: running.feetPosition, heading: running.heading });
    expect(() => presenter.stopMove("no-such-pawn")).not.toThrow();
  });

  it("RW13-9 case a: a local StopMove during a run reports the stop feet and heading at once and the cadence adds no after-stop report (q9.json cb42b4bc, events.json 399213bf ms 807 sends 0x48 before PlayAnim Sit_MFighter)", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 400, y: 0, z: feetZ }, pawnRules.pawn.runMoveType));
    advanceFrames(90);
    const reportsBeforeStop = intents.length;
    presenter.stopMove(localPlayerId);
    const stopped = pawnOf(presenter, localPlayerId);
    advanceFrames(180);
    expect(intents.slice(reportsBeforeStop)).toEqual([{ frame: 90, intent: { type: "report-position", position: stopped.feetPosition, heading: stopped.heading } }]);
  });

  it("RW13-9 case d: a local StopMove while standing reports once with the current heading (events.json 399213bf ms 5718 caller 0x10490be3)", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent(localPlayerId, { x: 0, y: 0, z: feetZ }, { x: 0, y: 40, z: feetZ }));
    advanceFrames(240);
    const standing = pawnOf(presenter, localPlayerId);
    expect(standing.hasMoveGoal).toBe(false);
    const reportsBeforeStop = intents.length;
    presenter.stopMove(localPlayerId);
    advanceFrames(120);
    expect(intents.slice(reportsBeforeStop)).toEqual([{ frame: 240, intent: { type: "report-position", position: standing.feetPosition, heading: standing.heading } }]);
    expect(standing.heading).toBe(16384);
  });

  it("RW13-9: StopMove on a remote pawn ends its goal and sends no report, as the 0x48 branch is LineagePlayerController only (IsA at 0x1056cfd5)", () => {
    const { presenter, intents, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(moveEvent("remote", { x: 0, y: 0, z: feetZ }, { x: 400, y: 0, z: feetZ }));
    advanceFrames(30);
    presenter.stopMove("remote");
    advanceFrames(120);
    expect(pawnOf(presenter, "remote").hasMoveGoal).toBe(false);
    expect(intents).toEqual([]);
  });
});
