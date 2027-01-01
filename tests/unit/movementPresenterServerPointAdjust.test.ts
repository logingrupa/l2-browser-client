import { describe, expect, it } from "vitest";
import type { SourcePosition } from "../../src/world/sourceFrame";
import type { WorldEvent } from "../../src/world/worldTypes";
import { decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { boxVolumeWorld, floorSlab, pawnRules, syntheticPawnHalfHeight, waterBox } from "../fixtures/movement/pawnWorldFixtures";
import { emptyChunkArrays, fixtureTileId } from "../fixtures/movement/movementCollisionFixtures";
import { readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";
import { feetZ, localPlayerId, moveEvent, pawnOf, presenterOn } from "./support/movementPresenterFixture";

const waitTypeChange = (entityId: string, position: SourcePosition): WorldEvent => ({ type: "change-wait-type", entityId, waitType: "sit", position });
const swimmingMoveEvent = (entityId: string, point: SourcePosition): WorldEvent => ({
  type: "move", entityId, origin: point, destination: point, moveType: 0, speeds: { walk: 80, run: 115, swimWalk: 50, swimRun: 70, nonAttackSpeedRate: 1 },
  collision: { radius: 9, height: syntheticPawnHalfHeight },
});
const expectFeetOnFloorTop = (feetHeight: number) => {
  expect(feetHeight).toBeGreaterThanOrEqual(0);
  expect(feetHeight).toBeLessThan(pawnRules.pawn.floorProbe);
};

function settledOnFloor(entityIds: readonly string[]) {
  const level = presenterOn(boxVolumeWorld([floorSlab(0, -2048, 6144)]));
  for (const entityId of entityIds) level.presenter.applyEvent(moveEvent(entityId, { x: 0, y: 0, z: feetZ }, { x: 0, y: 0, z: feetZ }));
  level.advanceFrames(30);
  return level;
}

describe("movementPresenter runs AdjustPawnLocation 0x1048e300 on change-wait-type and move origins (RW13-6 q6.json f3608ac2)", () => {
  it("RW13-6 / RW3-6 change-wait-type snaps a living remote pawn beyond 200 units of its feet onto the floor, and never the local player or a dead pawn (rw3 q6.json 6aaac43b)", () => {
    const { presenter } = settledOnFloor(["remote", localPlayerId]);
    const remoteFeet = pawnOf(presenter, "remote").feetPosition;
    presenter.applyEvent(waitTypeChange("remote", { x: 150, y: 0, z: 0 }));
    expect(pawnOf(presenter, "remote").feetPosition).toEqual(remoteFeet);
    presenter.applyEvent(waitTypeChange("remote", { x: 250, y: 0, z: 0 }));
    const snapped = pawnOf(presenter, "remote");
    expect(snapped.feetPosition.x).toBe(250);
    expectFeetOnFloorTop(snapped.feetPosition.z);
    const localFeet = pawnOf(presenter, localPlayerId).feetPosition;
    presenter.applyEvent(waitTypeChange(localPlayerId, { x: 250, y: 0, z: 0 }));
    expect(pawnOf(presenter, localPlayerId).feetPosition).toEqual(localFeet);
    presenter.applyEvent({ type: "die", entityId: "remote" });
    presenter.applyEvent(waitTypeChange("remote", { x: 600, y: 0, z: 0 }));
    expect(pawnOf(presenter, "remote").feetPosition).toEqual(snapped.feetPosition);
    presenter.applyEvent({ type: "revive", entityId: "remote" });
    presenter.applyEvent(waitTypeChange("remote", { x: 600, y: 0, z: 0 }));
    expect(pawnOf(presenter, "remote").feetPosition.x).toBe(600);
  });

  it("RW4 OnMoveToLocation 0x104941f6 drops a dead pawn's move record: no snap and no goal, until a revive (npc-locomotion-rw4 q2.json b33b6a21)", () => {
    const { presenter } = settledOnFloor(["remote"]);
    const standing = pawnOf(presenter, "remote");
    presenter.applyEvent({ type: "die", entityId: "remote" });
    presenter.applyEvent(moveEvent("remote", { x: 250, y: 0, z: feetZ }, { x: 400, y: 0, z: feetZ }));
    expect(pawnOf(presenter, "remote")).toMatchObject({ feetPosition: standing.feetPosition, hasMoveGoal: false });
    presenter.applyEvent({ type: "revive", entityId: "remote" });
    presenter.applyEvent(moveEvent("remote", { x: 250, y: 0, z: feetZ }, { x: 400, y: 0, z: feetZ }));
    expect(pawnOf(presenter, "remote")).toMatchObject({ feetPosition: { x: 250 }, hasMoveGoal: true });
  });

  it("RW13-6 a running snap keeps the velocity and goal, and the next advance re-aims from the new spot (ticks.jsonl 'snap of a running pawn' tick 160)", () => {
    const { presenter, advanceFrames } = settledOnFloor(["remote"]);
    const destination = { x: 0, y: 1000, z: feetZ };
    presenter.applyEvent(moveEvent("remote", { x: 0, y: 0, z: feetZ }, destination, pawnRules.pawn.runMoveType));
    advanceFrames(20);
    const running = pawnOf(presenter, "remote");
    expect(running).toMatchObject({ hasMoveGoal: true, movementAnimationBranch: "moving" });
    presenter.applyEvent(moveEvent("remote", { x: 250, y: running.feetPosition.y, z: 0 }, destination, pawnRules.pawn.runMoveType));
    expect(pawnOf(presenter, "remote")).toMatchObject({ hasMoveGoal: true, movementAnimationBranch: "moving", floor: null, feetPosition: { x: 250 } });
    advanceFrames(1);
    const reAimed = pawnOf(presenter, "remote");
    expect(reAimed.feetPosition.x).toBeLessThan(250);
    expect(reAimed.feetPosition.y).toBeGreaterThan(running.feetPosition.y);
  });

  it("RW13-6 snap onto water keeps a falling pawn falling with its velocity, then the water volume turns it to swimming (events.json 'snap onto water')", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(-2000, -2048, 6144), waterBox([1000, 0, -1000], [400, 400, 500])]));
    presenter.applyEvent(swimmingMoveEvent("remote", { x: -1000, y: 0, z: 400 }));
    advanceFrames(2);
    expect(pawnOf(presenter, "remote")).toMatchObject({ mode: "falling", movementAnimationBranch: "falling" });
    presenter.applyEvent(swimmingMoveEvent("remote", { x: 1000, y: 0, z: -900 }));
    expect(pawnOf(presenter, "remote")).toMatchObject({ mode: "falling", movementAnimationBranch: "falling", location: { x: 1000, y: 0, z: -900 } });
    advanceFrames(1);
    expect(pawnOf(presenter, "remote").mode).toBe("swimming");
  });

  it("RW13-6 a snap whose ground cell is not resident holds the pawn, then traces the floor once the cell is resident, not the raw point", () => {
    const world = boxVolumeWorld([floorSlab(0, -2048, 6144)]);
    const level = presenterOn(world);
    const eastCellId = "90_90/east";
    world.requireCell(eastCellId, { minimumX: 4096, minimumY: -4096, maximumX: 8192, maximumY: 4096 });
    level.presenter.applyEvent(moveEvent("remote", { x: 3900, y: 0, z: feetZ }, { x: 3900, y: 0, z: feetZ }));
    level.advanceFrames(30);
    const standing = pawnOf(level.presenter, "remote");
    level.presenter.applyEvent(moveEvent("remote", { x: 4300, y: 0, z: feetZ }, { x: 4300, y: 0, z: feetZ }));
    level.advanceFrames(5);
    expect(pawnOf(level.presenter, "remote")).toMatchObject({ heldReason: "collision-not-ready", feetPosition: standing.feetPosition });
    world.addCell(eastCellId, decodeNativeTileCollisionCell(readCollisionFixturePayload(emptyChunkArrays()), { cellId: eastCellId, tileId: fixtureTileId }));
    level.advanceFrames(1);
    const placed = pawnOf(level.presenter, "remote");
    expect(placed).toMatchObject({ heldReason: null, feetPosition: { x: 4300, y: 0 } });
    expectFeetOnFloorTop(placed.feetPosition.z);
    expect(placed.location.z).toBeGreaterThan(feetZ + syntheticPawnHalfHeight / 2);
  });
});
