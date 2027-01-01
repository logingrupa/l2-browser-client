import { describe, expect, it } from "vitest";
import type { EmitterActorSimulation } from "../../src/effects/particles/sim/emitterActor";
import { createEmitterActorLivePose, type EmitterActorLivePose } from "../../src/effects/particles/sim/emitterActorLivePose";
import { PARTICLE_CONSTANTS } from "../../src/effects/particles/sim/emitterConstants";
import type { EmitterActorPlayback } from "../../src/effects/particles/render/emitterActorPlayback";
import { locateEffectCastingEffectScaleUnresolvedGap, locateEffectPawnPitchRollUnheldGap, locateEffectTrailSelfRotationUnreadGap } from "../../src/effects/locateEffectGapNames";
import { locateEffectActorSpawn, type LocateEffectPawn } from "../../src/effects/locateEffectSpawns";
import { spawnSkillDispatchEffectActor } from "../../src/effects/skillDispatchEffectActor";
import type { LocateEffectPlacement } from "../../src/effects/skillEffectPlacements";
import { createFixedStepAccumulator } from "../../src/shared/fixedStep";
import { syntheticSpriteActorWithCapturedRotation } from "./support/capturedActorPoseReplay";
import { readEmitterFollowupsRw25Answer, readEmitterFollowupsRw25RotatingTrailers, type Rw25RotatingTrailer } from "./support/emitterFollowupsRw25Fixture";
import { capturedRotator, type CapturedTriple } from "./support/reaDeliveryFixture";

const answer = readEmitterFollowupsRw25Answer("q4.json");
const { el_ice_dagger_pr: relativeTrailer, el_ice_dagger_ca: prePivotTrailer } = readEmitterFollowupsRw25RotatingTrailers().effects;
const trailerSameRotationFlag = 0x20000n;
const unboundOwner = { meshIdentity: null, drawScale: null, originZ: null };

function trailerActor(trailer: Rw25RotatingTrailer): EmitterActorSimulation {
  return syntheticSpriteActorWithCapturedRotation({ rotEmitter: true, rotPerSecond: trailer.rotPerSecond, speedRate: 1 });
}

function rotationTriple(pose: EmitterActorLivePose): CapturedTriple {
  return [pose.rotation.pitch, pose.rotation.yaw, pose.rotation.roll];
}

function trailerPlacement(useCharacterRotation: boolean): LocateEffectPlacement {
  return { actorObject: "lineageeffect.rw25_rotating_trailer", stage: "init", sourceStage: "CastingActions", side: "caster", attachMethod: "trail",
    offset: { x: 0, y: 0, z: 0 }, relativeToCylinder: true, useCharacterRotation, sizeScale: false, onMultiTarget: false, unappliedFields: [] };
}

function drawnRotationsThroughTheDispatchActor(trailer: Rw25RotatingTrailer, useCharacterRotation: boolean, spawnYawUnits: number): CapturedTriple[] {
  let caster: LocateEffectPawn = { entityId: "caster", location: { x: 0, y: 0, z: 0 }, collisionRadiusUnits: 0, yawUnits: spawnYawUnits, skeletalOwner: unboundOwner };
  const read = locateEffectActorSpawn(trailerPlacement(useCharacterRotation), { caster, targetId: null, target: null, castingLifeSeconds: null, elapsedSeconds: 0,
    pawnNow: () => caster });
  if (read.status !== "spawn") throw new Error(`expected a spawn, got ${read.reason}`);
  expect([...read.spawn.gaps].sort()).toEqual([...useCharacterRotation ? [locateEffectTrailSelfRotationUnreadGap] : [], locateEffectCastingEffectScaleUnresolvedGap,
    locateEffectPawnPitchRollUnheldGap].sort());
  const simulation = trailerActor(trailer), livePose = createEmitterActorLivePose(), drawnRotations: CapturedTriple[] = [];
  const playback = { root: { metadata: null }, components: [], playing: true, start: () => undefined, liveParticles: () => 0,
    place: livePose.place, moveTo: livePose.moveTo, advance: (seconds: number) => { simulation.step(seconds, livePose); },
    draw: () => { drawnRotations.push(rotationTriple(livePose)); } };
  const actor = spawnSkillDispatchEffectActor(read.spawn);
  actor.attachPlayback(playback as unknown as EmitterActorPlayback);
  for (const [, dt, ownerRotation] of trailer.ticks) {
    caster = { ...caster, yawUnits: ownerRotation[1] };
    actor.update(dt);
  }
  return drawnRotations;
}

describe("a bRotEmitter LocateEffect trailer against RW-25 rotating-trailers.json (q4.json 2095e55a claim RW25-4: AEmitter::Tick 0x1060bd00 runs the trailer "
  + "physics 0x10638c80, which with bTrailerSameRotation sets Rotation to the owner's, then EmitterRotation 0x106096f0 adds int(RotPerSecond * dt))", () => {
  it("reads skill 1237 el_ice_dagger_pr as the relative trailer with bTrailerSameRotation and el_ice_dagger_ca as the pre-pivot trailer without it", () => {
    expect(answer.claims.map(claim => claim.id)).toEqual(["RW25-4"]);
    expect(answer.claims[0]!.addresses).toEqual(expect.arrayContaining(["0x1060bd34", "0x106096f0", "0x10638c80"]));
    expect(relativeTrailer).toMatchObject({ trailer: "bRelativeTrail with bTrailerSameRotation", rotPerSecond: [0, 0, 30000] });
    expect(prePivotTrailer).toMatchObject({ trailer: "bTrailerPrePivot", rotPerSecond: [0, -30000, 0] });
    expect(BigInt(relativeTrailer.flags64) & trailerSameRotationFlag).toBe(trailerSameRotationFlag);
    expect(BigInt(prePivotTrailer.flags64) & trailerSameRotationFlag).toBe(0n);
    expect([relativeTrailer.ticks.length, prePivotTrailer.ticks.length]).toEqual([261, 235]);
  });

  it("resets the relative trailer to the owner rotation each tick before adding trunc(RotPerSecond * f32(dt)) of that tick, so its roll never adds up", () => {
    const actor = trailerActor(relativeTrailer), livePose = createEmitterActorLivePose();
    const rotationsAfterTheTick = relativeTrailer.ticks.map(([, dt, ownerRotation]) => {
      livePose.place({ location: { x: 0, y: 0, z: 0 }, rotation: capturedRotator(ownerRotation) });
      actor.step(dt, livePose);
      return rotationTriple(livePose);
    });
    expect(rotationsAfterTheTick).toEqual(relativeTrailer.ticks.map(tick => tick[4]));
    expect(relativeTrailer.ticks.map(tick => tick[5])).toEqual(relativeTrailer.ticks.map(tick => tick[4]));
    expect(relativeTrailer.ticks.slice(1).map(tick => tick[3])).toEqual(relativeTrailer.ticks.slice(0, -1).map(tick => tick[4]));
    const rolls = rotationsAfterTheTick.map(rotation => rotation[2]);
    expect([Math.min(...rolls), Math.max(...rolls)]).toEqual([125, 2507]);
  });

  it("keeps the pre-pivot trailer's yaw adding up from the captured start, because nothing resets it", () => {
    const actor = trailerActor(prePivotTrailer), livePose = createEmitterActorLivePose();
    livePose.place({ location: { x: 0, y: 0, z: 0 }, rotation: capturedRotator(prePivotTrailer.ticks[0]![3]) });
    const rotationsAfterTheTick = prePivotTrailer.ticks.map(([, dt]) => { actor.step(dt, livePose); return rotationTriple(livePose); });
    expect(rotationsAfterTheTick).toEqual(prePivotTrailer.ticks.map(tick => tick[4]));
    expect(prePivotTrailer.ticks.slice(1).map(tick => tick[3])).toEqual(prePivotTrailer.ticks.slice(0, -1).map(tick => tick[4]));
    expect(rotationsAfterTheTick.at(-1)).toEqual([0, -57280, 0]);
    expect(prePivotTrailer.ticks.flatMap(tick => tick[5] === null || tick[5][1] === tick[4][1] ? [] : [tick[0]])).toEqual([]);
  });

  it("draws both trailers with the captured rotation of every tick through the dispatch actor, which follows the owner before it advances the emitters; "
    + "the pre-pivot start is the captured one, as the capture holds no target to replay the spawn rotation from", () => {
    expect(relativeTrailer.ticks[0]![3]).toEqual(relativeTrailer.ticks[0]![2]);
    expect(drawnRotationsThroughTheDispatchActor(relativeTrailer, true, relativeTrailer.ticks[0]![2][1])).toEqual(relativeTrailer.ticks.map(tick => tick[4]));
    const capturedPrePivotStart = prePivotTrailer.ticks[0]![3];
    expect([prePivotTrailer.ticks[0]![2], capturedPrePivotStart]).toEqual([[0, 0, 0], [0, 14661, 0]]);
    expect(drawnRotationsThroughTheDispatchActor(prePivotTrailer, false, capturedPrePivotStart[1])).toEqual(prePivotTrailer.ticks.map(tick => tick[4]));
  });

  it("truncates the product, where round to nearest misses most ticks, and keeps bRotEmitter=per-fixed-step: our 1/60 s steps give the relative roll only in multiples of 500", () => {
    const allTicks = [relativeTrailer, prePivotTrailer].flatMap(trailer => trailer.ticks.map(([, dt]) => ({ dt, unitsPerSecond: trailer.rotPerSecond[1] + trailer.rotPerSecond[2] })));
    const nearestMisses = allTicks.filter(({ dt, unitsPerSecond }) => Math.round(unitsPerSecond * Math.fround(dt)) !== Math.trunc(unitsPerSecond * Math.fround(dt)));
    expect(nearestMisses.length).toBeGreaterThan(allTicks.length / 3);
    const stepSeconds = PARTICLE_CONSTANTS.simulationStepSeconds.runtimeDefault;
    const accumulator = createFixedStepAccumulator({ stepSeconds, maximumStepsPerFrame: PARTICLE_CONSTANTS.maximumStepsPerFrame.runtimeDefault });
    const actor = trailerActor(relativeTrailer), livePose = createEmitterActorLivePose();
    const fixedStepRolls = relativeTrailer.ticks.map(([, dt, ownerRotation]) => {
      livePose.place({ location: { x: 0, y: 0, z: 0 }, rotation: capturedRotator(ownerRotation) });
      for (let steps = accumulator.advance(dt); steps > 0; steps -= 1) actor.step(stepSeconds, livePose);
      return livePose.rotation.roll;
    });
    expect(Math.trunc(30000 * Math.fround(stepSeconds))).toBe(500);
    expect(new Set(fixedStepRolls.map(roll => roll % 500))).toEqual(new Set([0]));
    expect(fixedStepRolls.filter((roll, index) => roll !== relativeTrailer.ticks[index]![4][2]).length).toBe(relativeTrailer.ticks.length);
    expect(actor.unresolvedFields).toContain("bRotEmitter=per-fixed-step");
  });
});
