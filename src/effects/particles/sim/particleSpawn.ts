import { cosineOfRadiansFromTable, rotatorAxes, sineOfRadiansFromTable } from "../../../shared/math/rotator";
import {
  addVectors, float32Difference, float32SafeNormal, float32Scaled, float32Sum, float32Vector, scaleVector, type Vector3,
} from "../../../shared/math/vector3";
import { randomRange, randomUnitVector, type RandomStream } from "../../../shared/random";
import { COORDINATE_SYSTEM, PARTICLE_CONSTANTS, ROTATION_SOURCE, START_LOCATION_SHAPE, VELOCITY_DIRECTION } from "./emitterConstants";
import type { FloatRange, ParticleEmitterRecord, RangeVector, Rotator } from "./emitterRecords";
import { rotateByAxes, rotateByRotators, rotateByTransposedAxes } from "./particleRotation";
import {
  PARTICLE_FLAG, readSlotVector, writeSlotColor, writeSlotRotator, writeSlotVector, type EmitterRuntime, type EmitterStepContext, type OwnerPose,
} from "./particleState";

const spinUnitsPerTurn = PARTICLE_CONSTANTS.spinUnitsPerTurn.runtimeDefault;
const respawnPassLimit = PARTICLE_CONSTANTS.respawnLoopGuard.runtimeDefault;
const safeNormalSquareSumMinimum = PARTICLE_CONSTANTS.spriteOrientation.runtimeDefault.coreSquaredLengthCutoff;
const zeroVector: Vector3 = { x: 0, y: 0, z: 0 };
const unitVector: Vector3 = { x: 1, y: 1, z: 1 };

export function drawRange(stream: RandomStream, range: FloatRange): number {
  return randomRange(range.min, range.max, stream.nextUnit());
}

export function rangeCenter(range: FloatRange): number {
  return Math.fround((Math.fround(range.max) + Math.fround(range.min)) * 0.5);
}

export function drawRangeVector(stream: RandomStream, range: RangeVector): Vector3 {
  const x = drawRange(stream, range.x), y = drawRange(stream, range.y), z = drawRange(stream, range.z);
  return { x, y, z };
}

function multiplyComponents(left: Vector3, right: Vector3): Vector3 {
  return { x: left.x * right.x, y: left.y * right.y, z: left.z * right.z };
}

export function siblingRuntime(context: EmitterStepContext, emitterIndex: number): EmitterRuntime | null {
  if (emitterIndex < 0 || context.siblings.length === 0) return null;
  return context.siblings[Math.min(emitterIndex, context.siblings.length - 1)]!;
}

function degreesToFloat32Radians(degrees: number): number {
  return Math.fround(Math.fround(degrees) * Math.PI / 180);
}

function polarStartOffset(stream: RandomStream, polarRange: RangeVector): Vector3 {
  const polar = drawRangeVector(stream, polarRange);
  const azimuth = degreesToFloat32Radians(polar.x), inclination = degreesToFloat32Radians(polar.y), radius = Math.fround(polar.z);
  const inclinationSine = sineOfRadiansFromTable(inclination);
  return {
    x: Math.fround(inclinationSine * (cosineOfRadiansFromTable(azimuth) * radius)),
    y: Math.fround(inclinationSine * (sineOfRadiansFromTable(azimuth) * radius)),
    z: Math.fround(cosineOfRadiansFromTable(inclination) * radius),
  };
}

function spawnLocationShape(runtime: EmitterRuntime): Vector3 {
  const { record, stream } = runtime, shape = record.StartLocationShape;
  const everyShape = shape === START_LOCATION_SHAPE.all;
  let location = record.StartLocationOffset;
  if (everyShape || shape === START_LOCATION_SHAPE.box) location = addVectors(location, drawRangeVector(stream, record.StartLocationRange));
  if (everyShape || shape === START_LOCATION_SHAPE.sphere) {
    const direction = randomUnitVector(stream);
    location = addVectors(location, scaleVector(direction, drawRange(stream, record.SphereRadiusRange)));
  }
  if (everyShape || shape === START_LOCATION_SHAPE.polar) location = addVectors(location, polarStartOffset(stream, record.StartLocationPolarRange));
  return location;
}

export function velocityAlongDirection(mode: number, velocity: Vector3, directionUnit: Vector3, drawRadialSpeed: () => number): Vector3 {
  if (mode === VELOCITY_DIRECTION.none) return velocity;
  if (mode === VELOCITY_DIRECTION.startPositionAndOwner) return float32Vector(multiplyComponents(scaleVector(velocity, -1), directionUnit));
  if (mode === VELOCITY_DIRECTION.ownerAndStartPosition) return float32Vector(multiplyComponents(velocity, directionUnit));
  return float32Sum(velocity, float32Scaled(directionUnit, Math.fround(drawRadialSpeed())));
}

export interface SpawnPlacementInput {
  readonly coordinateSystem: number;
  readonly localLocation: Vector3;
  readonly revolutionCenterOffset: Vector3;
  readonly globalOffset: Vector3;
  readonly acceleration: Vector3;
  readonly independentSprayAccel: boolean;
  readonly owner: OwnerPose;
  readonly ageSeconds: number;
}

export interface SpawnPlacement {
  readonly location: Vector3;
  readonly oldLocation: Vector3;
  readonly revolutionCenter: Vector3;
  readonly velocity: Vector3;
  readonly sprayAcceleration: Vector3;
  readonly storedRotation: Rotator | null;
}

type StartVelocityChooser = (ageAcceleration: Vector3, velocityDirectionUnit: Vector3) => Vector3;

function velocityDirectionUnit(coordinateSystem: number, locationAtDirection: Vector3, owner: OwnerPose): Vector3 {
  const readsLocalLocation = coordinateSystem === COORDINATE_SYSTEM.relative || coordinateSystem === COORDINATE_SYSTEM.spray;
  return float32SafeNormal(readsLocalLocation ? locationAtDirection : float32Difference(owner.location, locationAtDirection), safeNormalSquareSumMinimum);
}

export function placeSpawnedParticle(input: SpawnPlacementInput, chooseStartVelocity: StartVelocityChooser): SpawnPlacement {
  const { coordinateSystem, owner, ageSeconds } = input;
  const spray = coordinateSystem === COORDINATE_SYSTEM.spray;
  const addsOwnerTravel = coordinateSystem === COORDINATE_SYSTEM.independent || coordinateSystem === COORDINATE_SYSTEM.relativeRotation;
  const ownerTravel = float32Sum(owner.location, float32Scaled(owner.velocity, ageSeconds));
  const revolutionCenter = addsOwnerTravel || spray ? float32Sum(input.revolutionCenterOffset, owner.location) : input.revolutionCenterOffset;
  const storedRotation = coordinateSystem === COORDINATE_SYSTEM.relativeRotation || spray ? owner.rotation : null;
  const ownerRelativeLocation = float32Sum(input.localLocation, input.globalOffset);
  const locationAtDirection = addsOwnerTravel ? float32Sum(float32Sum(input.localLocation, ownerTravel), input.globalOffset) : ownerRelativeLocation;
  const actorAxes = rotatorAxes(owner.rotation);
  const unturnedSprayAcceleration = spray && input.independentSprayAccel;
  const birthAcceleration = unturnedSprayAcceleration ? float32Vector(rotateByTransposedAxes(input.acceleration, actorAxes)) : input.acceleration;
  let velocity = float32Vector(chooseStartVelocity(float32Scaled(birthAcceleration, ageSeconds), velocityDirectionUnit(coordinateSystem, locationAtDirection, owner)));
  let location = locationAtDirection, sprayAcceleration = zeroVector;
  if (spray) {
    location = float32Sum(float32Vector(rotateByAxes(location, actorAxes)), ownerTravel);
    velocity = float32Vector(rotateByAxes(velocity, actorAxes));
    sprayAcceleration = unturnedSprayAcceleration ? input.acceleration : float32Vector(rotateByAxes(input.acceleration, actorAxes));
  }
  return { location: float32Sum(location, float32Scaled(velocity, ageSeconds)), oldLocation: locationAtDirection, revolutionCenter, velocity, sprayAcceleration, storedRotation };
}

function chooseRecordStartVelocity(runtime: EmitterRuntime, context: EmitterStepContext, drawnVelocity: Vector3, ageAcceleration: Vector3, directionUnit: Vector3): Vector3 {
  const { record, stream, counters } = runtime;
  const turnedVelocity = float32Vector(rotateFromSource(record, context, float32Sum(drawnVelocity, ageAcceleration)));
  let velocity = velocityAlongDirection(record.GetVelocityDirectionFrom, turnedVelocity, directionUnit, () => drawRange(stream, record.StartVelocityRadialRange));
  const velocitySibling = siblingRuntime(context, record.AddVelocityFromOtherEmitter);
  if (velocitySibling && velocitySibling.counters.activeSlots > 0) {
    const siblingVelocity = readSlotVector(velocitySibling.columns.velocity, counters.otherEmitterCursor % velocitySibling.counters.activeSlots);
    velocity = float32Sum(velocity, float32Vector(multiplyComponents(float32Vector(drawRangeVector(stream, record.AddVelocityMultiplierRange)), siblingVelocity)));
  }
  return velocity;
}

function rotateFromSource(record: ParticleEmitterRecord, context: EmitterStepContext, vector: Vector3): Vector3 {
  if (record.UseRotationFrom === ROTATION_SOURCE.actor) return rotateByRotators(vector, context.owner.rotation, record.RotationOffset);
  return record.UseRotationFrom === ROTATION_SOURCE.offset ? rotateByAxes(vector, rotatorAxes(record.RotationOffset)) : vector;
}

function spawnParticleOnce(runtime: EmitterRuntime, slot: number, ageSeconds: number, context: EmitterStepContext): void {
  const { record, stream, columns, counters } = runtime;
  const drawnVelocity = drawRangeVector(stream, record.StartVelocityRange);
  let localLocation = spawnLocationShape(runtime);
  counters.otherEmitterCursor += 1;
  const locationSibling = siblingRuntime(context, record.AddLocationFromOtherEmitter);
  if (locationSibling && locationSibling.counters.activeSlots > 0) {
    localLocation = addVectors(localLocation, readSlotVector(locationSibling.columns.location, counters.otherEmitterCursor % locationSibling.counters.activeSlots));
  }
  localLocation = float32Vector(rotateFromSource(record, context, localLocation));
  const revolutionCenterOffset = drawRangeVector(stream, record.RevolutionCenterOffsetRange), revolutionRate = drawRangeVector(stream, record.RevolutionsPerSecondRange);
  const colorMultiplier = drawRangeVector(stream, record.ColorMultiplierRange);
  const maxLifetime = drawRange(stream, record.LifetimeRange);
  const time = ageSeconds + drawRange(stream, record.InitialTimeRange);
  const mass = drawRange(stream, record.StartMassRange);
  const drawnStartSize = drawRangeVector(stream, record.StartSizeRange);
  const startSize = runtime.uniformSize ? { x: drawnStartSize.x, y: drawnStartSize.x, z: drawnStartSize.x } : drawnStartSize;
  const placement = placeSpawnedParticle({
    coordinateSystem: record.CoordinateSystem, localLocation, revolutionCenterOffset, globalOffset: context.globalOffset,
    acceleration: record.Acceleration, independentSprayAccel: record.IndependentSprayAccel, owner: context.owner, ageSeconds,
  }, (ageAcceleration, directionUnit) => chooseRecordStartVelocity(runtime, context, drawnVelocity, ageAcceleration, directionUnit));
  const startSpin = drawRangeVector(stream, record.StartSpinRange), drawnSpinRate = drawRangeVector(stream, record.SpinsPerSecondRange);
  const spinSign = (clockwiseChance: number) => clockwiseChance > stream.nextUnit() ? -1 : 1;
  const spinSignX = spinSign(record.SpinCCWorCW.x), spinSignY = spinSign(record.SpinCCWorCW.y), spinSignZ = spinSign(record.SpinCCWorCW.z);
  const spinRate = { x: drawnSpinRate.x * spinSignX, y: drawnSpinRate.y * spinSignY, z: drawnSpinRate.z * spinSignZ };
  const cellCount = record.TextureUSubdivisions * record.TextureVSubdivisions;
  const subdivision = !record.UseRandomSubdivision ? -1 : record.SubdivisionEnd !== 0
    ? Math.trunc(record.SubdivisionStart + (record.SubdivisionEnd - record.SubdivisionStart) * stream.nextUnit())
    : Math.trunc(stream.nextUnit() * cellCount);
  writeSlotVector(columns.location, slot, placement.location);
  writeSlotVector(columns.oldLocation, slot, placement.oldLocation);
  writeSlotVector(columns.revolutionCenter, slot, placement.revolutionCenter);
  if (placement.storedRotation) writeSlotRotator(columns.storedRotation, slot, placement.storedRotation);
  writeSlotVector(columns.velocity, slot, placement.velocity);
  writeSlotVector(columns.sprayAcceleration, slot, placement.sprayAcceleration);
  writeSlotVector(columns.velocityMultiplier, slot, unitVector);
  writeSlotVector(columns.revolutionMultiplier, slot, unitVector);
  writeSlotVector(columns.revolutionRate, slot, revolutionRate);
  writeSlotVector(columns.colorMultiplier, slot, colorMultiplier);
  writeSlotVector(columns.startSize, slot, startSize);
  writeSlotVector(columns.size, slot, startSize);
  writeSlotVector(columns.startSpin, slot, scaleVector(startSpin, spinUnitsPerTurn));
  writeSlotVector(columns.spinRate, slot, scaleVector(spinRate, spinUnitsPerTurn));
  writeSlotColor(columns, slot, [1, 1, 1, 1]);
  columns.maxLifetime[slot] = Math.fround(maxLifetime);
  columns.time[slot] = Math.fround(time);
  columns.mass[slot] = Math.fround(mass !== 0 ? 1 / mass : 0);
  columns.subdivision[slot] = subdivision;
  columns.flags[slot] = PARTICLE_FLAG.active | PARTICLE_FLAG.justSpawned;
}

function spawnRefused(record: ParticleEmitterRecord, killPending: boolean): boolean {
  return record.MaxParticles === 0 || killPending || Math.fround(record.LifetimeRange.max) <= 0;
}

export function spawnParticle(runtime: EmitterRuntime, slot: number, ageSeconds: number, context: EmitterStepContext): boolean {
  const { record, columns, counters } = runtime;
  if (spawnRefused(record, counters.killPending)) return false;
  let spawnAgeSeconds = ageSeconds;
  for (let pass = 0; ; pass += 1) {
    if (pass >= respawnPassLimit) throw new Error(`Emitter ${record.object}: a spawn stayed past MaxLifetime after ${respawnPassLimit} respawn passes.`);
    spawnParticleOnce(runtime, slot, spawnAgeSeconds, context);
    const time = columns.time[slot]!, maxLifetime = columns.maxLifetime[slot]!;
    if (!(maxLifetime > 0 && time > maxLifetime)) break;
    spawnAgeSeconds = time % maxLifetime;
  }
  counters.dead = false;
  runtime.classOverrides?.afterSpawnParticle(runtime);
  return true;
}
