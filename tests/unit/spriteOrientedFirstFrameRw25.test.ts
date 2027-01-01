import { describe, expect, it } from "vitest";
import { createParticleInstanceBuffers, PARTICLE_MATRIX_STRIDE, writeParticleInstances } from "../../src/effects/particles/render/particleInstances";
import { createEmitterActorSimulation, type EmitterActorSimulation } from "../../src/effects/particles/sim/emitterActor";
import { COORDINATE_SYSTEM, DIRECTION_USAGE, PARTICLE_CONSTANTS } from "../../src/effects/particles/sim/emitterConstants";
import { parseEmitterActorRecord, parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { rotateByAxes } from "../../src/effects/particles/sim/particleRotation";
import { readSlotVector, type EmitterActorPose } from "../../src/effects/particles/sim/particleState";
import { orientedSpriteHalfAxes } from "../../src/effects/particles/sim/spriteOrientation";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { dotProduct, normalizeVector, subtractVectors, vectorLength, type Vector3 } from "../../src/shared/math/vector3";
import { sourcePositionToWorld } from "../../src/world/sourceFrame";
import {
  readEmitterFollowupsRw25Answer, readEmitterFollowupsRw25OrientedFirstFrames, readEmitterFollowupsRw25ShippedSpray,
  type Rw25OrientedFrameRow,
} from "./support/emitterFollowupsRw25Fixture";
import { placedActorPose, readSyntheticParticleFixture } from "./support/particleFixtures";
import { capturedVector, type CapturedTriple } from "./support/reaDeliveryFixture";
import { sizeTwoPlaneGeometryBox } from "./support/particleGeometryBoxes";

const orientedFirstFrames = readEmitterFollowupsRw25OrientedFirstFrames();
const orientedFirstFrameAnswer = readEmitterFollowupsRw25Answer("q6.json");
const stepSeconds = PARTICLE_CONSTANTS.simulationStepSeconds.runtimeDefault;
const shippedSpray = readEmitterFollowupsRw25ShippedSpray();
const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const shippedObjectPackagePrefix = "lineageeffect.";
const capturedTrailerYaw = 8192;
const capturedActorPose: EmitterActorPose = { location: capturedVector(orientedFirstFrames.rows[0]!.actor), rotation: { pitch: 0, yaw: capturedTrailerYaw, roll: 0 } };
const startLocationOffset: Vector3 = { x: 10, y: 0, z: 0 };
const startVelocity: Vector3 = { x: 30, y: 0, z: 20 };
const cameraAtWorldOrigin: Vector3 = { x: 0, y: 0, z: 0 };
const flatNormal: Vector3 = { x: 0, y: 0, z: 1 };
const float32MantissaBits = 23;

const largestComponentGap = (actual: Vector3, expected: CapturedTriple) =>
  Math.max(Math.abs(actual.x - expected[0]), Math.abs(actual.y - expected[1]), Math.abs(actual.z - expected[2]));
const angleBetween = (left: Vector3, right: Vector3) => Math.acos(Math.min(1, dotProduct(normalizeVector(left), normalizeVector(right))));
const float32SpacingAt = (magnitude: number) => 2 ** (Math.floor(Math.log2(magnitude)) - float32MantissaBits);
const float32DirectionBound = (location: Vector3, displacement: Vector3) => 2 * float32SpacingAt(vectorLength(location)) / vectorLength(displacement);
const rowKey = (row: Rw25OrientedFrameRow, tick: number) => `${row.emitter} ${row.particle} ${tick}`;

function capturedUpAxis(row: Rw25OrientedFrameRow, directionUsage: number): Vector3 {
  return normalizeVector(orientedSpriteHalfAxes({
    directionUsage, location: capturedVector(row.location), oldLocation: capturedVector(row.oldLocation), size: capturedVector(row.size),
    cameraLocation: cameraAtWorldOrigin, realProjectionNormal: flatNormal, workingProjectionNormal: flatNormal,
  }).up);
}

function orientedSpriteActor(coordinateSystem: number, directionUsage: number): EmitterActorSimulation {
  return createEmitterActorSimulation({
    actor: parseEmitterActorRecord({ ...spriteFixture.actor, effectiveProperties: { ...spriteFixture.actor.effectiveProperties, AutoDestroy: false } }),
    emitters: [parseEmitterRecord({ ...spriteFixture.components[0]!, effectiveProperties: {
      ...spriteFixture.components[0]!.effectiveProperties, CoordinateSystem: coordinateSystem, UseDirectionAs: directionUsage, SpinParticles: false,
      MaxParticles: 120, AutomaticInitialSpawning: false, InitialParticlesPerSecond: 90, ParticlesPerSecond: 90, LifetimeRange: { Min: 3, Max: 3 },
      StartLocationOffset: { X: startLocationOffset.x, Y: startLocationOffset.y, Z: startLocationOffset.z }, StartLocationShape: 0, UseSizeScale: false,
      StartVelocityRange: { X: { Min: startVelocity.x, Max: startVelocity.x }, Y: { Min: startVelocity.y, Max: startVelocity.y }, Z: { Min: startVelocity.z, Max: startVelocity.z } },
      Acceleration: { X: 0, Y: 0, Z: 0 }, GetVelocityDirectionFrom: 0, UseRotationFrom: 0, ProjectionNormal: { X: 0, Y: 0, Z: 1 },
      VelocityLossRange: { X: { Min: 0, Max: 0 }, Y: { Min: 0, Max: 0 }, Z: { Min: 0, Max: 0 } },
    } })],
    sessionSeed: 1, effectSerial: 0,
  });
}

function drawnUpAxes(actor: EmitterActorSimulation): Map<number, Vector3> {
  const emitter = actor.emitters[0]!, buffers = createParticleInstanceBuffers(emitter.columns.capacity, sizeTwoPlaneGeometryBox);
  writeParticleInstances(emitter, buffers, { actorRotation: capturedActorPose.rotation, cameraSourceLocation: cameraAtWorldOrigin, colourOverride: null, atlasOverride: null });
  return new Map(emitter.liveSlots().map((slot, instance) => {
    const upColumnOffset = instance * PARTICLE_MATRIX_STRIDE + 4;
    const [x, y, z] = Array.from(buffers.matrices.subarray(upColumnOffset, upColumnOffset + 3));
    return [slot, { x: x!, y: y!, z: z! }] as const;
  }));
}

const sourceDirectionInWorld = (direction: Vector3) => normalizeVector(sourcePositionToWorld(direction));
const turnedByCapturedRotation = (vector: Vector3) => rotateByAxes(vector, rotatorAxes(capturedActorPose.rotation));

describe("RW-25 q6 oriented sprites on their first drawn frame (q6.json cce23a6b RW25-6, oriented-first-frames.json f3092fe8)", () => {
  const rows = orientedFirstFrames.rows;

  it("takes every captured quad direction from Normalize(Location - OldLocation) and lays the unspun PTDU_Up quads along it within the captured axis gap", () => {
    expect(orientedFirstFrames.note).toContain(`mb_frintessa_ghost_drain, put in place of el_ice_bolt_ca on a trailer with yaw ${capturedTrailerYaw}`);
    expect(rows).toHaveLength(60);
    expect(orientedFirstFrames.quadsWithoutSpinCompared).toBe(360);
    const directionGaps = rows.map(row => largestComponentGap(normalizeVector(subtractVectors(capturedVector(row.location), capturedVector(row.oldLocation))), row.unitDirection));
    expect(Math.max(...directionGaps)).toBeLessThan(1e-9);
    const unspunRows = rows.filter(row => !row.spinParticles);
    expect(unspunRows).toHaveLength(20);
    const axisGaps = unspunRows.map(row => largestComponentGap(capturedUpAxis(row, DIRECTION_USAGE.up), row.quadUpAxis));
    expect(Math.max(...axisGaps)).toBeLessThanOrEqual(orientedFirstFrames.largestGapOfTheAxis);
  });

  it("points every first draw from the world origin to the actor because OldLocation is still local, then reads the last drawn Location as OldLocation", () => {
    const locationByParticleTick = new Map(rows.map(row => [rowKey(row, row.tick), row.location]));
    for (const row of rows) {
      if (row.drawOfThisEmitter === 1) {
        expect(vectorLength(capturedVector(row.oldLocation))).toBeLessThan(10);
        expect(angleBetween(capturedVector(row.unitDirection), capturedVector(row.actor))).toBeLessThan(1e-3);
      } else {
        expect(row.oldLocation).toEqual(locationByParticleTick.get(rowKey(row, row.tick - 1)));
      }
    }
    expect(rows.filter(row => row.drawOfThisEmitter === 1)).toHaveLength(15);
  });

  it("counts the shipped oriented Spray sprites and the 8 without FadeIn from shipped-spray.json 9f22e4ad as the claim states them, and the code-only PTDU_UpAndNormal", () => {
    const [claim] = orientedFirstFrameAnswer.claims;
    expect(claim!.id).toBe("RW25-6");
    const spraySpriteGroups = shippedSpray.spritesBySystemAndDirection.filter(group => group.coordinateSystem === COORDINATE_SYSTEM.spray);
    const spraySpriteCount = spraySpriteGroups.reduce((sum, group) => sum + group.emitters, 0);
    const oriented = shippedSpray.orientedSpraySprites;
    const orientedCountOf = (directionUsage: number) => oriented.filter(sprite => sprite.useDirectionAs === directionUsage).length;
    const [upCount, normalCount, upAndNormalCount] = [orientedCountOf(DIRECTION_USAGE.up), orientedCountOf(DIRECTION_USAGE.normal), orientedCountOf(DIRECTION_USAGE.upAndNormal)];
    expect(upCount + normalCount + upAndNormalCount).toBe(oriented.length);
    expect(spraySpriteGroups.filter(group => group.useDirectionAs !== DIRECTION_USAGE.none).map(group => [group.useDirectionAs, group.emitters]))
      .toEqual([[DIRECTION_USAGE.up, upCount], [DIRECTION_USAGE.normal, normalCount], [DIRECTION_USAGE.upAndNormal, upAndNormalCount]]);
    const fadeInCount = oriented.filter(sprite => sprite.fadeIn).length;
    const emittersWithoutFadeIn = oriented.filter(sprite => !sprite.fadeIn).map(sprite => {
      expect(sprite.object.startsWith(shippedObjectPackagePrefix)).toBe(true);
      return sprite.object.slice(shippedObjectPackagePrefix.length);
    });
    expect([spraySpriteCount, oriented.length, upCount, normalCount, upAndNormalCount, fadeInCount, emittersWithoutFadeIn.length]).toEqual([278, 109, 103, 5, 1, 101, 8]);
    expect(claim!.answer).toContain(`${oriented.length} of the ${spraySpriteCount} shipped Spray sprite emitters: ${upCount} use PTDU_Up (${DIRECTION_USAGE.up}), `
      + `${normalCount} use PTDU_Normal (${DIRECTION_USAGE.normal}) and ${upAndNormalCount} uses PTDU_UpAndNormal (${DIRECTION_USAGE.upAndNormal})`);
    expect(claim!.answer).toContain(`${fadeInCount} of the ${oriented.length} emitters have FadeIn, so the new sprite is very faint in that frame. `
      + `The ${emittersWithoutFadeIn.length} without FadeIn show it: ${emittersWithoutFadeIn.join(", ")}.`);
    expect(claim!.answer).toContain("PTDU_Normal does not use the movement");
    expect(PARTICLE_CONSTANTS.spriteOrientation.provenance).toContain(`${fadeInCount} of the ${oriented.length} oriented shipped Spray sprites fade in`);
    expect(claim!.addresses).toEqual(["0x10604c06", "0x10604c62", "0x10606439", "0x106efd60", "0x106f01c2"]);
    expect(orientedFirstFrameAnswer.unresolved).toEqual(["PTDU_UpAndNormal (one shipped Spray emitter) was read in code only. It uses the same difference."]);
  });
});

describe("RW-25 q6 first drawn frame through SpawnParticle, UpdateParticles and the instance writer", () => {
  it.each([["PTDU_Up", DIRECTION_USAGE.up], ["PTDU_UpAndNormal", DIRECTION_USAGE.upAndNormal]])(
    "draws a new Spray %s sprite along the world origin to the actor, and from its second draw along its own movement", (_name, directionUsage) => {
      const actor = orientedSpriteActor(COORDINATE_SYSTEM.spray, directionUsage), emitter = actor.emitters[0]!;
      actor.step(stepSeconds, placedActorPose(capturedActorPose));
      const firstDraw = drawnUpAxes(actor), [firstSlot] = firstDraw.keys();
      expect(firstDraw.size).toBe(1);
      expect(readSlotVector(emitter.columns.oldLocation, firstSlot!)).toEqual(startLocationOffset);
      expect(angleBetween(firstDraw.get(firstSlot!)!, sourceDirectionInWorld(capturedActorPose.location))).toBeLessThan(1e-3);
      const locationAtFirstDraw = readSlotVector(emitter.columns.location, firstSlot!);
      actor.step(stepSeconds, placedActorPose(capturedActorPose));
      const secondDraw = drawnUpAxes(actor);
      const movement = subtractVectors(readSlotVector(emitter.columns.location, firstSlot!), locationAtFirstDraw);
      expect(readSlotVector(emitter.columns.oldLocation, firstSlot!)).toEqual(locationAtFirstDraw);
      expect(angleBetween(secondDraw.get(firstSlot!)!, sourceDirectionInWorld(movement))).toBeLessThan(1e-6);
      expect(angleBetween(movement, turnedByCapturedRotation(startVelocity))).toBeLessThan(float32DirectionBound(locationAtFirstDraw, movement));
      const newbornSlots = [...secondDraw.keys()].filter(slot => slot !== firstSlot);
      expect(newbornSlots.length).toBeGreaterThan(0);
      for (const slot of newbornSlots) expect(angleBetween(secondDraw.get(slot)!, sourceDirectionInWorld(capturedActorPose.location))).toBeLessThan(1e-3);
    });

  it("keeps a Spray PTDU_Normal sprite on its ProjectionNormal from the first draw", () => {
    const actor = orientedSpriteActor(COORDINATE_SYSTEM.spray, DIRECTION_USAGE.normal);
    actor.step(stepSeconds, placedActorPose(capturedActorPose));
    const firstDraw = drawnUpAxes(actor), [firstSlot] = firstDraw.keys();
    actor.step(stepSeconds, placedActorPose(capturedActorPose));
    const secondDraw = drawnUpAxes(actor);
    const upAroundProjectionNormal = sourceDirectionInWorld({ x: 0, y: 1, z: 0 });
    expect(angleBetween(firstDraw.get(firstSlot!)!, upAroundProjectionNormal)).toBeLessThan(1e-6);
    expect(angleBetween(secondDraw.get(firstSlot!)!, upAroundProjectionNormal)).toBeLessThan(1e-6);
  });

  it.each([
    ["Independent", COORDINATE_SYSTEM.independent, startVelocity],
    ["Relative", COORDINATE_SYSTEM.relative, turnedByCapturedRotation(startVelocity)],
  ])("draws a new %s PTDU_Up sprite along age * velocity from the first draw", (_name, coordinateSystem, drawnVelocity) => {
    const actor = orientedSpriteActor(coordinateSystem, DIRECTION_USAGE.up), emitter = actor.emitters[0]!;
    actor.step(stepSeconds, placedActorPose(capturedActorPose));
    const [firstSlot, firstUpAxis] = [...drawnUpAxes(actor)][0]!;
    const location = readSlotVector(emitter.columns.location, firstSlot);
    const displacement = subtractVectors(location, readSlotVector(emitter.columns.oldLocation, firstSlot));
    expect(angleBetween(firstUpAxis, sourceDirectionInWorld(drawnVelocity))).toBeLessThan(float32DirectionBound(location, displacement));
    expect(angleBetween(firstUpAxis, sourceDirectionInWorld(capturedActorPose.location))).toBeGreaterThan(0.5);
  });
});
