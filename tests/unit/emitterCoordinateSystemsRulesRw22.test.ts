import { describe, expect, it } from "vitest";
import { createEmitterActorSimulation, type EmitterActorSimulation } from "../../src/effects/particles/sim/emitterActor";
import { createEmitterActorLivePose } from "../../src/effects/particles/sim/emitterActorLivePose";
import { COORDINATE_SYSTEM, PARTICLE_CONSTANTS } from "../../src/effects/particles/sim/emitterConstants";
import { parseEmitterActorRecord, parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { rotateByAxes } from "../../src/effects/particles/sim/particleRotation";
import { readSlotRotator, readSlotVector, type OwnerPose } from "../../src/effects/particles/sim/particleState";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { addVectors, float32Difference, float32SafeNormal, float32Vector, type Vector3 } from "../../src/shared/math/vector3";
import { readEmitterCoordsRw22LiveRows, readEmitterCoordsRw22Replay } from "./support/emitterCoordsRw22Fixture";
import { placedActorPose, readSyntheticParticleFixture, STATIONARY_OWNER, standaloneStepContext } from "./support/particleFixtures";

const stepSeconds = PARTICLE_CONSTANTS.simulationStepSeconds.runtimeDefault;
const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const zeroRange = { Min: 0, Max: 0 };
const zeroRangeVector = { X: zeroRange, Y: zeroRange, Z: zeroRange };
const startLocationOffset: Vector3 = { x: 10, y: 0, z: 0 };
const stillEmitter = {
  StartVelocityRange: zeroRangeVector, Acceleration: { X: 0, Y: 0, Z: 0 }, StartLocationShape: 0, GetVelocityDirectionFrom: 0, VelocityLossRange: zeroRangeVector,
  InitialTimeRange: zeroRange, LifetimeRange: { Min: 3, Max: 3 }, MaxParticles: 12, StartLocationOffset: { X: startLocationOffset.x, Y: startLocationOffset.y, Z: startLocationOffset.z },
};
const movedPose: OwnerPose = { location: { x: 50, y: -20, z: 5 }, rotation: { pitch: 0, yaw: 8192, roll: 0 }, velocity: { x: 0, y: 0, z: 0 } };

function stillSpriteActor(coordinateSystem: number, actorOverrides: Record<string, unknown> = {}, emitterOverrides: Record<string, unknown> = {}): EmitterActorSimulation {
  return createEmitterActorSimulation({
    actor: parseEmitterActorRecord({ ...spriteFixture.actor, effectiveProperties: { ...spriteFixture.actor.effectiveProperties, AutoDestroy: false, ...actorOverrides } }),
    emitters: [parseEmitterRecord({ ...spriteFixture.components[0]!, effectiveProperties: {
      ...spriteFixture.components[0]!.effectiveProperties, ...stillEmitter, CoordinateSystem: coordinateSystem, ...emitterOverrides,
    } })],
    sessionSeed: 1, effectSerial: 0,
  });
}

function expectVectorClose(actual: Vector3, expected: Vector3): void {
  expect(actual.x).toBeCloseTo(expected.x, 3);
  expect(actual.y).toBeCloseTo(expected.y, 3);
  expect(actual.z).toBeCloseTo(expected.z, 3);
}

describe("emitter actor pose at birth (RW-22 q1 3c1a05e3 answer (c): one pose per update, no interpolation, plus age * A.Velocity)", () => {
  it("places every Independent birth of a step at that step's actor pose moved ahead by its own age along A.Velocity, with no spread along the owner path", () => {
    const actor = stillSpriteActor(COORDINATE_SYSTEM.independent), emitter = actor.emitters[0]!;
    emitter.step(stepSeconds, standaloneStepContext(emitter));
    const firstBirths = emitter.liveSlots();
    const firstLocations = firstBirths.map(slot => readSlotVector(emitter.columns.location, slot));
    const movingPose: OwnerPose = { location: { x: 300, y: 0, z: 0 }, rotation: STATIONARY_OWNER.rotation, velocity: { x: 100, y: 0, z: 0 } };
    emitter.step(stepSeconds, standaloneStepContext(emitter, movingPose));
    const secondBirths = emitter.liveSlots().filter(slot => !firstBirths.includes(slot));
    expect(secondBirths.length).toBeGreaterThan(1);
    for (const slot of secondBirths) {
      const ageSeconds = emitter.columns.time[slot]!;
      expectVectorClose(readSlotVector(emitter.columns.location, slot), { x: startLocationOffset.x + 300 + ageSeconds * 100, y: 0, z: 0 });
    }
    expect(firstBirths.map(slot => readSlotVector(emitter.columns.location, slot))).toEqual(firstLocations);
  });

  it("spawns RelativeRotation like Independent in world storage and stores A.Rotation, with no feature gap now that it draws with identity", () => {
    const actor = stillSpriteActor(COORDINATE_SYSTEM.relativeRotation), emitter = actor.emitters[0]!;
    actor.step(stepSeconds, placedActorPose(movedPose));
    expect(actor.featureGaps.map(gap => gap.reason)).not.toContain("emitter-feature-unported:CoordinateSystem");
    expect(emitter.storageSpace).toBe("world");
    const slot = emitter.liveSlots()[0]!;
    expectVectorClose(readSlotVector(emitter.columns.location, slot), addVectors(startLocationOffset, movedPose.location));
    expect(readSlotRotator(emitter.columns.storedRotation, slot)).toEqual(movedPose.rotation);
  });

  it("measures GetVelocityDirectionFrom of RelativeRotation from A.Location minus the world birth location that carries age * A.Velocity, as RW-25 q1 b0a84bc8 RW25-1 reads it for every system but Relative and Spray (rule test with non-game inputs; no captured or shipped RelativeRotation birth)", () => {
    const startPositionAndOwner = 1, startSpeed = 90;
    const actor = stillSpriteActor(COORDINATE_SYSTEM.relativeRotation, {}, {
      GetVelocityDirectionFrom: startPositionAndOwner, StartLocationOffset: { X: 0, Y: 0, Z: 4 },
      StartVelocityRange: { X: zeroRange, Y: zeroRange, Z: { Min: startSpeed, Max: startSpeed } },
    });
    const movingFarPose: OwnerPose = { location: { x: 10000, y: 90000, z: -3000 }, rotation: STATIONARY_OWNER.rotation, velocity: { x: 300, y: 0, z: 0 } };
    const emitter = actor.emitters[0]!;
    emitter.step(stepSeconds, standaloneStepContext(emitter, movingFarPose));
    const agedSlots = emitter.liveSlots().filter(slot => emitter.columns.time[slot]! > 1e-3);
    expect(agedSlots.length).toBeGreaterThan(1);
    for (const slot of agedSlots) {
      const birthLocation = readSlotVector(emitter.columns.oldLocation, slot);
      expect(birthLocation.x).toBeGreaterThan(movingFarPose.location.x);
      const directionUnit = float32SafeNormal(float32Difference(movingFarPose.location, birthLocation), 1e-8);
      const velocity = readSlotVector(emitter.columns.velocity, slot);
      expect(velocity.z).toBe(Math.fround(-startSpeed * directionUnit.z));
      expect(velocity.z).toBeLessThan(startSpeed);
    }
  });

  it("spawns Absolute at its offset with no actor location and stores it for the identity draw, with no unresolved field", () => {
    const actor = stillSpriteActor(COORDINATE_SYSTEM.absolute), emitter = actor.emitters[0]!;
    actor.step(stepSeconds, placedActorPose(movedPose));
    expect(emitter.storageSpace).toBe("world");
    expect(readSlotVector(emitter.columns.location, emitter.liveSlots()[0]!)).toEqual(startLocationOffset);
    expect(actor.unresolvedFields).toEqual([]);
  });

  it("turns a Spray birth by A.Rotation, the placement rotation plus the bRotEmitter units, and keeps OldLocation local and the revolution centre unturned", () => {
    const actor = stillSpriteActor(COORDINATE_SYSTEM.spray, { bRotEmitter: true, RotPerSecond: { Pitch: 0, Yaw: 16384, Roll: 0 } },
      { RevolutionCenterOffsetRange: { X: { Min: 4, Max: 4 }, Y: zeroRange, Z: zeroRange } });
    const emitter = actor.emitters[0]!, actorPose = placedActorPose(movedPose);
    actor.step(stepSeconds, actorPose);
    const actorRotation = { pitch: 0, yaw: movedPose.rotation.yaw + Math.trunc(16384 * Math.fround(stepSeconds)), roll: 0 };
    expect(actorPose.rotation).toEqual(actorRotation);
    const slot = emitter.liveSlots()[0]!;
    expectVectorClose(readSlotVector(emitter.columns.location, slot), addVectors(float32Vector(rotateByAxes(startLocationOffset, rotatorAxes(actorRotation))), movedPose.location));
    expect(readSlotVector(emitter.columns.oldLocation, slot)).toEqual(startLocationOffset);
    expect(readSlotVector(emitter.columns.revolutionCenter, slot)).toEqual(addVectors({ x: 4, y: 0, z: 0 }, movedPose.location));
    expect(readSlotRotator(emitter.columns.storedRotation, slot)).toEqual(actorRotation);
  });
});

describe("A.Rotation of a bRotEmitter actor against the RW-22 replays (AEmitter::Tick 0x1060bd00, EmitterRotation 0x106096f0)", () => {
  const liveRows = readEmitterCoordsRw22LiveRows();
  const iceBoltCastSetup = liveRows.setups.find(row => row.setup === liveRows.forced.forced && row.label === liveRows.forced.label)!;

  it.each(["replay-ice-bolt-cast-caster-moves.json", "replay-systems-set-by-hand.json"])("adds trunc(RotPerSecond * dt) every tick of the el_ice_bolt_ca trailer in %s", fileName => {
    const replay = readEmitterCoordsRw22Replay(fileName);
    expect(replay.effect).toBe("LineageEffect.el_ice_bolt_ca");
    expect(iceBoltCastSetup.rotEmitter3f4).toBe(1);
    const [pitch, yaw, roll] = iceBoltCastSetup.rotPerSecond3f8;
    const actor = stillSpriteActor(COORDINATE_SYSTEM.relative, { bRotEmitter: true, RotPerSecond: { Pitch: pitch, Yaw: yaw, Roll: roll }, SpeedRate: iceBoltCastSetup.speedRate3f0 });
    const actorYaws: number[] = [], actorPose = createEmitterActorLivePose();
    for (const row of replay.rows) {
      actor.step(row.dt, actorPose);
      actorYaws.push(actorPose.rotation.yaw);
    }
    expect(actorYaws).toEqual(replay.rows.map(row => row.actorAtUpdate.rotation[1]));
    expect(replay.rows.every(row => row.actorAtUpdate.rotation[0] === 0 && row.actorAtUpdate.rotation[2] === 0)).toBe(true);
  });
});
