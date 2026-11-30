import { effectObject, type EffectManifest } from "./nativeEffectComponents";
import type { SkillEffectPlacement } from "./skillEffectPlacements";

export type SkillDispatchStage = "init" | "shot";

export interface SkillAdjustLifeGate {
  readonly emitterNonNull: boolean;
  readonly actorIsPawn: boolean;
  readonly spawnSecondActorArgumentNonNull: boolean;
  readonly casterMagicAniStatus: number;
}

export interface SkillDispatchAttachFixture {
  readonly mesh: string;
  readonly boneName: string;
  readonly boneIndex: number;
  readonly noneFallbackBoneName: string;
}

export interface SkillInitDispatchPlacement {
  readonly stage: "init";
  readonly attachFixture: SkillDispatchAttachFixture;
  readonly attachNoneNameFallbackBoneIndex: number;
  readonly lifeSpanDestroyThresholdSeconds: number;
  readonly particleLifetimeOffsetSeconds: number;
  readonly adjustLifeGate: SkillAdjustLifeGate | null;
  readonly cleanupOnFinalize: string;
  readonly normalCastEndCleanup: string | null;
  readonly sizeScaleArg4: number | null;
  readonly effectActorEnrollment: boolean | null;
  readonly gaps: Readonly<Record<string, string>>;
}

export interface SkillShotDispatchPlacement {
  readonly stage: "shot";
  readonly requiresPendingNotify: number;
  readonly branches: readonly string[];
  readonly effectActorEnrollment: boolean | null;
  readonly gaps: Readonly<Record<string, string>>;
}

type SkillDispatchPlacement = SkillInitDispatchPlacement | SkillShotDispatchPlacement;

export type SkillDispatchActorPlacement =
  | { readonly status: "placed"; readonly actorObject: string; readonly placement: SkillDispatchPlacement }
  | { readonly status: "unplaced"; readonly actorObject: string; readonly stage: string; readonly reason: string };

export const finalizeDropsReferenceCleanup = "drop-reference-init-ends-by-own-lifespan";
export const supersededFinalizeDestroyCleanup = "destroy-bone-attached";
export const normalCastEndReleasesReferences = "clear-references-without-destroy-emitters-end-by-lifespan-or-auto-destroy";
const primaryTargetBranch = "primary-target";
const sizeScaleGateRule = "arg4-nonzero-and-radius-over-11";

const implementedRulesOfStage: Readonly<Record<SkillDispatchStage, Readonly<Record<string, unknown>>>> = {
  init: {
    spawnLocationSource: "caster.Location", authoredLocationApplied: false, attachBone: "caster.RightHandBone", attachMode: 0,
    attachLookupFailureFallback: null, attachTransformRule: "bone-origin-plus-bone-rotation-times-relative", relativeLocation: [0, 0, 0],
    relativeRotation: [0, 0, 0], childDrawScaleApplied: false, rotationSource: "bone-ortho-rotation-per-frame", rotEmitter: false,
    rotPerSecond: [0, 0, 0], lifeSpanSource: "shot-time", lifeSpanCountdownRule: "f32-subtract-unscaled-dt",
    particleLifetimeRule: "f32-shot-time-plus-offset", fadeOutStartRule: null, drawScaleAppliedToParticles: false, sizeScaleGateRule,
    sizeScaleExtraFactor: null, particleDtScaledBySpeedRate: true, actorDtScaledBySpeedRate: false, autoReplayAtRuntime: false,
  },
  shot: {
    locationRule: "target-minus-rotator-forward-times-half-radius", rotationRule: "rotation-of-target-minus-caster",
    forwardFromIntegerRotator: true, targetLocationIsCylinderCentre: true, attach: null, sizeScaleApplied: false,
    drawScaleAppliedToParticles: false, sizeScaleGateRule, sizeScaleExtraFactor: null, particleDtScaledBySpeedRate: true,
    actorDtScaledBySpeedRate: false, autoReplayAtRuntime: false,
  },
};

function requirePlacement(condition: unknown, field: string): asserts condition {
  if (!condition) throw new Error(`Skill dispatch placement: ${field} is malformed in the effect manifest.`);
}

function finiteNumber(block: Record<string, unknown>, field: string): number {
  const value = block[field];
  requirePlacement(typeof value === "number" && Number.isFinite(value), field);
  return value;
}

function nonNegativeInteger(block: Record<string, unknown>, field: string): number {
  const value = finiteNumber(block, field);
  requirePlacement(Number.isSafeInteger(value) && value >= 0, field);
  return value;
}

function text(block: Record<string, unknown>, field: string): string {
  const value = block[field];
  requirePlacement(typeof value === "string" && value.length > 0, field);
  return value;
}

function booleanField(block: Record<string, unknown>, field: string): boolean {
  const value = block[field];
  requirePlacement(typeof value === "boolean", field);
  return value;
}

function placementGaps(block: Record<string, unknown>): Readonly<Record<string, string>> {
  const gaps = block.gaps ?? {};
  requirePlacement(effectObject(gaps) && Object.values(gaps).every(reason => typeof reason === "string" && reason.length > 0), "gaps");
  return gaps as Readonly<Record<string, string>>;
}

function adjustLifeGateOf(value: unknown): SkillAdjustLifeGate | null {
  if (value === null) return null;
  requirePlacement(effectObject(value), "adjustLifeGate");
  return { emitterNonNull: booleanField(value, "emitterNonNull"), actorIsPawn: booleanField(value, "actorIsPawn"),
    spawnSecondActorArgumentNonNull: booleanField(value, "spawnSecondActorArgumentNonNull"),
    casterMagicAniStatus: nonNegativeInteger(value, "casterMagicAniStatus") };
}

function attachFixtureOf(value: unknown): SkillDispatchAttachFixture {
  requirePlacement(effectObject(value), "attachFixture");
  return { mesh: text(value, "mesh"), boneName: text(value, "boneName"), boneIndex: nonNegativeInteger(value, "boneIndex"),
    noneFallbackBoneName: text(value, "noneFallbackBoneName") };
}

interface SkillDispatchObservation {
  readonly placement: Record<string, unknown>;
  readonly effectActorEnrollment: boolean | null | "unsupported";
}

const enrollingSpawnFlag = 1, notEnrollingSpawnFlag = 0;

function effectActorEnrollmentOf(spawnArgs: unknown): SkillDispatchObservation["effectActorEnrollment"] {
  if (spawnArgs === undefined) return null;
  requirePlacement(Array.isArray(spawnArgs) && spawnArgs.length > 0, "spawnArgs");
  const finalSpawnFlag: unknown = spawnArgs[spawnArgs.length - 1];
  if (finalSpawnFlag === enrollingSpawnFlag) return true;
  return finalSpawnFlag === notEnrollingSpawnFlag ? false : "unsupported";
}

function initPlacementOf(block: Record<string, unknown>, effectActorEnrollment: boolean | null): SkillInitDispatchPlacement | string {
  const cleanupOnFinalize = text(block, "cleanupOnFinalize");
  if (cleanupOnFinalize !== finalizeDropsReferenceCleanup && cleanupOnFinalize !== supersededFinalizeDestroyCleanup) return "cleanupOnFinalize";
  const normalCastEndCleanup = block.normalCastEndCleanup === null ? null : text(block, "normalCastEndCleanup");
  if (normalCastEndCleanup !== null && normalCastEndCleanup !== normalCastEndReleasesReferences) return "normalCastEndCleanup";
  return { stage: "init", attachFixture: attachFixtureOf(block.attachFixture),
    attachNoneNameFallbackBoneIndex: nonNegativeInteger(block, "attachNoneNameFallbackBoneIndex"),
    lifeSpanDestroyThresholdSeconds: finiteNumber(block, "lifeSpanDestroyThreshold"),
    particleLifetimeOffsetSeconds: finiteNumber(block, "particleLifetimeOffsetSeconds"), adjustLifeGate: adjustLifeGateOf(block.adjustLifeGate),
    cleanupOnFinalize, normalCastEndCleanup, sizeScaleArg4: block.sizeScaleArg4 === null ? null : finiteNumber(block, "sizeScaleArg4"),
    effectActorEnrollment, gaps: placementGaps(block) };
}

function shotPlacementOf(block: Record<string, unknown>, effectActorEnrollment: boolean | null): SkillShotDispatchPlacement | string {
  const branches = block.branches;
  requirePlacement(Array.isArray(branches) && branches.every(branch => typeof branch === "string"), "branches");
  if (!branches.includes(primaryTargetBranch)) return "branches";
  return { stage: "shot", requiresPendingNotify: nonNegativeInteger(block, "requiresPendingNotify"), branches: branches as string[],
    effectActorEnrollment, gaps: placementGaps(block) };
}

function dispatchObservationOf(manifest: EffectManifest, stage: SkillDispatchStage): SkillDispatchObservation | null {
  const sourceDispatch = manifest.sourceDispatch;
  if (sourceDispatch === undefined) return null;
  requirePlacement(effectObject(sourceDispatch), "sourceDispatch");
  const observations = sourceDispatch.reviewedObservations;
  if (observations === undefined) return null;
  requirePlacement(effectObject(observations), "sourceDispatch.reviewedObservations");
  const observation = observations[stage];
  if (observation === undefined) return null;
  requirePlacement(effectObject(observation), `sourceDispatch.reviewedObservations.${stage}`);
  const placement = observation.placement;
  if (placement === undefined || placement === null) return null;
  requirePlacement(effectObject(placement), `sourceDispatch.reviewedObservations.${stage}.placement`);
  return { placement, effectActorEnrollment: effectActorEnrollmentOf(observation.spawnArgs) };
}

function dispatchPlacementOf(manifest: EffectManifest, stage: SkillDispatchStage): SkillDispatchPlacement | string {
  const observation = dispatchObservationOf(manifest, stage);
  if (observation === null) return `skill-effect-dispatch-placement-unpublished:${stage}`;
  const { placement: block, effectActorEnrollment } = observation;
  if (effectActorEnrollment === "unsupported") return `skill-effect-dispatch-rule-unsupported:${stage}.spawnArgs`;
  const unsupported = Object.entries(implementedRulesOfStage[stage]).find(([field, value]) => JSON.stringify(block[field]) !== JSON.stringify(value));
  if (unsupported !== undefined) return `skill-effect-dispatch-rule-unsupported:${stage}.${unsupported[0]}`;
  const placement = stage === "init" ? initPlacementOf(block, effectActorEnrollment) : shotPlacementOf(block, effectActorEnrollment);
  return typeof placement === "string" ? `skill-effect-dispatch-rule-unsupported:${stage}.${placement}` : placement;
}

function isDispatchStage(stage: string): stage is SkillDispatchStage {
  return stage === "init" || stage === "shot";
}

export function skillDispatchActorPlacements(manifest: EffectManifest): readonly SkillDispatchActorPlacement[] {
  const placementsByStage = new Map<SkillDispatchStage, SkillDispatchPlacement | string>();
  const placementOfStage = (stage: SkillDispatchStage) => {
    if (!placementsByStage.has(stage)) placementsByStage.set(stage, dispatchPlacementOf(manifest, stage));
    return placementsByStage.get(stage)!;
  };
  return manifest.actors.flatMap(actor => (actor.dispatchStages ?? []).map((stage): SkillDispatchActorPlacement => {
    if (!isDispatchStage(stage)) return { status: "unplaced", actorObject: actor.object, stage, reason: `skill-effect-dispatch-stage-unported:${stage}` };
    const placement = placementOfStage(stage);
    return typeof placement === "string" ? { status: "unplaced", actorObject: actor.object, stage, reason: placement }
      : { status: "placed", actorObject: actor.object, placement };
  }));
}

export function skillDispatchPlacementInspection(placed: Extract<SkillDispatchActorPlacement, { status: "placed" }>): SkillEffectPlacement {
  return { actorObject: placed.actorObject, source: "dispatch-stage", side: placed.placement.stage === "init" ? "caster" : "target",
    sourceStage: placed.placement.stage, unappliedFields: Object.keys(placed.placement.gaps).sort() };
}
