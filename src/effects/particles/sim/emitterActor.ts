import type { Vector3 } from "../../../shared/math/vector3";
import { createRandomStream, deriveStreamSeed, type RandomStream } from "../../../shared/random";
import { EmitterRecordError, type EmitterActorRecord, type ParticleEmitterRecord, type Rotator } from "./emitterRecords";
import { createMeshEmitterSimulation, type MeshEmitterSimulation } from "./meshEmitter";
import { createEmitterRandomStream, type EmitterStepOutcome, type UnportedEmitterFeature } from "./particleEmitter";
import { IDENTITY_ROTATOR } from "./particleRotation";
import { drawRange, drawRangeVector } from "./particleSpawn";
import type { EmitterStepContext, OwnerPose } from "./particleState";
import { createRibbonEmitterSimulation, type RibbonEmitterSimulation } from "./ribbonEmitter";
import { createSpriteEmitterSimulation, type SpriteEmitterSimulation } from "./spriteEmitter";

export type EmitterSimulation = SpriteEmitterSimulation | MeshEmitterSimulation | RibbonEmitterSimulation;
export type ActorStepOutcome = "running" | "destroyed";

export interface EmitterFeatureGap extends UnportedEmitterFeature {
  readonly emitter: string;
}

export interface EmitterActorSimulationInput {
  readonly actor: EmitterActorRecord;
  readonly emitters: readonly ParticleEmitterRecord[];
  readonly sessionSeed: number;
  readonly effectSerial: number;
}

export interface EmitterActorSimulation {
  readonly record: EmitterActorRecord;
  readonly emitters: readonly EmitterSimulation[];
  readonly destroyed: boolean;
  readonly globalOffset: Vector3;
  actorRotation(placementRotation: Rotator): Rotator;
  readonly lastEmitterOutcomes: readonly EmitterStepOutcome[];
  readonly featureGaps: readonly EmitterFeatureGap[];
  readonly unresolvedFields: readonly string[];
  step(stepSeconds: number, placement: OwnerPose): ActorStepOutcome;
  replaceActorRecord(next: EmitterActorRecord, unresolvedField: string | null): void;
}

export function createEmitterSimulation(record: ParticleEmitterRecord, stream: RandomStream): EmitterSimulation {
  switch (record.emitterClass) {
    case "Engine.SpriteEmitter": return createSpriteEmitterSimulation(record, stream);
    case "Engine.MeshEmitter": return createMeshEmitterSimulation(record, stream);
    case "Engine.RibbonEmitter": return createRibbonEmitterSimulation(record, stream);
  }
}

function requireEmitterOrder(actor: EmitterActorRecord, emitters: readonly ParticleEmitterRecord[]): void {
  const expectedObjects = actor.Emitters.map(symbol => `${actor.object}.${symbol}`);
  const receivedObjects = emitters.map(emitter => emitter.object);
  if (expectedObjects.length !== receivedObjects.length || expectedObjects.some((object, index) => object !== receivedObjects[index])) {
    throw new EmitterRecordError(actor.object, `Emitters ${expectedObjects.join(", ")} differ from the given records ${receivedObjects.join(", ")}.`);
  }
}

function listUnresolvedFields(actor: EmitterActorRecord, emitters: readonly ParticleEmitterRecord[]): string[] {
  const unresolved: string[] = [];
  const drawsMeshParticles = emitters.some(emitter => emitter.emitterClass === "Engine.MeshEmitter");
  if (actor.AutoReplay) unresolved.push("AutoReplay");
  if (actor.VisibleLimit.max > 0) unresolved.push("VisibleLimit");
  if (actor.DrawScale3D.x !== 1 || actor.DrawScale3D.y !== 1 || actor.DrawScale3D.z !== 1) unresolved.push("DrawScale3D");
  if (actor.bRotEmitter) unresolved.push("bRotEmitter=per-fixed-step");
  if (drawsMeshParticles && (actor.PrePivot.x !== 0 || actor.PrePivot.y !== 0 || actor.PrePivot.z !== 0)) unresolved.push("PrePivot");
  return unresolved;
}

function rotationStep(rotationPerSecond: Rotator, scaledStepSeconds: number): Rotator {
  const stepSeconds = Math.fround(scaledStepSeconds);
  const stepUnits = (unitsPerSecond: number) => Math.trunc(Math.fround(unitsPerSecond * stepSeconds));
  return { pitch: stepUnits(rotationPerSecond.pitch), yaw: stepUnits(rotationPerSecond.yaw), roll: stepUnits(rotationPerSecond.roll) };
}

function addRotators(left: Rotator, right: Rotator): Rotator {
  return { pitch: left.pitch + right.pitch, yaw: left.yaw + right.yaw, roll: left.roll + right.roll };
}

export function createEmitterActorSimulation(input: EmitterActorSimulationInput): EmitterActorSimulation {
  const { sessionSeed, effectSerial } = input;
  let actor = input.actor;
  requireEmitterOrder(actor, input.emitters);
  const actorStream = createRandomStream(deriveStreamSeed(sessionSeed, "emitter", [effectSerial, "actor"]));
  const emitters = input.emitters.map((record, ordinal) => createEmitterSimulation(record, createEmitterRandomStream(sessionSeed, effectSerial, ordinal)));
  const siblings = emitters.map(emitter => emitter.runtime);
  let initialized = false, destroyed = false, resetTimerSeconds = 0, lifeSpanElapsedSeconds = 0;
  let globalOffset: Vector3 = { x: 0, y: 0, z: 0 }, emitterRotation: Rotator = IDENTITY_ROTATOR;
  let lastEmitterOutcomes: EmitterStepOutcome[] = [];
  const drawGlobalOffsetAndResetTimer = () => {
    globalOffset = drawRangeVector(actorStream, actor.GlobalOffsetRange);
    resetTimerSeconds = drawRange(actorStream, actor.TimeTillResetRange);
  };
  const unresolvedFields = listUnresolvedFields(actor, input.emitters);
  return {
    get record() { return actor; },
    emitters,
    get destroyed() { return destroyed; },
    get globalOffset() { return globalOffset; },
    actorRotation: placementRotation => addRotators(placementRotation, emitterRotation),
    get lastEmitterOutcomes() { return lastEmitterOutcomes; },
    featureGaps: emitters.flatMap(emitter => emitter.unportedFeatures.map(feature => ({ ...feature, emitter: emitter.record.object }))),
    unresolvedFields,
    replaceActorRecord(next, unresolvedField) {
      actor = next;
      if (unresolvedField !== null && !unresolvedFields.includes(unresolvedField)) unresolvedFields.push(unresolvedField);
    },
    step(stepSeconds, placement) {
      if (destroyed) return "destroyed";
      const scaledStepSeconds = stepSeconds * actor.SpeedRate;
      if (!initialized) { drawGlobalOffsetAndResetTimer(); initialized = true; }
      if (actor.bRotEmitter) emitterRotation = addRotators(emitterRotation, rotationStep(actor.RotPerSecond, scaledStepSeconds));
      const context: EmitterStepContext = {
        owner: { location: placement.location, rotation: addRotators(placement.rotation, emitterRotation), velocity: placement.velocity }, globalOffset,
        actorAutoReset: actor.AutoReset, actorAutoDestroy: actor.AutoDestroy, siblings,
      };
      lastEmitterOutcomes = emitters.map(emitter => emitter.step(scaledStepSeconds, context));
      const anyRunning = lastEmitterOutcomes.includes("running"), anyDelayed = lastEmitterOutcomes.includes("delayed");
      const anyEnabled = lastEmitterOutcomes.some(outcome => outcome !== "disabled");
      if (actor.AutoDestroy && emitters.length > 0 && !anyRunning && anyEnabled && !anyDelayed && !actor.bNoDelete && !actor.bStatic) destroyed = true;
      else if (!anyRunning && actor.AutoReset && !actor.AutoDestroy) {
        resetTimerSeconds -= scaledStepSeconds;
        if (resetTimerSeconds <= 0) {
          drawGlobalOffsetAndResetTimer();
          emitters.forEach(emitter => emitter.reset());
        }
      }
      lifeSpanElapsedSeconds += stepSeconds;
      if (actor.LifeSpan > 0 && lifeSpanElapsedSeconds >= actor.LifeSpan) destroyed = true;
      return destroyed ? "destroyed" : "running";
    },
  };
}
