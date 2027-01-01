import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createEmitterActorSimulation, type EmitterActorSimulation } from "../../src/effects/particles/sim/emitterActor";
import { createEmitterActorLivePose } from "../../src/effects/particles/sim/emitterActorLivePose";
import { parseEmitterActorRecord, parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { skillEffectAttachPlacementPreviousFrameDrawGap, skillEffectAttachPlacementResumptionUntestedGap } from "../../src/effects/locateEffectGapNames";
import { spawnSkillDispatchEffectActor } from "../../src/effects/skillDispatchEffectActor";
import type { SkillDispatchAttachFixture } from "../../src/effects/skillDispatchPlacements";
import { sourcePlacementPose } from "../../src/effects/skillEffectActorPoses";
import { sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import { readEmitterCoordsRw22Checks, readEmitterCoordsRw22LiveRows, readEmitterCoordsRw22Replay, rw22Rotator, rw22Vector, type Rw22Replay, type Rw22SetupRow,
  type Rw22Triple } from "./support/emitterCoordsRw22Fixture";
import { readSyntheticParticleFixture } from "./support/particleFixtures";
import { recordingEmitterActorPlayback } from "./support/recordingEmitterActorPlayback";

const attachedReplays = ["replay-empower-on-pet-moves.json", "replay-empower-on-pet-runs.json", "replay-empower-on-pet-leaves-view.json",
  "replay-stun-attack-on-hand-caster-moves.json"] as const;
const liveRows = readEmitterCoordsRw22LiveRows();
const timingChecks = readEmitterCoordsRw22Checks().timing;
const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const boneNodeFloat32GapUnits = 0.02;
const attachFixture: SkillDispatchAttachFixture = { mesh: "unread-by-the-order-test", boneName: "Bip01 Ponytail1Nub", boneIndex: 0, noneFallbackBoneName: "unread-by-the-order-test" };
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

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

function actorOfSetup(setup: Rw22SetupRow): EmitterActorSimulation {
  const [pitch, yaw, roll] = setup.rotPerSecond3f8;
  return createEmitterActorSimulation({
    actor: parseEmitterActorRecord({ ...spriteFixture.actor, effectiveProperties: { ...spriteFixture.actor.effectiveProperties, AutoDestroy: false, LifeSpan: 0,
      bRotEmitter: setup.rotEmitter3f4 === 1, RotPerSecond: { Pitch: pitch, Yaw: yaw, Roll: roll }, SpeedRate: setup.speedRate3f0 } }),
    emitters: [parseEmitterRecord(spriteFixture.components[0]!)], sessionSeed: 1, effectSerial: 0,
  });
}

function poseTriples(location: SourcePosition, rotation: { readonly pitch: number; readonly yaw: number; readonly roll: number }) {
  return { location: [location.x, location.y, location.z], rotation: [rotation.pitch, rotation.yaw, rotation.roll] };
}

function largestLocationGap(ours: SourcePosition, native: Rw22Triple): number {
  return Math.max(Math.abs(ours.x - native[0]), Math.abs(ours.y - native[1]), Math.abs(ours.z - native[2]));
}

describe("A.Location and A.Rotation of a bone-attached effect at each update against the RW-22 replays (q1 3c1a05e3 'Actor on a bone', AEmitter::Tick 0x1060bd00, EmitterRotation 0x106096f0)", () => {
  it.each(attachedReplays)("%s: from the capture's spawn at (0, 0, 0) every update births from the last placement plus its own bRotEmitter turn, and every placement rewrites location and rotation", fileName => {
    const replay = readEmitterCoordsRw22Replay(fileName), setup = setupOf(replay);
    expect(setup.relativeLocation1fc).toEqual([0, 0, 0]);
    const actor = actorOfSetup(setup), livePose = createEmitterActorLivePose();
    const posesAtUpdate: ReturnType<typeof poseTriples>[] = [];
    let ticksWithoutPlacement = 0;
    for (const row of replay.rows) {
      actor.step(row.dt, livePose);
      posesAtUpdate.push(poseTriples(livePose.location, livePose.rotation));
      if (row.actorAtDraw === null) ticksWithoutPlacement += 1;
      else livePose.place({ location: rw22Vector(row.actorAtDraw.location), rotation: rw22Rotator(row.actorAtDraw.rotation) });
    }
    expect(posesAtUpdate).toEqual(replay.rows.map(row => ({ location: row.actorAtUpdate.location, rotation: row.actorAtUpdate.rotation })));
    expect(replay.rows.length - 1).toBe(timingTicks("attached: location at the update = location at the end of the frame before", setup.label));
    expect(ticksWithoutPlacement).toBe(fileName === "replay-empower-on-pet-leaves-view.json"
      ? timingTicks("attached: ticks without a placement", setup.label) : 0);
  });
});

interface AttachedActorRun {
  readonly locationsAtAdvance: readonly SourcePosition[];
  readonly placedLocations: readonly SourcePosition[];
  readonly playbackCalls: readonly string[];
  readonly inspection: ReturnType<ReturnType<typeof spawnSkillDispatchEffectActor>["inspection"]>;
}

function runAttachedActorAlongReplay(replay: Rw22Replay, undrawnBoneLocation: (lastDrawn: Rw22Triple) => Rw22Triple): AttachedActorRun {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const bone = new TransformNode("Bip01 Ponytail1Nub anchor", scene);
  let ownerLastDrawnFrameId: number | null = null, lastDrawnBone = replay.rows[0]!.actorAtDraw!.location;
  const putBoneAt = ([x, y, z]: Rw22Triple) => { const world = sourcePositionToWorld({ x, y, z }); bone.position.set(world.x, world.y, world.z); };
  putBoneAt(lastDrawnBone);
  const actor = spawnSkillDispatchEffectActor({ actorObject: replay.effect, stage: "init", spawnLocation: { x: 0, y: 0, z: 0 }, spawnRotation: null,
    attachment: { boneName: "Bip01 Ponytail1Nub", anchor: { root: bone, isValid: () => true, ownerLastDrawnFrameId: () => ownerLastDrawnFrameId }, fixture: attachFixture },
    placedPose: sourcePlacementPose({ x: 0, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }), trail: null, lifeSpan: null, adjustLife: null, elapsedSeconds: 0, gaps: [] });
  const recording = recordingEmitterActorPlayback(scene, []);
  actor.attachPlayback(recording.playback);
  recording.playbackCalls.splice(0);
  for (const [index, row] of replay.rows.entries()) {
    if (index === 0) continue;
    if (replay.rows[index - 1]!.actorAtDraw !== null) ownerLastDrawnFrameId = index - 1;
    if (row.actorAtDraw !== null) lastDrawnBone = row.actorAtDraw.location;
    putBoneAt(row.actorAtDraw === null ? undrawnBoneLocation(lastDrawnBone) : lastDrawnBone);
    actor.update(row.dt);
  }
  return { locationsAtAdvance: recording.locationsAtAdvance, placedLocations: recording.placedPoses.map(pose => pose.location), playbackCalls: recording.playbackCalls,
    inspection: actor.inspection() };
}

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
      expect(run.inspection.gaps).toEqual(expect.arrayContaining([skillEffectAttachPlacementPreviousFrameDrawGap, skillEffectAttachPlacementResumptionUntestedGap]));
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
