import { describe, expect, it } from "vitest";
import { COORDINATE_SYSTEM, PARTICLE_CONSTANTS, VELOCITY_DIRECTION } from "../../src/effects/particles/sim/emitterConstants";
import { placeSpawnedParticle, velocityAlongDirection, type SpawnPlacement } from "../../src/effects/particles/sim/particleSpawn";
import type { Vector3 } from "../../src/shared/math/vector3";
import {
  readEmitterFollowupsRw25Answer, readEmitterFollowupsRw25Births, readEmitterFollowupsRw25ComparedBirths, readEmitterFollowupsRw25ShippedSpray, rw25OwnerPose,
  type Rw25Birth,
} from "./support/emitterFollowupsRw25Fixture";
import { readEmitterCoordsRw22Answer } from "./support/emitterCoordsRw22Fixture";
import { capturedVector, type CapturedTriple } from "./support/reaDeliveryFixture";

const births = readEmitterFollowupsRw25Births();
const spawnAnswer = readEmitterFollowupsRw25Answer("q1.json");
const comparedBirthsAnswer = readEmitterFollowupsRw25Answer("q2.json");
const sprayAccelerationAnswer = readEmitterFollowupsRw25Answer("q5.json");
const zeroVector: Vector3 = { x: 0, y: 0, z: 0 };
const engineDllSha256Prefix = "4dd2f63c";

function radialSpeedUncaptured(): number {
  throw new Error("births.jsonl holds no PTVD_AddRadial birth, so no radial speed is drawn in this replay.");
}

interface ReplayedBirth {
  readonly birth: Rw25Birth;
  readonly placement: SpawnPlacement;
  readonly ageAcceleration: Vector3;
}

function replayBirth(birth: Rw25Birth): ReplayedBirth {
  let ageAcceleration = zeroVector;
  const placement = placeSpawnedParticle({
    coordinateSystem: birth.coordinateSystem, localLocation: capturedVector(birth.locationBeforeSwitch), revolutionCenterOffset: zeroVector, globalOffset: zeroVector,
    acceleration: capturedVector(birth.emitterAcceleration), independentSprayAccel: birth.independentSprayAccel !== 0, owner: rw25OwnerPose(birth), ageSeconds: birth.age,
  }, (handedAgeAcceleration, directionUnit) => {
    ageAcceleration = handedAgeAcceleration;
    return velocityAlongDirection(birth.velocityDirectionFrom, capturedVector(birth.velocityBeforeDirection), directionUnit, radialSpeedUncaptured);
  });
  return { birth, placement, ageAcceleration };
}

const replayedBirths = births.map(replayBirth);

const float32Triple = (vector: Vector3): CapturedTriple => [Math.fround(vector.x), Math.fround(vector.y), Math.fround(vector.z)];
const largestGap = (actual: Vector3, expected: CapturedTriple) =>
  Math.max(Math.abs(Math.fround(actual.x) - expected[0]), Math.abs(Math.fround(actual.y) - expected[1]), Math.abs(Math.fround(actual.z) - expected[2]));
const sameTriple = (actual: Vector3, expected: CapturedTriple) => float32Triple(actual).every((component, axis) => Object.is(component + 0, expected[axis]! + 0));
const keptAcceleration = ({ birth, placement }: ReplayedBirth) =>
  birth.coordinateSystem === COORDINATE_SYSTEM.spray ? placement.sprayAcceleration : capturedVector(birth.emitterAcceleration);
const countBy = (values: readonly (number | string)[]) => values.reduce<Record<string, number>>((counts, value) => ({ ...counts, [value]: (counts[value] ?? 0) + 1 }), {});

describe("SpawnParticle against all 659 births of the RW-25 capture (births.jsonl 467303b9, q1 b0a84bc8 RW25-1, q2 fdcb6cf5 RW25-2, q5 0b10fea2 RW25-5)", () => {
  it("replays every birth, random start points included, with no filter, bit for bit in OldLocation, location, velocity and kept acceleration", () => {
    const misses = replayedBirths.filter(replayed => {
      const { birth, placement } = replayed;
      return !sameTriple(placement.oldLocation, birth.oldLocation) || !sameTriple(placement.oldLocation, birth.locationAtDirection)
        || !sameTriple(placement.location, birth.location) || !sameTriple(placement.velocity, birth.velocity) || !sameTriple(keptAcceleration(replayed), birth.acceleration);
    });
    expect(misses.map(({ birth }) => `${birth.effect} ${birth.emitter} age ${birth.age}`)).toEqual([]);
    expect(countBy(births.map(birth => birth.coordinateSystem))).toEqual({ 0: 76, 1: 306, 4: 277 });
    expect(countBy(births.map(birth => birth.velocityDirectionFrom))).toEqual({ 0: 337, 1: 124, 2: 198 });
    expect(comparedBirthsAnswer.claims[0]!.answer).toContain("all 659 births fit, 306 of them Relative, and none was left out");
    expect(spawnAnswer.claims[0]!.answer).toContain("124 births with option 1 and 198 with option 2");
  });

  it("takes GetVelocityDirectionFrom from the local location for Relative and Spray and from A.Location minus the world location for Independent, so flipping the unit misses every moving birth", () => {
    const directedBirths = replayedBirths.filter(({ birth }) => birth.velocityDirectionFrom !== VELOCITY_DIRECTION.none);
    expect(countBy(directedBirths.map(({ birth }) => birth.coordinateSystem))).toEqual({ 0: 24, 1: 131, 4: 167 });
    for (const { birth } of directedBirths) {
      const flipped = placeSpawnedParticle({
        coordinateSystem: birth.coordinateSystem, localLocation: capturedVector(birth.locationBeforeSwitch), revolutionCenterOffset: zeroVector, globalOffset: zeroVector,
        acceleration: capturedVector(birth.emitterAcceleration), independentSprayAccel: birth.independentSprayAccel !== 0, owner: rw25OwnerPose(birth), ageSeconds: birth.age,
      }, (_ageAcceleration, directionUnit) => velocityAlongDirection(birth.velocityDirectionFrom, capturedVector(birth.velocityBeforeDirection),
        { x: -directionUnit.x, y: -directionUnit.y, z: -directionUnit.z }, radialSpeedUncaptured));
      expect(sameTriple(flipped.velocity, birth.velocity)).toBe(birth.velocity.every(component => component === 0));
    }
  });

  it("hands the start velocity age * Acceleration before the direction, turned back by A.Rotation for Spray with IndependentSprayAccel, which leaves the fixed zero X start speed of the hand-set Steam births", () => {
    const handSetSteam = replayedBirths.filter(({ birth }) => birth.scene === "ice bolt cast, acceleration and direction set by hand" && birth.assetName === "Steam"
      && birth.coordinateSystem === COORDINATE_SYSTEM.spray && birth.velocityDirectionFrom === VELOCITY_DIRECTION.startPositionAndOwner);
    expect(countBy(handSetSteam.map(({ birth }) => birth.independentSprayAccel))).toEqual({ 0: 19, 1: 19 });
    for (const { birth, ageAcceleration } of handSetSteam) {
      expect(birth.emitterAcceleration).toEqual([100, 0, -50]);
      expect(birth.velocityBeforeDirection[0]).toBe(ageAcceleration.x);
    }
    expect(sprayAccelerationAnswer.pseudocode).toContain("V = start velocity + age * particle.Acceleration");
  });

  it("keeps the emitter acceleration with IndependentSprayAccel and the acceleration turned by the birth A.Rotation without it", () => {
    const sprayWithSidewaysAcceleration = replayedBirths.filter(({ birth }) => birth.coordinateSystem === COORDINATE_SYSTEM.spray
      && (birth.emitterAcceleration[0] !== 0 || birth.emitterAcceleration[1] !== 0) && birth.actor.rotation[1] % 16384 !== 0);
    const flagged = sprayWithSidewaysAcceleration.filter(({ birth }) => birth.independentSprayAccel !== 0);
    expect(flagged).toHaveLength(19);
    for (const replayed of flagged) expect(replayed.placement.sprayAcceleration).toEqual(capturedVector(replayed.birth.emitterAcceleration));
    const turned = sprayWithSidewaysAcceleration.filter(({ birth }) => birth.independentSprayAccel === 0);
    expect(turned.length).toBeGreaterThan(19);
    for (const replayed of turned) expect(largestGap(replayed.placement.sprayAcceleration, replayed.birth.emitterAcceleration)).toBeGreaterThan(1);
  });
});

describe("RW-25 answers and the shipped Spray census behind fx.velocity-direction and fx.birth-placement", () => {
  it("cites as Interlude evidence only Engine.dll addresses that RW-22 q1 or RW-25 q1 and q5 read, at least one from RW-25, from the Engine.dll all three hashed", () => {
    const rw25Answers = [spawnAnswer, sprayAccelerationAnswer], rw22Answer = readEmitterCoordsRw22Answer();
    for (const answer of [...rw25Answers, rw22Answer]) {
      expect(Object.entries(answer.inputHashes).find(([path]) => path.endsWith("Engine.dll"))![1].startsWith(engineDllSha256Prefix)).toBe(true);
    }
    const rw25Text = JSON.stringify(rw25Answers).toLowerCase(), rw22Text = JSON.stringify(rw22Answer).toLowerCase();
    for (const row of [PARTICLE_CONSTANTS.velocityDirection, PARTICLE_CONSTANTS.birthPlacement, PARTICLE_CONSTANTS.velocityLoss]) {
      expect(row.status).toBe("corrected-interlude");
      expect(row.provenance).toContain("RW-25");
      const citedAddresses = row.interludeEvidence!.match(/0x10[0-9a-f]{6}/gi)!.map(address => address.toLowerCase());
      expect(citedAddresses.filter(address => !rw25Text.includes(address) && !rw22Text.includes(address))).toEqual([]);
      expect(citedAddresses.some(address => rw25Text.includes(address) && !rw22Text.includes(address))).toBe(true);
    }
  });

  it("keeps the acceleration of all 130 shipped sideways Spray emitters turned by the birth yaw, as the q5 ghost drain smoke (-50, 0, 0) at yaw 8192 gave [-35.36, -35.36, 0], and the 15 flagged vertical ones unturned", () => {
    const shippedSpray = readEmitterFollowupsRw25ShippedSpray();
    const yawedPose = { location: zeroVector, rotation: { pitch: 0, yaw: 8192, roll: 0 }, velocity: zeroVector };
    const keptShippedAcceleration = (acceleration: CapturedTriple, independentSprayAccel: boolean) => placeSpawnedParticle({
      coordinateSystem: COORDINATE_SYSTEM.spray, localLocation: zeroVector, revolutionCenterOffset: zeroVector, globalOffset: zeroVector,
      acceleration: capturedVector(acceleration), independentSprayAccel, owner: yawedPose, ageSeconds: 0,
    }, () => zeroVector).sprayAcceleration;
    expect(shippedSpray.sprayWithSidewaysAcceleration).toHaveLength(130);
    for (const { object, acceleration, independentSprayAccel } of shippedSpray.sprayWithSidewaysAcceleration) {
      expect([object, independentSprayAccel]).toEqual([object, false]);
      expect(largestGap(keptShippedAcceleration(acceleration, independentSprayAccel), acceleration)).toBeGreaterThan(0);
    }
    const ghostDrainSmoke = shippedSpray.sprayWithSidewaysAcceleration.find(({ object }) => object === "lineageeffect.mb_frintessa_ghost_drain.SpriteEmitter159")!;
    const keptGhostDrainSmoke = keptShippedAcceleration(ghostDrainSmoke.acceleration, false);
    expect(float32Triple(keptGhostDrainSmoke).map(component => Math.round(component * 100) / 100)).toEqual([-35.36, -35.36, 0]);
    expect(sprayAccelerationAnswer.claims[0]!.answer).toContain("(-50, 0, 0) at yaw 8192 gave [-35.36, -35.36, 0]");
    expect(shippedSpray.sprayWithIndependentSprayAccel).toHaveLength(15);
    for (const { acceleration } of shippedSpray.sprayWithIndependentSprayAccel) expect(keptShippedAcceleration(acceleration, true)).toEqual(capturedVector(acceleration));
    expect(sprayAccelerationAnswer.unresolved[0]).toContain("tested with yaw");
  });

  it("counts 256 Relative births in the RW-22 capture, of which its spawn check compared only the 78 with a fixed start point", () => {
    const compared = readEmitterFollowupsRw25ComparedBirths();
    const relativeRows = compared.rows.filter(row => row.coordinateSystem === COORDINATE_SYSTEM.relative);
    const relativeBirthsOf = (rows: typeof relativeRows) => rows.reduce((sum, row) => sum + Object.values(row.births).reduce((total, count) => total + count, 0), 0);
    expect([relativeBirthsOf(relativeRows), relativeBirthsOf(relativeRows.filter(row => row.compared))]).toEqual([compared.relativeBirths, compared.relativeCompared]);
    expect([compared.relativeBirths, compared.relativeCompared]).toEqual([256, 78]);
  });
});
