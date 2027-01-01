import { describe, expect, it } from "vitest";
import { COORDINATE_SYSTEM } from "../../src/effects/particles/sim/emitterConstants";
import { rotateByTransposedAxes } from "../../src/effects/particles/sim/particleRotation";
import { placeSpawnedParticle, type SpawnPlacement, type SpawnPlacementInput } from "../../src/effects/particles/sim/particleSpawn";
import type { OwnerPose } from "../../src/effects/particles/sim/particleState";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { addVectors, scaleVector, subtractVectors, type Vector3 } from "../../src/shared/math/vector3";
import {
  isRw22SpawnEntry, readEmitterCoordsRw22LiveRows, readEmitterCoordsRw22Replay, rw22OwnerPose,
  type Rw22EmitterSetup, type Rw22ReplayRow, type Rw22SetupRow, type Rw22SpawnEntry,
} from "./support/emitterCoordsRw22Fixture";
import { capturedRotator, capturedVector, type CapturedTriple } from "./support/reaDeliveryFixture";

const liveRows = readEmitterCoordsRw22LiveRows();
const zeroVector: Vector3 = { x: 0, y: 0, z: 0 };
const float32StepNear95000 = 2 ** -7;
const trackedParticlesPerEmitter = 4;

function setupOf(label: string, effect: string): Rw22SetupRow {
  const setup = liveRows.setups.find(row => row.label === label && row.setup === effect);
  if (!setup) throw new Error(`live-rows.jsonl has no setup row for ${effect} in "${label}".`);
  return setup;
}

function emitterSetupOf(setup: Rw22SetupRow, emitter: string): Rw22EmitterSetup {
  const emitterSetup = setup.emitters.find(row => row.emitter === emitter);
  if (!emitterSetup) throw new Error(`Setup ${setup.setup} has no emitter ${emitter}.`);
  return emitterSetup;
}

const allZero = (values: readonly number[]) => values.every(value => value === 0);
const addsActorTravel = (coordinateSystem: number) => coordinateSystem === COORDINATE_SYSTEM.independent || coordinateSystem === COORDINATE_SYSTEM.relativeRotation;
const spawnEntryPose = (entry: Rw22SpawnEntry) => rw22OwnerPose(entry.pose);

function localStartLocation(entry: Rw22SpawnEntry, emitter: Rw22EmitterSetup): Vector3 {
  if (allZero(emitter.startLocationRange) && emitter.startLocationShape === 0) return capturedVector(emitter.startLocationOffset);
  const start = subtractVectors(capturedVector(entry.particle.start), capturedVector(emitter.globalOffset478));
  if (!addsActorTravel(entry.coordinateSystem)) return start;
  const pose = spawnEntryPose(entry);
  return subtractVectors(start, addVectors(pose.location, scaleVector(pose.velocity, entry.spawnTime)));
}

function unturnedVelocity(coordinateSystem: number, velocity: Vector3, owner: OwnerPose): Vector3 {
  return coordinateSystem === COORDINATE_SYSTEM.spray ? rotateByTransposedAxes(velocity, rotatorAxes(owner.rotation)) : velocity;
}

function placementInput(entry: Rw22SpawnEntry, emitter: Rw22EmitterSetup, owner: OwnerPose): SpawnPlacementInput {
  return {
    coordinateSystem: entry.coordinateSystem, localLocation: localStartLocation(entry, emitter), revolutionCenterOffset: zeroVector,
    globalOffset: capturedVector(emitter.globalOffset478), acceleration: capturedVector(emitter.acceleration), independentSprayAccel: emitter.independentSprayAccel !== 0,
    owner, ageSeconds: entry.spawnTime,
  };
}

function largestGap(actual: Vector3, expected: CapturedTriple): number {
  return Math.max(Math.abs(Math.fround(actual.x) - expected[0]), Math.abs(Math.fround(actual.y) - expected[1]), Math.abs(Math.fround(actual.z) - expected[2]));
}

const float32Triple = (vector: Vector3): CapturedTriple => [Math.fround(vector.x), Math.fround(vector.y), Math.fround(vector.z)];

interface ReplayedSpawn {
  readonly entry: Rw22SpawnEntry;
  readonly label: string;
  readonly placement: SpawnPlacement;
  readonly placementWithVelocity: (velocity: Vector3) => SpawnPlacement;
}

const replayedSpawns: ReplayedSpawn[] = liveRows.ticks.flatMap(tick => {
  const setup = setupOf(tick.label, tick.tickOf);
  return tick.spawns.filter(isRw22SpawnEntry).map(entry => {
    const emitter = emitterSetupOf(setup, entry.spawn);
    expect(emitter.coordinateSystem).toBe(entry.coordinateSystem);
    expect(emitter.useRotationFrom).toBe(0);
    expect(entry.spawnFlags).toBe(0);
    const chosenVelocity = unturnedVelocity(entry.coordinateSystem, capturedVector(entry.particle.velocity), spawnEntryPose(entry));
    const placementWithVelocity = (velocity: Vector3) =>
      placeSpawnedParticle(placementInput(entry, emitter, { ...spawnEntryPose(entry), velocity }), () => chosenVelocity);
    return { entry, label: tick.label, placement: placementWithVelocity(spawnEntryPose(entry).velocity), placementWithVelocity };
  });
});

describe("SpawnParticle per coordinate system against the RW-22 live rows (q1 3c1a05e3 RW22-1, SpawnParticle 0x10604190, switch 0x106049d4, Spray block 0x10605096)", () => {
  it("replays the revolution centre and StoredRotation of all 608 captured births bit for bit, which the RW-25 births.jsonl replay does not record", () => {
    const countsBySystem: Record<number, number> = {};
    for (const { entry, placement } of replayedSpawns) {
      countsBySystem[entry.coordinateSystem] = (countsBySystem[entry.coordinateSystem] ?? 0) + 1;
      expect(float32Triple(placement.revolutionCenter)).toEqual(entry.particle.revolutionCenter);
      const storesRotation = entry.coordinateSystem === COORDINATE_SYSTEM.relativeRotation || entry.coordinateSystem === COORDINATE_SYSTEM.spray;
      expect(placement.storedRotation).toEqual(storesRotation ? capturedRotator(entry.particle.storedRotation) : null);
    }
    expect(countsBySystem).toEqual({ 0: 34, 1: 117, 2: 24, 3: 19, 4: 414 });
  });

  it("moves Independent, RelativeRotation and Spray births ahead by plus age * A.Velocity, which the forced scene tells apart from minus", () => {
    const forcedMovingBirths = replayedSpawns.filter(({ label, entry }) => label === liveRows.forced.label && entry.coordinateSystem !== COORDINATE_SYSTEM.relative
      && entry.coordinateSystem !== COORDINATE_SYSTEM.absolute);
    expect(forcedMovingBirths.map(({ entry }) => entry.coordinateSystem).sort()).toEqual([...Array(19).fill(0), ...Array(19).fill(3), ...Array(26).fill(4)]);
    for (const { entry, placement, placementWithVelocity } of forcedMovingBirths) {
      expect(spawnEntryPose(entry).velocity).toEqual(capturedVector(liveRows.forced.velocity));
      expect(largestGap(placement.location, entry.particle.location)).toBe(0);
      const reversed = placementWithVelocity(scaleVector(capturedVector(liveRows.forced.velocity), -1));
      expect(largestGap(reversed.location, entry.particle.location)).toBeGreaterThan(2 * entry.spawnTime * 100 - float32StepNear95000);
    }
  });

  it("adds no actor location to Relative and Absolute births, so the forced Absolute births sit at the world origin plus their offset", () => {
    const originBirths = replayedSpawns.filter(({ entry }) => entry.coordinateSystem === COORDINATE_SYSTEM.absolute);
    for (const { entry, placement } of originBirths) {
      expect(Math.hypot(...entry.particle.location)).toBeLessThan(25);
      expect(float32Triple(placement.location)).toEqual(entry.particle.location);
    }
    expect(originBirths).toHaveLength(24);
  });
});

function velocityFromNextRow(nextRow: Rw22ReplayRow, emitter: string, particle: number, stored: CapturedTriple): Vector3 {
  const nextStored = nextRow.particles.find(row => row[0] === emitter && row[1] === particle);
  if (!nextStored) throw new Error(`Replay tick ${nextRow.tick} does not track ${emitter} particle ${particle}.`);
  return scaleVector(subtractVectors(capturedVector(nextStored[3]), capturedVector(stored)), 1 / nextRow.dt);
}

describe("SpawnParticle against replay-systems-set-by-hand.json (CoordinateSystem 4, 0, 2, 1, 3, 4, 1 and actor Velocity 100, 0, 0 written by hand)", () => {
  it("places each of the first four births per emitter within one float32 step of the stored location, with the start velocity recovered from the next row", () => {
    const replay = readEmitterCoordsRw22Replay("replay-systems-set-by-hand.json");
    const setup = setupOf(liveRows.forced.label, liveRows.forced.forced);
    expect(replay.emitters.map(emitter => emitter.coordinateSystem)).toEqual(liveRows.forced.systems);
    const checkedSystems: number[] = [];
    replay.rows.forEach((row, rowIndex) => {
      for (const birth of row.births.filter(tracked => tracked.particle <= trackedParticlesPerEmitter)) {
        const emitter = emitterSetupOf(setup, birth.order), coordinateSystem = emitter.coordinateSystem;
        const owner = rw22OwnerPose(row.actorAtUpdate, liveRows.forced.velocity);
        const finalVelocity = allZero(emitter.startVelocityRange) ? zeroVector : velocityFromNextRow(replay.rows[rowIndex + 1]!, birth.order, birth.particle, birth.stored);
        const placement = placeSpawnedParticle({
          coordinateSystem, localLocation: capturedVector(emitter.startLocationOffset), revolutionCenterOffset: zeroVector, globalOffset: capturedVector(emitter.globalOffset478),
          acceleration: capturedVector(emitter.acceleration), independentSprayAccel: emitter.independentSprayAccel !== 0, owner, ageSeconds: birth.ageAtEndOfUpdate,
        }, () => unturnedVelocity(coordinateSystem, finalVelocity, owner));
        expect(largestGap(placement.location, birth.stored)).toBeLessThan(float32StepNear95000);
        checkedSystems.push(coordinateSystem);
      }
    });
    expect(checkedSystems.sort()).toEqual([0, 0, 0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4]);
  });
});

