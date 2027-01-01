import type { SkillCastStageTransition } from "../animation/skillCastStageRunner";
import type { NativeBoneAnchorView } from "../assets/native/NativeActor";
import type { NativePawnSkeletalOwner } from "../assets/native/nativePawnSkeletalOwner";
import type { MovementSourceCylinder } from "../scene/world/movement/movementPresenter";
import { locateEffectActorSpawn, locateEffectCastingLifeSeconds, type LocateEffectPawn } from "./locateEffectSpawns";
import { nativeSkillShotPlacement } from "./nativeEffectShotPlacement";
import type { SkillEffectPlaybackLoad } from "./preparedSkillEffectPlaybacks";
import {
  failedSkillEffectActorSpawn, pendingSkillEffectActorSpawn, spawnSkillDispatchEffectActor, type SkillDispatchEffectActor, type SkillDispatchEffectActorInspection,
  type SkillDispatchEffectActorSpawn, type SkillEffectActorLocation,
} from "./skillDispatchEffectActor";
import {
  finalizeDropsReferenceCleanup, normalCastEndReleasesReferences, supersededFinalizeDestroyCleanup, type SkillDispatchActorPlacement,
  type SkillInitDispatchPlacement, type SkillShotDispatchPlacement,
} from "./skillDispatchPlacements";
import { sourcePlacementPose } from "./skillEffectActorPoses";
import type { LocateEffectPlacement } from "./skillEffectPlacements";
import { skillEffectBoneAttachOpenGaps, skillEffectShotAssociatedTargetsUnportedGap } from "./locateEffectGapNames";

interface SkillCastRightHandBone {
  readonly boneName: string;
  readonly anchor: NativeBoneAnchorView;
}

export interface SkillDispatchEffectSources {
  readonly rightHandBone: (casterId: string) => SkillCastRightHandBone | null;
  readonly pawnCylinder: (entityId: string) => MovementSourceCylinder | null;
  readonly pawnSkeletalOwner: (entityId: string) => NativePawnSkeletalOwner;
  readonly adopt: (actor: SkillDispatchEffectActor) => void;
}

type SkillDispatchPlaybackLoader = (actorObject: string, signal: AbortSignal) => SkillEffectPlaybackLoad;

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
  readonly status: "loading" | "placed" | SkillDispatchEffectCastRelease;
  readonly actors: readonly SkillDispatchEffectActorInspection[];
  readonly unplaced: readonly SkillDispatchUnplacedActor[];
  readonly effectActorReferences: readonly string[];
  readonly gaps: readonly string[];
}

export type SkillDispatchEffectCastRelease = "superseded" | "released";

export interface SkillDispatchEffectCast {
  readonly started: boolean;
  readonly ended: boolean;
  observe(transition: SkillCastStageTransition): void;
  placementsReady(placements: readonly SkillDispatchActorPlacement[], locatePlacements: readonly LocateEffectPlacement[], loadPlayback: SkillDispatchPlaybackLoader): void;
  update(elapsedSeconds: number): void;
  release(release: SkillDispatchEffectCastRelease): void;
  initEffectActorLocation(): SkillEffectActorLocation;
  inspection(): SkillDispatchEffectCastInspection;
}

type PawnSnapshot = MovementSourceCylinder | null;

type FiredStage =
  | { readonly kind: "init"; readonly caster: PawnSnapshot; readonly target: PawnSnapshot; readonly shotTimeSeconds: number;
    readonly magicType: number; lifeSpanSeconds: number; lifeSpanTicks: number; elapsedSeconds: number }
  | { readonly kind: "shot"; readonly pending: number; readonly caster: PawnSnapshot; readonly target: PawnSnapshot; elapsedSeconds: number }
  | { readonly kind: "normal-end" }
  | { readonly kind: "magic-stop" | "magic-cancel" };

type EndedTransition = Extract<SkillCastStageTransition, { kind: "ended" }>;

export const skillEffectActorAnimByOwnerUnportedGap = "skill-effect-actor-anim-by-owner-unported:Actor.bAnimByOwner+0x2e4&0x8000";
const finalizeClearPending = 2;
const finalizeCleanupSupersededGap = `skill-effect-finalize-cleanup-superseded-unapplied:${supersededFinalizeDestroyCleanup}`;
const normalCastEndCleanupUnpublishedGap = "skill-effect-normal-cast-end-cleanup-unpublished";
const effectActorEnrollmentCasterVfuncAssumedGap = "skill-effect-effect-actor-enrollment-caster-vfunc-assumed-nonnull:+0x2b0";
const castersArePawns = true;
const casterLocationUnavailableReason = "skill-effect-caster-location-unavailable";
const shotTargetUnavailableReason = "skill-effect-shot-target-unavailable";
const rightHandBoneUnavailableReason = "skill-effect-anchor-unavailable:caster.RightHandBone";
const initEffectActorNotPlacedReason = "skill-effect-init-actor-not-placed";
const unrotated = { pitch: 0, yaw: 0, roll: 0 } as const;

function placementGapNames(placement: SkillInitDispatchPlacement | SkillShotDispatchPlacement): string[] {
  return Object.keys(placement.gaps).sort().map(field => `skill-effect-placement-gap:${placement.stage}.${field}`);
}

function effectActorEnrollmentGaps(placement: SkillInitDispatchPlacement | SkillShotDispatchPlacement): string[] {
  if (placement.effectActorEnrollment === null) return [`skill-effect-effect-actor-enrollment-words-unpublished:${placement.stage}`];
  return placement.effectActorEnrollment ? [effectActorEnrollmentCasterVfuncAssumedGap] : [];
}

function initActorGaps(placement: SkillInitDispatchPlacement): string[] {
  return [...placementGapNames(placement), ...effectActorEnrollmentGaps(placement),
    `skill-effect-attach-none-name-fallback-unported:bone-index-${placement.attachNoneNameFallbackBoneIndex}`,
    "skill-effect-bone-frame-glb-joint-assumed", ...skillEffectBoneAttachOpenGaps,
    ...placement.sizeScaleArg4 !== null && placement.sizeScaleArg4 !== 0 ? ["skill-effect-size-scale-unapplied:extra-factor-unresolved"] : []];
}

function shotActorGaps(placement: SkillShotDispatchPlacement): string[] {
  return [...placementGapNames(placement), ...effectActorEnrollmentGaps(placement),
    ...placement.branches.includes("associated-targets") ? [skillEffectShotAssociatedTargetsUnportedGap] : []];
}

function endedStageOf(transition: EndedTransition): FiredStage | null {
  if (transition.reason === "slice-end") return { kind: "normal-end" };
  if (transition.reason === "native-action-stop") return { kind: "magic-stop" };
  if (transition.reason === "magic-cancel") return { kind: "magic-cancel" };
  return null;
}

export function startSkillDispatchEffectCast(identity: SkillDispatchEffectCastIdentity, sources: SkillDispatchEffectSources): SkillDispatchEffectCast {
  const fired: FiredStage[] = [], spawned: SkillDispatchEffectActor[] = [], unplaced: SkillDispatchUnplacedActor[] = [], gaps: string[] = [];
  let effectActorReferences: SkillDispatchEffectActor[] = [], placements: readonly SkillDispatchActorPlacement[] | null = null;
  let locatePlacements: readonly LocateEffectPlacement[] = [];
  let loadPlayback: SkillDispatchPlaybackLoader | null = null, appliedStages = 0, released: SkillDispatchEffectCastRelease | null = null;
  let initSpawnFailure: string | null = null, initSoundActor: SkillDispatchEffectActor | null = null;
  const addGap = (gap: string) => { if (!gaps.includes(gap)) gaps.push(gap); };
  const pawnSnapshot = (entityId: string | null): PawnSnapshot => entityId === null ? null : sources.pawnCylinder(entityId);
  const locatePawnOf = (entityId: string | null, snapshot: PawnSnapshot): LocateEffectPawn | null =>
    entityId === null || snapshot === null ? null : { ...snapshot, entityId, skeletalOwner: sources.pawnSkeletalOwner(entityId) };
  const placedInit = () => (placements ?? []).flatMap(placed =>
    placed.status === "placed" && placed.placement.stage === "init" ? [{ actorObject: placed.actorObject, placement: placed.placement }] : []);
  const placedShot = () => (placements ?? []).flatMap(placed =>
    placed.status === "placed" && placed.placement.stage === "shot" ? [{ actorObject: placed.actorObject, placement: placed.placement }] : []);
  const spawn = (actorSpawn: SkillDispatchEffectActorSpawn, effectActorEnrollment: boolean | null) => {
    const actor = spawnSkillDispatchEffectActor(actorSpawn);
    spawned.push(actor);
    sources.adopt(actor);
    if (effectActorEnrollment === true) effectActorReferences.push(actor);
    if (!actor.alive) return actor;
    const load = loadPlayback!(actor.actorObject, actor.signal);
    if (load.status === "prepared") actor.attachPlayback(load.playback);
    else actor.awaitPlayback(load.playback);
    return actor;
  };
  const spawnLocate = (stage: LocateEffectPlacement["stage"], moment: { caster: PawnSnapshot; target: PawnSnapshot; castingLifeSeconds: number | null;
    elapsedSeconds: number }) => {
    for (const placement of locatePlacements.filter(located => located.stage === stage)) {
      const read = locateEffectActorSpawn(placement, { caster: locatePawnOf(identity.casterId, moment.caster), targetId: identity.targetId,
        target: locatePawnOf(identity.targetId, moment.target), castingLifeSeconds: moment.castingLifeSeconds, elapsedSeconds: moment.elapsedSeconds,
        pawnNow: sources.pawnCylinder });
      if (read.status === "unplaced") unplaced.push({ actorObject: placement.actorObject, stage, reason: read.reason });
      else spawn(read.spawn, true);
    }
  };
  const spawnInit = (stage: Extract<FiredStage, { kind: "init" }>) => {
    spawnLocate("init", { ...stage, castingLifeSeconds: locateEffectCastingLifeSeconds(stage.shotTimeSeconds, stage.magicType) });
    for (const { actorObject, placement } of placedInit()) {
      if (stage.caster === null) { unplaced.push({ actorObject, stage: "init", reason: casterLocationUnavailableReason }); continue; }
      const bone = sources.rightHandBone(identity.casterId);
      if (bone === null) { unplaced.push({ actorObject, stage: "init", reason: rightHandBoneUnavailableReason }); continue; }
      const shotTimeSeconds = Math.fround(stage.shotTimeSeconds);
      const actor = spawn({ actorObject, stage: "init", spawnLocation: stage.caster.location, spawnRotation: null,
        attachment: { ...bone, fixture: placement.attachFixture }, placedPose: sourcePlacementPose(stage.caster.location, unrotated), trail: null,
        lifeSpan: { initialSeconds: shotTimeSeconds, remainingSeconds: stage.lifeSpanSeconds, destroyThresholdSeconds: placement.lifeSpanDestroyThresholdSeconds,
          ticks: stage.lifeSpanTicks },
        adjustLife: { rule: "dispatch-adjust-life-gate", gate: placement.adjustLifeGate, lifeSeconds: Math.fround(shotTimeSeconds + placement.particleLifetimeOffsetSeconds),
          inputs: { actorIsPawn: castersArePawns, spawnSecondActorArgumentNonNull: null, casterMagicAniStatus: null } },
        elapsedSeconds: stage.elapsedSeconds, gaps: initActorGaps(placement) }, placement.effectActorEnrollment);
      initSoundActor ??= actor;
    }
    if (initSoundActor !== null) return;
    const dispatchActorObjects = new Set((placements ?? []).map(placed => placed.actorObject));
    const unplacedInit = unplaced.filter(entry => entry.stage === "init" && dispatchActorObjects.has(entry.actorObject))
      .map(entry => `${entry.actorObject}:${entry.reason}`);
    initSpawnFailure = unplacedInit.length > 0 ? unplacedInit.join(",") : initEffectActorNotPlacedReason;
  };
  const spawnShot = (stage: Extract<FiredStage, { kind: "shot" }>) => {
    spawnLocate("shot", { ...stage, castingLifeSeconds: null });
    for (const { actorObject, placement } of placedShot()) {
      if (stage.pending !== placement.requiresPendingNotify) { addGap(`skill-effect-shot-pending-unmatched:${stage.pending}`); continue; }
      if (stage.caster === null) { unplaced.push({ actorObject, stage: "shot", reason: casterLocationUnavailableReason }); continue; }
      if (stage.target === null) { unplaced.push({ actorObject, stage: "shot", reason: shotTargetUnavailableReason }); continue; }
      const shot = nativeSkillShotPlacement(stage.caster.location, stage.target.location, stage.target.collisionRadiusUnits);
      spawn({ actorObject, stage: "shot", spawnLocation: shot.location, spawnRotation: shot.rotation, attachment: null,
        placedPose: sourcePlacementPose(shot.location, shot.rotation), trail: null, lifeSpan: null, adjustLife: null, elapsedSeconds: stage.elapsedSeconds,
        gaps: shotActorGaps(placement) }, placement.effectActorEnrollment);
    }
    if (stage.pending === finalizeClearPending) releaseReferencesAtFinalize();
  };
  const releaseReferencesAtFinalize = () => {
    const cleanups = placedInit().map(({ placement }) => placement.cleanupOnFinalize);
    if (cleanups.includes(supersededFinalizeDestroyCleanup)) { addGap(finalizeCleanupSupersededGap); return; }
    if (cleanups.every(cleanup => cleanup === finalizeDropsReferenceCleanup)) effectActorReferences = [];
  };
  const releaseReferencesAtNormalEnd = () => {
    const cleanups = placedInit().map(({ placement }) => placement.normalCastEndCleanup);
    if (cleanups.includes(null)) { addGap(normalCastEndCleanupUnpublishedGap); return; }
    if (cleanups.every(cleanup => cleanup === normalCastEndReleasesReferences)) effectActorReferences = [];
  };
  const destroyEffectActorReferences = (end: "magic-stop" | "magic-cancel") => {
    for (const actor of effectActorReferences) actor.destroy(end);
    effectActorReferences = [];
  };
  const apply = (stage: FiredStage) => {
    if (stage.kind === "init") spawnInit(stage);
    else if (stage.kind === "shot") spawnShot(stage);
    else if (stage.kind === "normal-end") releaseReferencesAtNormalEnd();
    else destroyEffectActorReferences(stage.kind);
  };
  const applyFiredStages = () => {
    while (released === null && placements !== null && appliedStages < fired.length) apply(fired[appliedStages++]!);
  };
  const firedStageOf = (transition: SkillCastStageTransition): FiredStage | null => {
    if (transition.kind === "init") {
      return { kind: "init", caster: pawnSnapshot(identity.casterId), target: pawnSnapshot(identity.targetId),
        shotTimeSeconds: transition.shotTimeSeconds, magicType: transition.magicType, lifeSpanSeconds: Math.fround(transition.shotTimeSeconds), lifeSpanTicks: 0,
        elapsedSeconds: 0 };
    }
    if (transition.kind === "shot") {
      return { kind: "shot", pending: transition.pending, caster: pawnSnapshot(identity.casterId), target: pawnSnapshot(identity.targetId), elapsedSeconds: 0 };
    }
    if (transition.kind === "ended") return endedStageOf(transition);
    return null;
  };
  return {
    get started() { return fired.some(stage => stage.kind === "init"); },
    get ended() { return fired.some(stage => stage.kind === "normal-end" || stage.kind === "magic-stop" || stage.kind === "magic-cancel"); },
    observe(transition) {
      if (released !== null) return;
      const stage = firedStageOf(transition);
      if (stage === null) return;
      fired.push(stage);
      applyFiredStages();
    },
    placementsReady(ready, locateReady, loader) {
      if (released !== null) return;
      placements = ready;
      locatePlacements = locateReady;
      loadPlayback = loader;
      for (const placement of ready) if (placement.status === "unplaced") unplaced.push(placement);
      applyFiredStages();
    },
    update(elapsedSeconds) {
      if (!(elapsedSeconds > 0)) return;
      for (const stage of fired.slice(appliedStages)) {
        if (stage.kind !== "init" && stage.kind !== "shot") continue;
        stage.elapsedSeconds += elapsedSeconds;
        if (stage.kind !== "init") continue;
        stage.lifeSpanSeconds = Math.fround(stage.lifeSpanSeconds - Math.fround(elapsedSeconds));
        stage.lifeSpanTicks += 1;
      }
    },
    release(release) {
      if (released !== null) return;
      released = release;
      effectActorReferences = [];
    },
    initEffectActorLocation() {
      if (initSoundActor !== null) return initSoundActor.location();
      if (initSpawnFailure !== null) return failedSkillEffectActorSpawn(initSpawnFailure);
      return released === null ? pendingSkillEffectActorSpawn : failedSkillEffectActorSpawn(`skill-effect-cast-${released}`);
    },
    inspection: () => ({ cast: identity.cast, skill: identity.skill, status: released ?? (placements === null ? "loading" : "placed"),
      actors: spawned.map(actor => actor.inspection()), unplaced: [...unplaced], effectActorReferences: effectActorReferences.map(actor => actor.actorObject),
      gaps: [skillEffectActorAnimByOwnerUnportedGap, ...gaps] }),
  };
}
