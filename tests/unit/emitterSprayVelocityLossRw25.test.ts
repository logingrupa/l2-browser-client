import { describe, expect, it } from "vitest";
import { createEmitterActorSimulation } from "../../src/effects/particles/sim/emitterActor";
import { COORDINATE_SYSTEM, PARTICLE_CONSTANTS } from "../../src/effects/particles/sim/emitterConstants";
import { parseEmitterActorRecord, parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { readSlotVector, type OwnerPose } from "../../src/effects/particles/sim/particleState";
import type { Vector3 } from "../../src/shared/math/vector3";
import { readEmitterFollowupsRw25Answer } from "./support/emitterFollowupsRw25Fixture";
import { placedActorPose, readSyntheticParticleFixture } from "./support/particleFixtures";

const stepSeconds = PARTICLE_CONSTANTS.simulationStepSeconds.runtimeDefault;
const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const spawnAnswer = readEmitterFollowupsRw25Answer("q1.json");
const fixedRange = (value: number) => ({ Min: value, Max: value });
const quarterTurnPose: OwnerPose = { location: { x: 0, y: 0, z: 0 }, rotation: { pitch: 0, yaw: 16384, roll: 0 }, velocity: { x: 0, y: 0, z: 0 } };
const forwardLossOnly = { X: fixedRange(6), Y: fixedRange(0), Z: fixedRange(0) };
const sourceYSpeed = 100;

function velocityAfterTwoSteps(coordinateSystem: number, independentSprayAccel: boolean): Vector3 {
  const actor = createEmitterActorSimulation({
    actor: parseEmitterActorRecord({ ...spriteFixture.actor, effectiveProperties: { ...spriteFixture.actor.effectiveProperties, AutoDestroy: false } }),
    emitters: [parseEmitterRecord({ ...spriteFixture.components[0]!, effectiveProperties: {
      ...spriteFixture.components[0]!.effectiveProperties, CoordinateSystem: coordinateSystem, IndependentSprayAccel: independentSprayAccel,
      StartLocationShape: 0, StartLocationOffset: { X: 0, Y: 0, Z: 0 }, GetVelocityDirectionFrom: 0, Acceleration: { X: 0, Y: 0, Z: 0 }, MaxAbsVelocity: { X: 0, Y: 0, Z: 0 },
      StartVelocityRange: { X: fixedRange(sourceYSpeed), Y: fixedRange(0), Z: fixedRange(0) }, VelocityLossRange: forwardLossOnly,
      InitialTimeRange: fixedRange(0), LifetimeRange: fixedRange(3), MaxParticles: 1,
    } })],
    sessionSeed: 1, effectSerial: 0,
  });
  const actorPose = placedActorPose(quarterTurnPose);
  actor.step(stepSeconds, actorPose);
  actor.step(stepSeconds, actorPose);
  const emitter = actor.emitters[0]!;
  return readSlotVector(emitter.columns.velocity, emitter.liveSlots()[0]!);
}

describe("VelocityLoss on the Spray birth axes (RW-25 q1 b0a84bc8 RW25-1, UpdateParticles 0x10607c77; rule test with non-game inputs, because every captured Spray emitter loses equally on all axes, q1 unresolved[1])", () => {
  it("takes the X loss along the birth forward axis for Spray without IndependentSprayAccel, so a Spray particle turned onto world +Y slows down", () => {
    const sprayVelocity = velocityAfterTwoSteps(COORDINATE_SYSTEM.spray, false);
    expect(Math.abs(sprayVelocity.x)).toBeLessThan(1e-3);
    expect(sprayVelocity.y).toBeLessThan(sourceYSpeed * 0.95);
    expect(spawnAnswer.unresolved[1]).toContain("The turn in the loss is a code reading");
  });

  it("takes the loss on the world axes with IndependentSprayAccel and in every other system, so the world +Y speed of the same Spray particle is kept", () => {
    const flaggedVelocity = velocityAfterTwoSteps(COORDINATE_SYSTEM.spray, true);
    expect(flaggedVelocity.y).toBeCloseTo(sourceYSpeed, 3);
    const relativeVelocity = velocityAfterTwoSteps(COORDINATE_SYSTEM.relative, false);
    expect(relativeVelocity.x).toBeLessThan(sourceYSpeed * 0.95);
  });
});
