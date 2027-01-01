import { describe, expect, it } from "vitest";
import { createEmitterSimulation, type EmitterSimulation } from "../../src/effects/particles/sim/emitterActor";
import { COORDINATE_SYSTEM, PARTICLE_CONSTANTS, ROTATION_SOURCE, VELOCITY_DIRECTION } from "../../src/effects/particles/sim/emitterConstants";
import { parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { createEmitterRandomStream } from "../../src/effects/particles/sim/particleEmitter";
import { rotateByAxes } from "../../src/effects/particles/sim/particleRotation";
import { readSlotVector, type EmitterStepContext, type OwnerPose } from "../../src/effects/particles/sim/particleState";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { float32SafeNormal, float32Vector, type Vector3 } from "../../src/shared/math/vector3";
import { committedMovementRules } from "../../src/runtime/committedMovementRules";
import { readSyntheticParticleFixture, STATIONARY_OWNER } from "./support/particleFixtures";

const stepSeconds = PARTICLE_CONSTANTS.simulationStepSeconds.runtimeDefault;
const safeNormalSquareSumMinimum = PARTICLE_CONSTANTS.spriteOrientation.runtimeDefault.coreSquaredLengthCutoff;
const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const zeroRange = { Min: 0, Max: 0 };
const zeroRangeVector = { X: zeroRange, Y: zeroRange, Z: zeroRange };
const fixedRange = (value: number) => ({ Min: value, Max: value });
const fixedRangeVector = ({ x, y, z }: Vector3) => ({ X: fixedRange(x), Y: fixedRange(y), Z: fixedRange(z) });
const sourceVector = ({ x, y, z }: Vector3) => ({ X: x, Y: y, Z: z });
const stillEmitter = {
  StartVelocityRange: zeroRangeVector, Acceleration: sourceVector({ x: 0, y: 0, z: 0 }), StartLocationShape: 0, GetVelocityDirectionFrom: VELOCITY_DIRECTION.none,
  VelocityLossRange: zeroRangeVector, InitialTimeRange: zeroRange, LifetimeRange: fixedRange(3), MaxParticles: 12, CoordinateSystem: COORDINATE_SYSTEM.relative,
};

function syntheticSpriteEmitter(object: string, emitterOverrides: Record<string, unknown>): EmitterSimulation {
  const component = spriteFixture.components[0]!;
  return createEmitterSimulation(parseEmitterRecord({
    ...component, object, effectiveProperties: { ...component.effectiveProperties, ...stillEmitter, ...emitterOverrides },
  }), createEmitterRandomStream(1, 0, 0));
}

function stepContext(emitter: EmitterSimulation, owner: OwnerPose, siblings: readonly EmitterSimulation[] = [emitter]): EmitterStepContext {
  return { owner, globalOffset: { x: 0, y: 0, z: 0 }, actorAutoReset: false, actorAutoDestroy: false, siblings: siblings.map(sibling => sibling.runtime) };
}

function bornVelocities(emitter: EmitterSimulation, owner: OwnerPose = STATIONARY_OWNER, siblings?: readonly EmitterSimulation[]): { velocity: Vector3; directionUnit: Vector3; ageSeconds: number }[] {
  emitter.step(stepSeconds, stepContext(emitter, owner, siblings));
  const slots = emitter.liveSlots();
  expect(slots.length).toBeGreaterThan(1);
  return slots.map(slot => ({
    velocity: readSlotVector(emitter.columns.velocity, slot),
    directionUnit: float32SafeNormal(readSlotVector(emitter.columns.oldLocation, slot), safeNormalSquareSumMinimum),
    ageSeconds: emitter.columns.time[slot]!,
  }));
}

const float32Product = (left: Vector3, right: Vector3) => float32Vector({ x: left.x * right.x, y: left.y * right.y, z: left.z * right.z });
const float32Add = (left: Vector3, right: Vector3) => float32Vector({ x: left.x + right.x, y: left.y + right.y, z: left.z + right.z });
const float32Scale = (vector: Vector3, scale: number) => float32Vector({ x: vector.x * scale, y: vector.y * scale, z: vector.z * scale });
const signlessZero = ({ x, y, z }: Vector3): Vector3 => ({ x: x + 0, y: y + 0, z: z + 0 });

describe("start velocity of SpawnParticle after RW-25 q1 b0a84bc8 RW25-1 (rule tests with non-game inputs: no captured birth reaches these paths)", () => {
  it.each([COORDINATE_SYSTEM.relative, COORDINATE_SYSTEM.independent])("takes U = 0 from Core.dll FVector::SafeNormal below a float32 square sum of 1e-8 in system %i, so a tiny start point stops a directed birth", coordinateSystem => {
    const directedAlongY = (offsetY: number) => syntheticSpriteEmitter("synthetic.tiny_start", {
      CoordinateSystem: coordinateSystem, GetVelocityDirectionFrom: VELOCITY_DIRECTION.ownerAndStartPosition,
      StartLocationOffset: sourceVector({ x: 0, y: offsetY, z: 0 }), StartVelocityRange: fixedRangeVector({ x: 0, y: 50, z: 0 }),
    });
    expect(safeNormalSquareSumMinimum).toBe(1e-8);
    for (const { velocity } of bornVelocities(directedAlongY(3e-5))) expect(signlessZero(velocity)).toEqual({ x: 0, y: 0, z: 0 });
    const signAlongY = coordinateSystem === COORDINATE_SYSTEM.relative ? 1 : -1;
    for (const { velocity } of bornVelocities(directedAlongY(2e-4))) expect(signlessZero(velocity)).toEqual({ x: 0, y: 50 * signAlongY, z: 0 });
  });

  it("takes that cutoff from the fx.sprite-orientation Core.dll squared length cutoff, which equals the movement.safeNormalSquareSumMinimum row of the same Core.dll FVector::SafeNormal", () => {
    const movementRow = committedMovementRules.rows.find(candidate => candidate.id === "movement.safeNormalSquareSumMinimum")!;
    expect(movementRow.interludeEvidence).toBe("Core.dll 9462f87a FVector::SafeNormal 0x1014E094-0x1014E09F");
    expect(safeNormalSquareSumMinimum).toBe(committedMovementRules.pawn.safeNormalSquareSumMinimum);
    expect(PARTICLE_CONSTANTS.spriteOrientation.interludeEvidence).toContain("Engine.dll 4dd2f63c");
    expect(PARTICLE_CONSTANTS.velocityDirection.provenance).toContain("fx.sprite-orientation coreSquaredLengthCutoff, equal to movement.safeNormalSquareSumMinimum");
  });

  it("adds age * Acceleration to the drawn velocity before the direction multiplies it", () => {
    const acceleration = { x: 100, y: 200, z: 300 }, startVelocity = { x: 10, y: 20, z: 30 };
    const births = bornVelocities(syntheticSpriteEmitter("synthetic.accelerated_start", {
      GetVelocityDirectionFrom: VELOCITY_DIRECTION.ownerAndStartPosition, Acceleration: sourceVector(acceleration),
      StartLocationOffset: sourceVector({ x: 3, y: 4, z: 12 }), StartVelocityRange: fixedRangeVector(startVelocity),
    }));
    const agedBirths = births.filter(({ ageSeconds }) => ageSeconds > 1e-3);
    expect(agedBirths.length).toBeGreaterThan(1);
    for (const { velocity, directionUnit, ageSeconds } of agedBirths) {
      const ageAcceleration = float32Scale(acceleration, ageSeconds);
      expect(velocity).toEqual(float32Product(float32Add(startVelocity, ageAcceleration), directionUnit));
      expect(velocity).not.toEqual(float32Add(float32Product(startVelocity, directionUnit), ageAcceleration));
    }
  });

  it("reads the UseRotationFrom turned velocity back as float32 before the direction multiply (0x10604f73)", () => {
    const startVelocity = { x: 10.1, y: 20.3, z: 30.7 }, rotationOffset = { pitch: 0, yaw: 5000, roll: 0 };
    const births = bornVelocities(syntheticSpriteEmitter("synthetic.turned_start", {
      GetVelocityDirectionFrom: VELOCITY_DIRECTION.ownerAndStartPosition, UseRotationFrom: ROTATION_SOURCE.offset,
      RotationOffset: { Pitch: rotationOffset.pitch, Yaw: rotationOffset.yaw, Roll: rotationOffset.roll },
      StartLocationOffset: sourceVector({ x: 3, y: 4, z: 12 }), StartVelocityRange: fixedRangeVector(startVelocity),
    }));
    const turnedVelocity = rotateByAxes(float32Vector(startVelocity), rotatorAxes(rotationOffset));
    const { velocity, directionUnit } = births[0]!;
    expect(velocity).toEqual(float32Product(float32Vector(turnedVelocity), directionUnit));
    expect(velocity).not.toEqual(float32Product(turnedVelocity, directionUnit));
  });

  it("stores U * R(StartVelocityRadialRange) as float32 before the AddRadial add (0x10604f4e, 0x10604f5a)", () => {
    const startVelocity = { x: 3.7, y: 3.7, z: 3.7 }, radialSpeed = 1.0000038146972656;
    const births = bornVelocities(syntheticSpriteEmitter("synthetic.radial_start", {
      GetVelocityDirectionFrom: VELOCITY_DIRECTION.addRadial, StartVelocityRadialRange: fixedRange(radialSpeed),
      StartLocationOffset: sourceVector({ x: 3, y: 4, z: 12 }), StartVelocityRange: fixedRangeVector(startVelocity),
    }));
    const { velocity, directionUnit } = births[0]!;
    expect(velocity).toEqual(float32Add(float32Vector(startVelocity), float32Scale(directionUnit, radialSpeed)));
    expect(velocity).not.toEqual(float32Vector({ x: Math.fround(startVelocity.x) + directionUnit.x * radialSpeed, y: Math.fround(startVelocity.y) + directionUnit.y * radialSpeed, z: Math.fround(startVelocity.z) + directionUnit.z * radialSpeed }));
  });

  it("stores the directed velocity and the sibling term each as float32 before the AddVelocityFromOtherEmitter add (0x10605062, 0x10605082)", () => {
    const siblingVelocity = { x: 1.1, y: 2.2, z: 3.3 }, multiplier = 1.0000001192092896, startVelocity = { x: 7.3, y: 7.3, z: 7.3 };
    const sibling = syntheticSpriteEmitter("synthetic.sibling", { StartVelocityRange: fixedRangeVector(siblingVelocity) });
    sibling.step(stepSeconds, stepContext(sibling, STATIONARY_OWNER));
    const emitter = syntheticSpriteEmitter("synthetic.sibling_fed_start", {
      GetVelocityDirectionFrom: VELOCITY_DIRECTION.ownerAndStartPosition, AddVelocityFromOtherEmitter: 0, AddVelocityMultiplierRange: fixedRangeVector({ x: multiplier, y: multiplier, z: multiplier }),
      StartLocationOffset: sourceVector({ x: 3, y: 4, z: 12 }), StartVelocityRange: fixedRangeVector(startVelocity),
    });
    const storedSiblingVelocity = float32Vector(siblingVelocity);
    const { velocity, directionUnit } = bornVelocities(emitter, STATIONARY_OWNER, [sibling, emitter])[0]!;
    const directedVelocity = float32Product(float32Vector(startVelocity), directionUnit);
    expect(velocity).toEqual(float32Add(directedVelocity, float32Scale(storedSiblingVelocity, multiplier)));
    const unroundedDirected = { x: Math.fround(startVelocity.x) * directionUnit.x, y: Math.fround(startVelocity.y) * directionUnit.y, z: Math.fround(startVelocity.z) * directionUnit.z };
    expect(velocity).not.toEqual(float32Vector({
      x: unroundedDirected.x + storedSiblingVelocity.x * multiplier, y: unroundedDirected.y + storedSiblingVelocity.y * multiplier, z: unroundedDirected.z + storedSiblingVelocity.z * multiplier,
    }));
  });
});
