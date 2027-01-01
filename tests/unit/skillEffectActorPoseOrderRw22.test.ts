import { afterEach, describe, expect, it } from "vitest";
import { skillEffectAttachPlacementPreviousFrameDrawGap } from "../../src/effects/locateEffectGapNames";
import { readEmitterCoordsRw22Checks, readEmitterCoordsRw22LiveRows, readEmitterCoordsRw22Replay, type Rw22Replay, type Rw22SetupRow } from "./support/emitterCoordsRw22Fixture";
import { runAttachedActorAlongCapturedTicks, type AttachedActorRun } from "./support/attachedEffectActorRun";
import { boneNodeFloat32GapUnits, largestLocationGap, posesAtUpdateStepThenPlace, rotationOfSetup, syntheticSpriteActorWithCapturedRotation } from "./support/capturedActorPoseReplay";
import type { CapturedTriple } from "./support/reaDeliveryFixture";

const attachedReplays = ["replay-empower-on-pet-moves.json", "replay-empower-on-pet-runs.json", "replay-empower-on-pet-leaves-view.json",
  "replay-stun-attack-on-hand-caster-moves.json"] as const;
const liveRows = readEmitterCoordsRw22LiveRows();
const timingChecks = readEmitterCoordsRw22Checks().timing;
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

function runAttachedActorAlongReplay(replay: Rw22Replay, undrawnBoneLocation: (lastDrawn: CapturedTriple) => CapturedTriple): AttachedActorRun {
  const run = runAttachedActorAlongCapturedTicks(replay.effect, replay.rows, undrawnBoneLocation);
  releases.push(run.release);
  return run;
}

function setupOf(replay: Rw22Replay): Rw22SetupRow {
  const setup = liveRows.setups.find(row => row.emitters.some(emitter => emitter.emitter === replay.emitters[0]!.emitter));
  if (setup === undefined) throw new Error(`${replay.effect} has no live-rows setup row.`);
  return setup;
}

function timingTicks(rule: string, scene: string): number {
  const check = timingChecks.find(row => row.rule === rule && row.scene === scene);
  if (check === undefined || check.largestGap !== 0) throw new Error(`checks.json has no gap-free timing row '${rule}' for ${scene}.`);
  return check.ticks;
}

describe("A.Location and A.Rotation of a bone-attached effect at each update against the RW-22 replays (q1 3c1a05e3 'Actor on a bone', AEmitter::Tick 0x1060bd00, EmitterRotation 0x106096f0)", () => {
  it.each(attachedReplays)("%s: from the capture's spawn at (0, 0, 0) every update births from the last placement plus its own bRotEmitter turn, and every placement rewrites location and rotation", fileName => {
    const replay = readEmitterCoordsRw22Replay(fileName), setup = setupOf(replay);
    expect(setup.relativeLocation1fc).toEqual([0, 0, 0]);
    const posesAtUpdate = posesAtUpdateStepThenPlace(syntheticSpriteActorWithCapturedRotation(rotationOfSetup(setup)), replay.rows);
    expect(posesAtUpdate).toEqual(replay.rows.map(row => ({ location: row.actorAtUpdate.location, rotation: row.actorAtUpdate.rotation })));
    expect(replay.rows.length - 1).toBe(timingTicks("attached: location at the update = location at the end of the frame before", setup.label));
    expect(replay.rows.filter(row => row.actorAtDraw === null).length).toBe(fileName === "replay-empower-on-pet-leaves-view.json"
      ? timingTicks("attached: ticks without a placement", setup.label) : 0);
  });
});

describe("bone-attached dispatch effect actor order against the RW-22 replays (FDynamicActor::Render 0x1065aaa0 of the pawn places a bone-attached actor through "
  + "USkeletalMesh::SetAttachmentLocation 0x106bc1e0 just before the actor draws, so the emitter update of a tick births from the pose placed in the frame before "
  + "and a Relative draw uses the new one; an undrawn pawn places nothing and the effect keeps its last pose; rea-deliveries/20270101-emitter-coords-rw22, "
  + "manifest b9e081ae, q1.json 3c1a05e3 pseudocode 'Actor on a bone' and claim RW22-1 answer (c); checks.json 4d24d6fc timing)", () => {
  it.each(["replay-empower-on-pet-moves.json", "replay-empower-on-pet-runs.json", "replay-stun-attack-on-hand-caster-moves.json"] as const)(
    "%s: updates the emitters at the placement of the frame before, then places the drawn bone, then draws, every tick", fileName => {
      const replay = readEmitterCoordsRw22Replay(fileName);
      const run = runAttachedActorAlongReplay(replay, () => { throw new Error("the pawn of this capture is drawn every tick"); });
      const updatedRows = replay.rows.slice(1);
      expect(run.locationsAtAdvance).toHaveLength(updatedRows.length);
      expect(Math.max(...updatedRows.map((row, index) => largestLocationGap(run.locationsAtAdvance[index]!, row.actorAtUpdate.location)))).toBeLessThan(boneNodeFloat32GapUnits);
      expect(Math.max(...updatedRows.map((row, index) => largestLocationGap(run.placedLocations[index + 1]!, row.actorAtDraw!.location)))).toBeLessThan(boneNodeFloat32GapUnits);
      expect(run.playbackCalls).toEqual(updatedRows.flatMap(() => ["advance", "place", "draw"]));
      expect(run.inspection.attachBone).toMatchObject({ lost: false, ownerUndrawnUpdates: 0 });
      expect(run.inspection.gaps).toContain(skillEffectAttachPlacementPreviousFrameDrawGap);
    });

  it("keeps updating the emitters at the last placement once the pet is no longer drawn, after one placement late by a frame (named gap), and never resumes in this capture", () => {
    const replay = readEmitterCoordsRw22Replay("replay-empower-on-pet-leaves-view.json");
    const arbitraryUnseenBoneOffsetUnits = 50;
    const run = runAttachedActorAlongReplay(replay, ([x, y, z]) => [x, y + arbitraryUnseenBoneOffsetUnits, z]);
    const lastDrawnTick = replay.rows.filter(row => row.actorAtDraw !== null).at(-1)!.tick;
    expect(lastDrawnTick).toBe(94);
    expect(replay.rows.slice(lastDrawnTick).every(row => row.actorAtDraw === null)).toBe(true);
    expect(run.placedLocations).toHaveLength(lastDrawnTick + 1);
    const unseenBone = run.placedLocations.at(-1)!, lastDrawnBone = replay.rows[lastDrawnTick - 1]!.actorAtDraw!.location;
    expect(unseenBone.y - lastDrawnBone[1]).toBeCloseTo(arbitraryUnseenBoneOffsetUnits, 1);
    const updatedRows = replay.rows.slice(1);
    const lagged = updatedRows.map((row, index) => row.tick <= lastDrawnTick + 1 ? largestLocationGap(run.locationsAtAdvance[index]!, row.actorAtUpdate.location) : 0);
    expect(Math.max(...lagged)).toBeLessThan(boneNodeFloat32GapUnits);
    expect(run.locationsAtAdvance.slice(lastDrawnTick).every(location => location === unseenBone)).toBe(true);
    expect(run.locationsAtAdvance).toHaveLength(updatedRows.length);
    expect(run.inspection.attachBone!.ownerUndrawnUpdates).toBe(timingTicks("attached: ticks without a placement", setupOf(replay).label) - 1);
  });
});
