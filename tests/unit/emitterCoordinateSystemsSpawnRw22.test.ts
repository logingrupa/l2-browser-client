import { describe, expect, it } from "vitest";
import { COORDINATE_SYSTEM } from "../../src/effects/particles/sim/emitterConstants";
import { rotateByTransposedAxes } from "../../src/effects/particles/sim/particleRotation";
import { placeSpawnedParticle, type SpawnPlacement, type SpawnPlacementInput } from "../../src/effects/particles/sim/particleSpawn";
import type { OwnerPose } from "../../src/effects/particles/sim/particleState";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { addVectors, scaleVector, subtractVectors, type Vector3 } from "../../src/shared/math/vector3";
import {
  isRw22SpawnEntry, readEmitterCoordsRw22LiveRows, readEmitterCoordsRw22Replay, readEmitterCoordsRw22SpawnChecks, rw22OwnerPose, rw22Rotator, rw22Vector,
  type Rw22EmitterSetup, type Rw22ReplayRow, type Rw22SetupRow, type Rw22SpawnEntry, type Rw22Triple,
} from "./support/emitterCoordsRw22Fixture";

const liveRows = readEmitterCoordsRw22LiveRows();
const spawnChecks = readEmitterCoordsRw22SpawnChecks();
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
  if (allZero(emitter.startLocationRange) && emitter.startLocationShape === 0) return rw22Vector(emitter.startLocationOffset);
  const start = subtractVectors(rw22Vector(entry.particle.start), rw22Vector(emitter.globalOffset478));
  if (!addsActorTravel(entry.coordinateSystem)) return start;
  const pose = spawnEntryPose(entry);
  return subtractVectors(start, addVectors(pose.location, scaleVector(pose.velocity, entry.spawnTime)));
}

function unturnedVelocity(coordinateSystem: number, velocity: Vector3, owner: OwnerPose): Vector3 {
  return coordinateSystem === COORDINATE_SYSTEM.spray ? rotateByTransposedAxes(velocity, rotatorAxes(owner.rotation)) : velocity;
}

function chosenStartVelocity(entry: Rw22SpawnEntry, emitter: Rw22EmitterSetup): Vector3 {
  const unturned = unturnedVelocity(entry.coordinateSystem, rw22Vector(entry.particle.velocity), spawnEntryPose(entry));
  return subtractVectors(unturned, scaleVector(rw22Vector(emitter.acceleration), entry.spawnTime));
}

function placementInput(entry: Rw22SpawnEntry, emitter: Rw22EmitterSetup, owner: OwnerPose): SpawnPlacementInput {
  return {
    coordinateSystem: entry.coordinateSystem, localLocation: localStartLocation(entry, emitter), revolutionCenterOffset: zeroVector,
    globalOffset: rw22Vector(emitter.globalOffset478), acceleration: rw22Vector(emitter.acceleration), independentSprayAccel: emitter.independentSprayAccel !== 0,
    owner, ageSeconds: entry.spawnTime,
  };
}

function largestGap(actual: Vector3, expected: Rw22Triple): number {
  return Math.max(Math.abs(Math.fround(actual.x) - expected[0]), Math.abs(Math.fround(actual.y) - expected[1]), Math.abs(Math.fround(actual.z) - expected[2]));
}

const float32Triple = (vector: Vector3): Rw22Triple => [Math.fround(vector.x), Math.fround(vector.y), Math.fround(vector.z)];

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
    const chosenVelocity = chosenStartVelocity(entry, emitter);
    const placementWithVelocity = (velocity: Vector3) =>
      placeSpawnedParticle(placementInput(entry, emitter, { ...spawnEntryPose(entry), velocity }), () => chosenVelocity);
    return { entry, label: tick.label, placement: placementWithVelocity(spawnEntryPose(entry).velocity), placementWithVelocity };
  });
});

describe("SpawnParticle per coordinate system against the RW-22 live rows (q1 3c1a05e3 RW22-1, SpawnParticle 0x10604190, switch 0x106049d4, Spray block 0x10605096)", () => {
  it("replays all 608 captured births bit for bit in location, OldLocation, revolution centre and StoredRotation, and the velocity turn", () => {
    const countsBySystem: Record<number, number> = {};
    for (const { entry, placement } of replayedSpawns) {
      countsBySystem[entry.coordinateSystem] = (countsBySystem[entry.coordinateSystem] ?? 0) + 1;
      expect(float32Triple(placement.location)).toEqual(entry.particle.location);
      expect(float32Triple(placement.oldLocation)).toEqual(entry.particle.old);
      expect(float32Triple(placement.revolutionCenter)).toEqual(entry.particle.revolutionCenter);
      expect(largestGap(placement.velocity, entry.particle.velocity)).toBeLessThan(1e-5);
      const storesRotation = entry.coordinateSystem === COORDINATE_SYSTEM.relativeRotation || entry.coordinateSystem === COORDINATE_SYSTEM.spray;
      expect(placement.storedRotation).toEqual(storesRotation ? rw22Rotator(entry.particle.storedRotation) : null);
    }
    expect(countsBySystem).toEqual({ 0: 34, 1: 117, 2: 24, 3: 19, 4: 414 });
  });

  it("stays inside every checks.json spawn ceiling, each of which is under the float32 step near 95000", () => {
    for (const check of spawnChecks) {
      const gaps = replayedSpawns.filter(({ entry }) => entry.coordinateSystem === check.coordinateSystem)
        .map(({ entry, placement }) => largestGap(placement.location, entry.particle.location));
      expect(gaps.length).toBeGreaterThanOrEqual(check.particles);
      expect(Math.max(...gaps)).toBeLessThanOrEqual(check.largestGap);
      expect(check.largestGap).toBeLessThan(float32StepNear95000);
    }
  });

  it("moves Independent, RelativeRotation and Spray births ahead by plus age * A.Velocity, which the forced scene tells apart from minus", () => {
    const forcedMovingBirths = replayedSpawns.filter(({ label, entry }) => label === liveRows.forced.label && entry.coordinateSystem !== COORDINATE_SYSTEM.relative
      && entry.coordinateSystem !== COORDINATE_SYSTEM.absolute);
    expect(forcedMovingBirths.map(({ entry }) => entry.coordinateSystem).sort()).toEqual([...Array(19).fill(0), ...Array(19).fill(3), ...Array(26).fill(4)]);
    for (const { entry, placement, placementWithVelocity } of forcedMovingBirths) {
      expect(spawnEntryPose(entry).velocity).toEqual(rw22Vector(liveRows.forced.velocity));
      expect(largestGap(placement.location, entry.particle.location)).toBe(0);
      const reversed = placementWithVelocity(scaleVector(rw22Vector(liveRows.forced.velocity), -1));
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

function velocityFromNextRow(nextRow: Rw22ReplayRow, emitter: string, particle: number, stored: Rw22Triple): Vector3 {
  const nextStored = nextRow.particles.find(row => row[0] === emitter && row[1] === particle);
  if (!nextStored) throw new Error(`Replay tick ${nextRow.tick} does not track ${emitter} particle ${particle}.`);
  return scaleVector(subtractVectors(rw22Vector(nextStored[3]), rw22Vector(stored)), 1 / nextRow.dt);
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
          coordinateSystem, localLocation: rw22Vector(emitter.startLocationOffset), revolutionCenterOffset: zeroVector, globalOffset: rw22Vector(emitter.globalOffset478),
          acceleration: rw22Vector(emitter.acceleration), independentSprayAccel: emitter.independentSprayAccel !== 0, owner, ageSeconds: birth.ageAtEndOfUpdate,
        }, () => unturnedVelocity(coordinateSystem, finalVelocity, owner));
        expect(largestGap(placement.location, birth.stored)).toBeLessThan(float32StepNear95000);
        checkedSystems.push(coordinateSystem);
      }
    });
    expect(checkedSystems.sort()).toEqual([0, 0, 0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4]);
  });
});

describe("IndependentSprayAccel, a rule test on arbitrary non-game inputs", () => {
  it("turns the kept Spray acceleration by A.Rotation unless IndependentSprayAccel is set", () => {
    const owner: OwnerPose = { location: { x: 5, y: -7, z: 2 }, rotation: { pitch: 0, yaw: 16384, roll: 0 }, velocity: zeroVector };
    const input: SpawnPlacementInput = {
      coordinateSystem: COORDINATE_SYSTEM.spray, localLocation: { x: 3, y: 0, z: 0 }, revolutionCenterOffset: zeroVector, globalOffset: zeroVector,
      acceleration: { x: 10, y: 0, z: 0 }, independentSprayAccel: false, owner, ageSeconds: 0,
    };
    const turned = placeSpawnedParticle(input, () => zeroVector).sprayAcceleration;
    expect([turned.x, turned.y, turned.z].map(value => Math.round(value * 1e4) / 1e4)).toEqual([0, 10, 0]);
    expect(placeSpawnedParticle({ ...input, independentSprayAccel: true }, () => zeroVector).sprayAcceleration).toEqual({ x: 10, y: 0, z: 0 });
  });
});
