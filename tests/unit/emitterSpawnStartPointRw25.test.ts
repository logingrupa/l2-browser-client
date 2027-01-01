import { describe, expect, it } from "vitest";
import { createEmitterSimulation } from "../../src/effects/particles/sim/emitterActor";
import { COORDINATE_SYSTEM, PARTICLE_CONSTANTS, ROTATION_SOURCE, VELOCITY_DIRECTION } from "../../src/effects/particles/sim/emitterConstants";
import { parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { createEmitterRandomStream } from "../../src/effects/particles/sim/particleEmitter";
import { rotateByAxes } from "../../src/effects/particles/sim/particleRotation";
import { readSlotVector, type OwnerPose } from "../../src/effects/particles/sim/particleState";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { float32Sum, float32Vector, type Vector3 } from "../../src/shared/math/vector3";
import { readSyntheticParticleFixture, standaloneStepContext } from "./support/particleFixtures";

const stepSeconds = PARTICLE_CONSTANTS.simulationStepSeconds.runtimeDefault;
const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const zeroRange = { Min: 0, Max: 0 };
const zeroRangeVector = { X: zeroRange, Y: zeroRange, Z: zeroRange };
const startLocationOffset: Vector3 = { x: 3, y: 4, z: 12 };
const rotationOffset = { pitch: 0, yaw: 520, roll: 0 };
const farActorPose: OwnerPose = { location: { x: 10636, y: 95213, z: -3429 }, rotation: { pitch: 0, yaw: 0, roll: 0 }, velocity: { x: 0, y: 0, z: 0 } };

function turnedOffsetIndependentEmitter() {
  const component = spriteFixture.components[0]!;
  return createEmitterSimulation(parseEmitterRecord({
    ...component, object: "synthetic.turned_offset_start_point", effectiveProperties: {
      ...component.effectiveProperties, StartVelocityRange: zeroRangeVector, Acceleration: { X: 0, Y: 0, Z: 0 }, StartLocationShape: 0,
      GetVelocityDirectionFrom: VELOCITY_DIRECTION.none, VelocityLossRange: zeroRangeVector, InitialTimeRange: zeroRange, LifetimeRange: { Min: 3, Max: 3 },
      MaxParticles: 12, CoordinateSystem: COORDINATE_SYSTEM.independent, UseRotationFrom: ROTATION_SOURCE.offset,
      RotationOffset: { Pitch: rotationOffset.pitch, Yaw: rotationOffset.yaw, Roll: rotationOffset.roll },
      StartLocationOffset: { X: startLocationOffset.x, Y: startLocationOffset.y, Z: startLocationOffset.z },
    },
  }), createEmitterRandomStream(1, 0, 0));
}

describe("spawn start point L stored as the float32 particle Location before the CoordinateSystem switch (RW-25 births.jsonl locationBeforeSwitch)", () => {
  it("adds A.Location to the float32 turned offset, not to the double turned offset, for an Independent birth far from the origin", () => {
    const emitter = turnedOffsetIndependentEmitter();
    emitter.step(stepSeconds, standaloneStepContext(emitter, farActorPose));
    const slot = emitter.liveSlots()[0]!;
    const turnedOffset = rotateByAxes(startLocationOffset, rotatorAxes(rotationOffset));
    const storedStartPoint = float32Sum(float32Vector(turnedOffset), farActorPose.location);
    const unstoredStartPoint = float32Vector({
      x: turnedOffset.x + farActorPose.location.x, y: turnedOffset.y + farActorPose.location.y, z: turnedOffset.z + farActorPose.location.z,
    });
    expect(storedStartPoint).not.toEqual(unstoredStartPoint);
    expect(readSlotVector(emitter.columns.oldLocation, slot)).toEqual(storedStartPoint);
  });
});
