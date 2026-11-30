import type { SkillCastStageTransition } from "../animation/skillCastStageRunner";
import type { NativeBoneAnchorView } from "../assets/native/NativeActor";
import { failureText } from "../runtime/settledTasks";
import { worldPositionToSource, type SourcePosition, type WorldPosition } from "../world/sourceFrame";
import { nativeSkillShotPlacement } from "./nativeEffectShotPlacement";
import type { EmitterActorPlayback } from "./particles/render/emitterActorPlayback";
import {
  spawnSkillDispatchEffectActor, unspawnedSkillEffectActorLocation, type SkillDispatchEffectActor, type SkillDispatchEffectActorInspection,
  type SkillDispatchEffectActorSpawn, type SkillEffectActorLocation,
} from "./skillDispatchEffectActor";
import {
  supersededFinalizeDestroyCleanup, type SkillDispatchActorPlacement, type SkillInitDispatchPlacement, type SkillShotDispatchPlacement,
} from "./skillDispatchPlacements";
import { sourcePlacementPose } from "./skillEffectActorPoses";

export interface SkillCastPawnCylinder {
  readonly location: WorldPosition;
  readonly collisionRadius: number;
}

interface SkillCastRightHandBone {
  readonly boneName: string;
  readonly anchor: NativeBoneAnchorView;
}

export interface SkillDispatchEffectSources {
  readonly rightHandBone: (casterId: string) => SkillCastRightHandBone | null;
  readonly pawnCylinder: (entityId: string) => SkillCastPawnCylinder | null;
  readonly adopt: (actor: SkillDispatchEffectActor) => void;
}

type SkillDispatchPlaybackLoader = (actorObject: string, signal: AbortSignal) => Promise<EmitterActorPlayback>;

interface SkillDispatchEffectCastIdentity {
  readonly cast: number;
  readonly casterId: string;
  readonly targetId: string | null;
  readonly skill: string;
}

interface SkillDispatchUnplacedActor {
  readonly actorObject: string;
  readonly stage: string;
  readonly reason: string;
}

export interface SkillDispatchEffectCastInspection {
  readonly cast: number;
  readonly skill: string;
  readonly status: "loading" | "placed" | "cancelled";
  readonly actors: readonly SkillDispatchEffectActorInspection[];
  readonly unplaced: readonly SkillDispatchUnplacedActor[];
  readonly effectActorReferences: readonly string[];
  readonly gaps: readonly string[];
}

export interface SkillDispatchEffectCast {
  observe(transition: SkillCastStageTransition): void;
  placementsReady(placements: readonly SkillDispatchActorPlacement[], loadPlayback: SkillDispatchPlaybackLoader): void;
  update(elapsedSeconds: number): void;
  cancel(): void;
  initEffectActorLocation(): SkillEffectActorLocation;
  inspection(): SkillDispatchEffectCastInspection;
}

type PawnSnapshot = { readonly location: SourcePosition; readonly collisionRadius: number } | null;

type FiredStage =
  | { readonly kind: "init"; readonly caster: PawnSnapshot; readonly shotTimeSeconds: number; lifeSpanSeconds: number; elapsedSeconds: number }
  | { readonly kind: "shot"; readonly pending: number; readonly caster: PawnSnapshot; readonly target: PawnSnapshot; elapsedSeconds: number }
  | { readonly kind: "normal-end" }
  | { readonly kind: "clip-replaced" };

const skillEffectSupersedingCastCancelGap = "skill-effect-superseding-cast-cancel-assumed:MagicCancel";
const finalizeClearPending = 2;
const castersArePawns = true;
const casterLocationUnavailableReason = "skill-effect-caster-location-unavailable";
const shotTargetUnavailableReason = "skill-effect-shot-target-unavailable";
const rightHandBoneUnavailableReason = "skill-effect-anchor-unavailable:caster.RightHandBone";
const unrotated = { pitch: 0, yaw: 0, roll: 0 } as const;

function placementGapNames(placement: SkillInitDispatchPlacement | SkillShotDispatchPlacement): string[] {
  return Object.keys(placement.gaps).sort().map(field => `skill-effect-placement-gap:${placement.stage}.${field}`);
}

function initActorGaps(placement: SkillInitDispatchPlacement): string[] {
  return [...placementGapNames(placement), `skill-effect-attach-none-name-fallback-unported:bone-index-${placement.attachNoneNameFallbackBoneIndex}`,
    "skill-effect-bone-frame-glb-joint-assumed",
    ...placement.cleanupOnFinalize === supersededFinalizeDestroyCleanup ? [`skill-effect-finalize-cleanup-superseded:${supersededFinalizeDestroyCleanup}`] : [],
    ...placement.sizeScaleArg4 !== null && placement.sizeScaleArg4 !== 0 ? ["skill-effect-size-scale-unapplied:extra-factor-unresolved"] : []];
}

function shotActorGaps(placement: SkillShotDispatchPlacement): string[] {
  return [...placementGapNames(placement), ...placement.branches.includes("associated-targets") ? ["skill-effect-shot-associated-targets-unported"] : []];
}

export function startSkillDispatchEffectCast(identity: SkillDispatchEffectCastIdentity, sources: SkillDispatchEffectSources): SkillDispatchEffectCast {
  const fired: FiredStage[] = [], spawned: SkillDispatchEffectActor[] = [], unplaced: SkillDispatchUnplacedActor[] = [], gaps: string[] = [];
  let effectActorReferences: SkillDispatchEffectActor[] = [], placements: readonly SkillDispatchActorPlacement[] | null = null;
  let loadPlayback: SkillDispatchPlaybackLoader | null = null, appliedStages = 0, cancelled = false;
  const addGap = (gap: string) => { if (!gaps.includes(gap)) gaps.push(gap); };
  const pawnSnapshot = (entityId: string | null): PawnSnapshot => {
    const cylinder = entityId === null ? null : sources.pawnCylinder(entityId);
    return cylinder === null ? null : { location: worldPositionToSource(cylinder.location), collisionRadius: cylinder.collisionRadius };
  };
  const placedInit = () => (placements ?? []).flatMap(placed =>
    placed.status === "placed" && placed.placement.stage === "init" ? [{ actorObject: placed.actorObject, placement: placed.placement }] : []);
  const placedShot = () => (placements ?? []).flatMap(placed =>
    placed.status === "placed" && placed.placement.stage === "shot" ? [{ actorObject: placed.actorObject, placement: placed.placement }] : []);
  const spawn = (actorSpawn: SkillDispatchEffectActorSpawn) => {
    const actor = spawnSkillDispatchEffectActor(actorSpawn);
    spawned.push(actor);
    sources.adopt(actor);
    if (!actor.alive) return actor;
    loadPlayback!(actor.actorObject, actor.signal).then(playback => actor.attachPlayback(playback), (failure: unknown) => {
      if (!actor.signal.aborted) actor.failPlayback(failureText(failure, "the emitter actor playback could not be loaded"));
    });
    return actor;
  };
  const spawnInit = (stage: Extract<FiredStage, { kind: "init" }>) => {
    for (const { actorObject, placement } of placedInit()) {
      if (stage.caster === null) { unplaced.push({ actorObject, stage: "init", reason: casterLocationUnavailableReason }); continue; }
      const bone = sources.rightHandBone(identity.casterId);
      if (bone === null) { unplaced.push({ actorObject, stage: "init", reason: rightHandBoneUnavailableReason }); continue; }
      const shotTimeSeconds = Math.fround(stage.shotTimeSeconds);
      effectActorReferences.push(spawn({ actorObject, stage: "init", spawnLocation: stage.caster.location, spawnRotation: null,
        attachment: { ...bone, fixture: placement.attachFixture }, placedPose: sourcePlacementPose(stage.caster.location, unrotated),
        lifeSpan: { initialSeconds: shotTimeSeconds, remainingSeconds: stage.lifeSpanSeconds, destroyThresholdSeconds: placement.lifeSpanDestroyThresholdSeconds },
        adjustLife: { gate: placement.adjustLifeGate, lifeSeconds: Math.fround(shotTimeSeconds + placement.particleLifetimeOffsetSeconds),
          inputs: { actorIsPawn: castersArePawns, spawnSecondActorArgumentNonNull: null, casterMagicAniStatus: null } },
        elapsedSeconds: stage.elapsedSeconds, gaps: initActorGaps(placement) }));
    }
  };
  const spawnShot = (stage: Extract<FiredStage, { kind: "shot" }>) => {
    for (const { actorObject, placement } of placedShot()) {
      if (stage.pending !== placement.requiresPendingNotify) { addGap(`skill-effect-shot-pending-unmatched:${stage.pending}`); continue; }
      if (stage.caster === null) { unplaced.push({ actorObject, stage: "shot", reason: casterLocationUnavailableReason }); continue; }
      if (stage.target === null) { unplaced.push({ actorObject, stage: "shot", reason: shotTargetUnavailableReason }); continue; }
      const shot = nativeSkillShotPlacement(stage.caster.location, stage.target.location, stage.target.collisionRadius);
      spawn({ actorObject, stage: "shot", spawnLocation: shot.location, spawnRotation: shot.rotation, attachment: null,
        placedPose: sourcePlacementPose(shot.location, shot.rotation), lifeSpan: null, adjustLife: null, elapsedSeconds: stage.elapsedSeconds,
        gaps: shotActorGaps(placement) });
    }
    if (stage.pending === finalizeClearPending) effectActorReferences = [];
  };
  const releaseReferencesAtNormalEnd = () => {
    effectActorReferences = [];
    if (placedInit().some(({ placement }) => placement.normalCastEndCleanup === null)) addGap("skill-effect-normal-cast-end-cleanup-unpublished");
  };
  const apply = (stage: FiredStage) => {
    if (stage.kind === "init") spawnInit(stage);
    else if (stage.kind === "shot") spawnShot(stage);
    else if (stage.kind === "normal-end") releaseReferencesAtNormalEnd();
    else addGap("skill-cast-clip-replaced-stop-or-cancel-unmapped");
  };
  const applyFiredStages = () => {
    while (!cancelled && placements !== null && appliedStages < fired.length) apply(fired[appliedStages++]!);
  };
  const firedStageOf = (transition: SkillCastStageTransition): FiredStage | null => {
    if (transition.kind === "init") {
      return { kind: "init", caster: pawnSnapshot(identity.casterId), shotTimeSeconds: transition.shotTimeSeconds,
        lifeSpanSeconds: Math.fround(transition.shotTimeSeconds), elapsedSeconds: 0 };
    }
    if (transition.kind === "shot") {
      return { kind: "shot", pending: transition.pending, caster: pawnSnapshot(identity.casterId), target: pawnSnapshot(identity.targetId), elapsedSeconds: 0 };
    }
    if (transition.kind === "ended") return transition.reason === "slice-end" ? { kind: "normal-end" } : { kind: "clip-replaced" };
    return null;
  };
  return {
    observe(transition) {
      if (cancelled) return;
      const stage = firedStageOf(transition);
      if (stage === null) return;
      fired.push(stage);
      applyFiredStages();
    },
    placementsReady(ready, loader) {
      if (cancelled) return;
      placements = ready;
      loadPlayback = loader;
      for (const placement of ready) if (placement.status === "unplaced") unplaced.push(placement);
      applyFiredStages();
    },
    update(elapsedSeconds) {
      if (!(elapsedSeconds > 0)) return;
      for (const stage of fired.slice(appliedStages)) {
        if (stage.kind !== "init" && stage.kind !== "shot") continue;
        stage.elapsedSeconds += elapsedSeconds;
        if (stage.kind === "init") stage.lifeSpanSeconds = Math.fround(stage.lifeSpanSeconds - Math.fround(elapsedSeconds));
      }
    },
    cancel() {
      if (cancelled) return;
      cancelled = true;
      for (const actor of effectActorReferences.splice(0).reverse()) actor.destroy("cancel");
    },
    initEffectActorLocation() {
      const initActors = spawned.filter(actor => actor.stage === "init");
      if (initActors.length === 0) return unspawnedSkillEffectActorLocation;
      return (initActors.find(actor => actor.alive) ?? initActors[0]!).location();
    },
    inspection: () => ({ cast: identity.cast, skill: identity.skill, status: cancelled ? "cancelled" : placements === null ? "loading" : "placed",
      actors: spawned.map(actor => actor.inspection()), unplaced: [...unplaced], effectActorReferences: effectActorReferences.map(actor => actor.actorObject),
      gaps: [skillEffectSupersedingCastCancelGap, ...gaps] }),
  };
}
