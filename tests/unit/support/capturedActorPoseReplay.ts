import { createEmitterActorSimulation, type EmitterActorSimulation } from "../../../src/effects/particles/sim/emitterActor";
import { createEmitterActorLivePose } from "../../../src/effects/particles/sim/emitterActorLivePose";
import { parseEmitterActorRecord, parseEmitterRecord } from "../../../src/effects/particles/sim/emitterRecords";
import type { SourcePosition } from "../../../src/world/sourceFrame";
import type { Rw22SetupRow } from "./emitterCoordsRw22Fixture";
import { readSyntheticParticleFixture } from "./particleFixtures";

type SourceTriple = readonly [number, number, number];

export interface CapturedActorPoseTriples {
  readonly location: SourceTriple;
  readonly rotation: SourceTriple;
}

export interface CapturedActorTick {
  readonly dt: number;
  readonly actorAtDraw: CapturedActorPoseTriples | null;
}

export interface CapturedActorRotation {
  readonly rotEmitter: boolean;
  readonly rotPerSecond: SourceTriple;
  readonly speedRate: number;
}

export const boneNodeFloat32GapUnits = 0.02;

const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");

export function rotationOfSetup(setup: Rw22SetupRow): CapturedActorRotation {
  return { rotEmitter: setup.rotEmitter3f4 === 1, rotPerSecond: setup.rotPerSecond3f8, speedRate: setup.speedRate3f0 };
}

export function syntheticSpriteActorWithCapturedRotation({ rotEmitter, rotPerSecond: [pitch, yaw, roll], speedRate }: CapturedActorRotation): EmitterActorSimulation {
  return createEmitterActorSimulation({
    actor: parseEmitterActorRecord({ ...spriteFixture.actor, effectiveProperties: { ...spriteFixture.actor.effectiveProperties, AutoDestroy: false, LifeSpan: 0,
      bRotEmitter: rotEmitter, RotPerSecond: { Pitch: pitch, Yaw: yaw, Roll: roll }, SpeedRate: speedRate } }),
    emitters: [parseEmitterRecord(spriteFixture.components[0]!)], sessionSeed: 1, effectSerial: 0,
  });
}

export function posesAtUpdateStepThenPlace(actor: EmitterActorSimulation, ticks: readonly CapturedActorTick[]): CapturedActorPoseTriples[] {
  const livePose = createEmitterActorLivePose();
  return ticks.map(tick => {
    actor.step(tick.dt, livePose);
    const { location, rotation } = livePose;
    const poseAtUpdate: CapturedActorPoseTriples = { location: [location.x, location.y, location.z], rotation: [rotation.pitch, rotation.yaw, rotation.roll] };
    if (tick.actorAtDraw !== null) {
      const [x, y, z] = tick.actorAtDraw.location, [pitch, yaw, roll] = tick.actorAtDraw.rotation;
      livePose.place({ location: { x, y, z }, rotation: { pitch, yaw, roll } });
    }
    return poseAtUpdate;
  });
}

export function largestLocationGap(ours: SourcePosition, native: SourceTriple): number {
  return Math.max(Math.abs(ours.x - native[0]), Math.abs(ours.y - native[1]), Math.abs(ours.z - native[2]));
}
