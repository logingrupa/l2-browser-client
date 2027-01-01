import { createEmitterSimulation, type EmitterSimulation } from "../../../src/effects/particles/sim/emitterActor";
import { parseEmitterRecord } from "../../../src/effects/particles/sim/emitterRecords";
import { createEmitterRandomStream } from "../../../src/effects/particles/sim/particleEmitter";
import { PARTICLE_FLAG, writeSlotRotator, writeSlotVector } from "../../../src/effects/particles/sim/particleState";
import type { Vector3 } from "../../../src/shared/math/vector3";
import { readSyntheticParticleFixture } from "./particleFixtures";

export const replayParticlesPerEmitter = 4;

const zeroRange = { Min: 0, Max: 0 };
const zeroRangeVector = { X: zeroRange, Y: zeroRange, Z: zeroRange };
const replayEmitterProperties = {
  InitialParticlesPerSecond: 0, ParticlesPerSecond: 0, AutomaticInitialSpawning: false, RespawnDeadParticles: false,
  VelocityLossRange: zeroRangeVector, UseRevolution: false, UseVelocityScale: false, UseSizeScale: false, UseColorScale: false, UseDirectionAs: 0,
  FadeIn: false, FadeOut: false, InitialDelayRange: zeroRange, WarmupTicksPerSecond: 0, RelativeWarmupTime: 0,
};

export interface ReplayEmitterShape {
  readonly cls: "MeshEmitter" | "SpriteEmitter";
  readonly coordinateSystem: number;
  readonly acceleration?: Vector3;
  readonly spinParticles?: boolean;
  readonly maxParticles?: number;
}

export interface ReplayParticleState {
  readonly location: Vector3;
  readonly velocity?: Vector3;
  readonly size?: Vector3;
  readonly startSpin?: Vector3;
  readonly spinRate?: Vector3;
  readonly time?: number;
  readonly maxLifetime?: number;
  readonly storedRotation?: { readonly pitch: number; readonly yaw: number; readonly roll: number };
}

export function replayEmitterSimulation(shape: ReplayEmitterShape): EmitterSimulation {
  const fixture = readSyntheticParticleFixture(shape.cls === "MeshEmitter" ? "synthetic-mesh" : "synthetic-sprite").components[0]!;
  const acceleration = shape.acceleration ?? { x: 0, y: 0, z: 0 };
  return createEmitterSimulation(parseEmitterRecord({ ...fixture, effectiveProperties: { ...fixture.effectiveProperties, ...replayEmitterProperties,
    MaxParticles: shape.maxParticles ?? replayParticlesPerEmitter, CoordinateSystem: shape.coordinateSystem, SpinParticles: shape.spinParticles ?? false, Acceleration: { X: acceleration.x, Y: acceleration.y, Z: acceleration.z } } }),
  createEmitterRandomStream(1, 0, 0));
}

export function placeReplayParticles(emitter: EmitterSimulation, particles: readonly (ReplayParticleState | null)[]): void {
  const { columns } = emitter, counters = emitter.runtime.counters;
  if (particles.length > columns.capacity) throw new Error(`${particles.length} replay particles exceed the ${columns.capacity} slots.`);
  columns.flags.fill(0);
  particles.forEach((particle, slot) => {
    if (particle === null) return;
    writeSlotVector(columns.location, slot, particle.location);
    writeSlotVector(columns.oldLocation, slot, particle.location);
    writeSlotVector(columns.velocity, slot, particle.velocity ?? { x: 0, y: 0, z: 0 });
    writeSlotVector(columns.velocityMultiplier, slot, { x: 1, y: 1, z: 1 });
    writeSlotVector(columns.sprayAcceleration, slot, emitter.record.Acceleration);
    writeSlotVector(columns.size, slot, particle.size ?? { x: 1, y: 1, z: 1 });
    writeSlotVector(columns.startSize, slot, particle.size ?? { x: 1, y: 1, z: 1 });
    writeSlotVector(columns.startSpin, slot, particle.startSpin ?? { x: 0, y: 0, z: 0 });
    writeSlotVector(columns.spinRate, slot, particle.spinRate ?? { x: 0, y: 0, z: 0 });
    writeSlotRotator(columns.storedRotation, slot, particle.storedRotation ?? { pitch: 0, yaw: 0, roll: 0 });
    columns.time[slot] = Math.fround(particle.time ?? 0);
    columns.maxLifetime[slot] = Math.fround(particle.maxLifetime ?? 1e6);
    columns.flags[slot] = PARTICLE_FLAG.active;
  });
  counters.activeSlots = particles.length;
  counters.initialized = true;
  counters.warmedUp = true;
}

export function float32Step(value: number): number {
  const magnitude = Math.abs(Math.fround(value));
  if (magnitude === 0) return 2 ** -149;
  return 2 ** (Math.max(Math.floor(Math.log2(magnitude)), -126) - 23);
}
