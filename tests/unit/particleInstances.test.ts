import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { attachParticleInstanceBuffers, createParticleInstanceBuffers, PARTICLE_INSTANCE_ATTRIBUTES, PARTICLE_MATRIX_STRIDE, PARTICLE_VECTOR_STRIDE, uploadParticleInstances,
  writeParticleInstances } from "../../src/effects/particles/render/particleInstances";
import { createEmitterActorSimulation, type EmitterActorSimulation } from "../../src/effects/particles/sim/emitterActor";
import { createEmitterActorLivePose } from "../../src/effects/particles/sim/emitterActorLivePose";
import { COORDINATE_SYSTEM, DIRECTION_USAGE, PARTICLE_CONSTANTS } from "../../src/effects/particles/sim/emitterConstants";
import { parseEmitterActorRecord, parseEmitterRecord, type Rotator } from "../../src/effects/particles/sim/emitterRecords";
import { IDENTITY_ROTATOR, rotateByAxes, rotateByTransposedAxes } from "../../src/effects/particles/sim/particleRotation";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { readSlotVector } from "../../src/effects/particles/sim/particleState";
import { crossProduct, scaleVector, subtractVectors, vectorLength, type Vector3 } from "../../src/shared/math/vector3";
import { sourcePositionToWorld } from "../../src/world/sourceFrame";
import { readSyntheticParticleFixture } from "./support/particleFixtures";
import { placeReplayParticles, replayEmitterSimulation } from "./support/emitterCoordsRw22Emitters";
import { sizeTwoPlaneGeometryBox } from "./support/particleGeometryBoxes";

const stepSeconds = PARTICLE_CONSTANTS.simulationStepSeconds.runtimeDefault;
const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");

const cameraSourceLocation: Vector3 = { x: 40, y: -300, z: 120 };

function rotatingSpriteActor(coordinateSystem: number, directionUsage: number = DIRECTION_USAGE.up): { readonly actor: EmitterActorSimulation; readonly actorRotation: Rotator } {
  const actor = createEmitterActorSimulation({
    actor: parseEmitterActorRecord({ ...spriteFixture.actor, effectiveProperties: {
      ...spriteFixture.actor.effectiveProperties, bRotEmitter: true, RotPerSecond: { Pitch: 0, Yaw: 16384, Roll: 0 },
    } }),
    emitters: [parseEmitterRecord({ ...spriteFixture.components[0]!, effectiveProperties: {
      ...spriteFixture.components[0]!.effectiveProperties, CoordinateSystem: coordinateSystem, UseDirectionAs: directionUsage, SpinParticles: false, MaxParticles: 120, InitialParticlesPerSecond: 60,
      ParticlesPerSecond: 60, LifetimeRange: { Min: 3, Max: 3 }, StartLocationOffset: { X: 10, Y: 0, Z: 0 }, StartLocationShape: 0,
      StartVelocityRange: { X: { Min: 30, Max: 30 }, Y: { Min: 0, Max: 0 }, Z: { Min: 20, Max: 20 } }, Acceleration: { X: 0, Y: 0, Z: 0 },
      GetVelocityDirectionFrom: 0, VelocityLossRange: { X: { Min: 0, Max: 0 }, Y: { Min: 0, Max: 0 }, Z: { Min: 0, Max: 0 } },
    } })],
    sessionSeed: 1, effectSerial: 0,
  });
  const actorPose = createEmitterActorLivePose();
  for (let stepIndex = 0; stepIndex < 60; stepIndex += 1) actor.step(stepSeconds, actorPose);
  return { actor, actorRotation: actorPose.rotation };
}

function firstInstanceTranslation(actor: EmitterActorSimulation, actorRotation: Rotator): number[] {
  const emitter = actor.emitters[0]!, buffers = createParticleInstanceBuffers(emitter.columns.capacity, sizeTwoPlaneGeometryBox);
  writeParticleInstances(emitter, buffers, { actorRotation, cameraSourceLocation, colourOverride: null, atlasOverride: null });
  return Array.from(buffers.matrices.subarray(12, PARTICLE_MATRIX_STRIDE - 1));
}

function expectTranslation(actual: readonly number[], expected: { x: number; y: number; z: number }): void {
  expect(actual[0]).toBeCloseTo(expected.x, 5);
  expect(actual[1]).toBeCloseTo(expected.y, 5);
  expect(actual[2]).toBeCloseTo(expected.z, 5);
}

describe("particle instance placement", () => {
  it("draws a world-stored Spray particle where it was born, without the live actor rotation", () => {
    const { actor, actorRotation } = rotatingSpriteActor(COORDINATE_SYSTEM.spray), emitter = actor.emitters[0]!;
    expect(emitter.storageSpace).toBe("world");
    expect(actorRotation.yaw).toBe(16380);
    expectTranslation(firstInstanceTranslation(actor, actorRotation), sourcePositionToWorld(readSlotVector(emitter.columns.location, emitter.liveSlots()[0]!)));
  });

  it("turns an owner-stored Relative particle with the live actor rotation", () => {
    const { actor, actorRotation } = rotatingSpriteActor(COORDINATE_SYSTEM.relative), emitter = actor.emitters[0]!;
    expect(emitter.storageSpace).toBe("owner");
    const storedLocation = readSlotVector(emitter.columns.location, emitter.liveSlots()[0]!);
    expectTranslation(firstInstanceTranslation(actor, actorRotation), sourcePositionToWorld(rotateByAxes(storedLocation, rotatorAxes(actorRotation))));
  });
});

function firstInstanceColumn(buffers: { matrices: Float32Array }, column: number): Vector3 {
  const [x, y, z] = Array.from(buffers.matrices.subarray(column * 4, column * 4 + 3));
  return { x: x!, y: y!, z: z! };
}

function expectVectorClose(actual: Vector3, expected: Vector3): void {
  expect(actual.x).toBeCloseTo(expected.x, 5);
  expect(actual.y).toBeCloseTo(expected.y, 5);
  expect(actual.z).toBeCloseTo(expected.z, 5);
}

describe("oriented sprite instances", () => {
  it("lays a PTDU_Up needle along its last displacement and across the owner-local camera, then turns both with the owner", () => {
    const { actor, actorRotation } = rotatingSpriteActor(COORDINATE_SYSTEM.relative), emitter = actor.emitters[0]!, slot = emitter.liveSlots()[0]!;
    const buffers = createParticleInstanceBuffers(emitter.columns.capacity, sizeTwoPlaneGeometryBox);
    writeParticleInstances(emitter, buffers, { actorRotation, cameraSourceLocation, colourOverride: null, atlasOverride: null });
    const ownerAxes = rotatorAxes(actorRotation);
    const location = readSlotVector(emitter.columns.location, slot), size = readSlotVector(emitter.columns.size, slot);
    const displacement = subtractVectors(location, readSlotVector(emitter.columns.oldLocation, slot));
    const direction = scaleVector(displacement, 1 / vectorLength(displacement));
    const across = crossProduct(direction, subtractVectors(location, rotateByTransposedAxes(cameraSourceLocation, ownerAxes)));
    const toWorld = (axis: Vector3) => sourcePositionToWorld(rotateByAxes(axis, ownerAxes));
    expectVectorClose(firstInstanceColumn(buffers, 1), toWorld(scaleVector(direction, size.y)));
    expectVectorClose(firstInstanceColumn(buffers, 0), toWorld(scaleVector(across, size.x / vectorLength(across))));
    expect(Array.from(buffers.spriteShapes.subarray(0, 4))).toEqual([0, 0, 0, 0]);
    expect(vectorLength(displacement)).toBeGreaterThan(0);
  });

  it("refuses an oriented sprite frame without a camera location", () => {
    const { actor, actorRotation } = rotatingSpriteActor(COORDINATE_SYSTEM.relative), emitter = actor.emitters[0]!;
    const frame = { actorRotation, cameraSourceLocation: null, colourOverride: null, atlasOverride: null };
    expect(() => writeParticleInstances(emitter, createParticleInstanceBuffers(emitter.columns.capacity, sizeTwoPlaneGeometryBox), frame)).toThrow("builds its axes from the camera location");
  });

  it("keeps PTDU_None camera-facing and sizes both half extents by Size.X", () => {
    const { actor, actorRotation } = rotatingSpriteActor(COORDINATE_SYSTEM.relative, DIRECTION_USAGE.none), emitter = actor.emitters[0]!, slot = emitter.liveSlots()[0]!;
    const buffers = createParticleInstanceBuffers(emitter.columns.capacity, sizeTwoPlaneGeometryBox);
    writeParticleInstances(emitter, buffers, { actorRotation, cameraSourceLocation: null, colourOverride: null, atlasOverride: null });
    const halfExtent = sourcePositionToWorld({ x: emitter.columns.size[slot * 3]!, y: 0, z: emitter.columns.size[slot * 3]! });
    expect(Array.from(buffers.spriteShapes.subarray(0, 2))).toEqual([halfExtent.x, halfExtent.y].map(Math.fround));
    expect(Array.from(buffers.matrices.subarray(0, 11))).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  });

  it("writes each live particle's own colour and atlas cell, or the frame override, into the instance vectors", () => {
    const { actor } = rotatingSpriteActor(COORDINATE_SYSTEM.relative, DIRECTION_USAGE.none), emitter = actor.emitters[0]!, actorPose = createEmitterActorLivePose();
    for (let step = 0; step < 10; step++) actor.step(stepSeconds, actorPose);
    const buffers = createParticleInstanceBuffers(256, sizeTwoPlaneGeometryBox), live = writeParticleInstances(emitter, buffers);
    expect(live).toBeGreaterThan(1);
    emitter.liveSlots().forEach((slot, instance) => {
      const colour = Array.from(emitter.columns.color.subarray(slot * 4, slot * 4 + 4));
      expect(Array.from(buffers.colours.subarray(instance * PARTICLE_VECTOR_STRIDE, instance * PARTICLE_VECTOR_STRIDE + 4))).toEqual(colour);
    });
    const overridden = createParticleInstanceBuffers(256, sizeTwoPlaneGeometryBox);
    writeParticleInstances(emitter, overridden, { actorRotation: IDENTITY_ROTATOR, cameraSourceLocation: null, colourOverride: [.1, .2, .3, .4], atlasOverride: [.5, .5, .25, 0] });
    expect(Array.from(overridden.colours.subarray(4, 8))).toEqual([.1, .2, .3, .4].map(Math.fround));
    expect(Array.from(overridden.atlasRectangles.subarray(4, 8))).toEqual([.5, .5, .25, 0]);
  });

  it("uploads the custom instance vectors only for the live instances", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      const mesh = MeshBuilder.CreatePlane("particles", {}, scene), buffers = createParticleInstanceBuffers(64, sizeTwoPlaneGeometryBox);
      attachParticleInstanceBuffers(mesh, buffers);
      const partial = vi.spyOn(mesh, "thinInstancePartialBufferUpdate"), whole = vi.spyOn(mesh, "thinInstanceBufferUpdated");
      uploadParticleInstances(mesh, 5);
      expect(partial.mock.calls.map(call => [call[0], call[1], call[2]]).sort()).toEqual(Object.values(PARTICLE_INSTANCE_ATTRIBUTES).map(name => [name, 5, 0]).sort());
      expect(whole.mock.calls).toEqual([["matrix"]]);
      expect([mesh.thinInstanceCount, mesh.isVisible]).toEqual([5, true]);
      uploadParticleInstances(mesh, 0);
      expect(partial).toHaveBeenCalledTimes(3);
      expect([mesh.thinInstanceCount, mesh.isVisible]).toEqual([0, false]);
    } finally { scene.dispose(); engine.dispose(); }
  });
});

describe("mesh particle orientation per coordinate system (rule test with arbitrary non-game inputs: the RW-22 system 0 rows carry no actor rotation)", () => {
  const spin = { x: 3000, y: 700, z: 0 }, size = { x: 2, y: 3, z: 4 }, actorRotation = { pitch: 0, yaw: 16384, roll: 0 }, storedRotation = { pitch: 0, yaw: -6000, roll: 0 };

  function firstMeshRows(coordinateSystem: number): [Vector3, Vector3, Vector3] {
    const emitter = replayEmitterSimulation({ cls: "MeshEmitter", coordinateSystem, spinParticles: true });
    placeReplayParticles(emitter, [{ location: { x: 5, y: 6, z: 7 }, size, startSpin: spin, storedRotation }]);
    const buffers = createParticleInstanceBuffers(emitter.columns.capacity, sizeTwoPlaneGeometryBox);
    writeParticleInstances(emitter, buffers, { actorRotation, cameraSourceLocation: null, colourOverride: null, atlasOverride: null });
    return [firstInstanceColumn(buffers, 0), firstInstanceColumn(buffers, 1), firstInstanceColumn(buffers, 2)];
  }

  function expectedRows(axes: { forward: Vector3; right: Vector3; up: Vector3 }): [Vector3, Vector3, Vector3] {
    const toWorld = (axis: Vector3, length: number) => ({ x: axis.x * length, y: axis.z * length, z: axis.y * length });
    return [toWorld(axes.forward, size.x), toWorld(axes.up, size.z), toWorld(axes.right, size.y)];
  }

  const spinAxes = rotatorAxes({ pitch: spin.y, yaw: spin.x, roll: spin.z });
  const turned = (axes: typeof spinAxes, turn: typeof spinAxes) => ({ forward: rotateByAxes(axes.forward, turn), right: rotateByAxes(axes.right, turn), up: rotateByAxes(axes.up, turn) });

  it.each([COORDINATE_SYSTEM.independent, COORDINATE_SYSTEM.absolute, COORDINATE_SYSTEM.relativeRotation])("draws system %i with size and spin only, not the actor rotation", coordinateSystem => {
    firstMeshRows(coordinateSystem).forEach((row, index) => expectVectorClose(row, expectedRows(spinAxes)[index]!));
  });

  it("draws Relative with size, spin, then the actor rotation", () => {
    firstMeshRows(COORDINATE_SYSTEM.relative).forEach((row, index) => expectVectorClose(row, expectedRows(turned(spinAxes, rotatorAxes(actorRotation)))[index]!));
  });

  it("draws Spray with its stored rotation turned by the spin, the order the RW-22 live rows measure", () => {
    firstMeshRows(COORDINATE_SYSTEM.spray).forEach((row, index) => expectVectorClose(row, expectedRows(turned(rotatorAxes(storedRotation), spinAxes))[index]!));
  });
});
