import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import type { NativeBoneAnchorView } from "../assets/native/NativeActor";
import { failureText } from "../runtime/settledTasks";
import type { RotatorUnits } from "../shared/math/rotator";
import type { SourcePosition, WorldPosition } from "../world/sourceFrame";
import type { EmitterActorPlayback } from "./particles/render/emitterActorPlayback";
import type { SkillAdjustLifeGate, SkillDispatchAttachFixture, SkillDispatchStage } from "./skillDispatchPlacements";
import { skillEffectAttachPlacementPreviousFrameDrawGap } from "./locateEffectGapNames";
import { boneActorPose, skillEffectBoneRotationOrthoRotationAssumedGap, type SkillEffectActorPose } from "./skillEffectActorPoses";
import { followBoneWhileItsOwnerDraws } from "./skillEffectBoneFollower";

export type SkillEffectActorEnd = "life-span" | "auto-destroy" | "magic-stop" | "magic-cancel" | "presentation-released" | "playback-failed";

export type SkillEffectActorLocation =
  | { readonly status: "following"; readonly location: WorldPosition }
  | { readonly status: "gone"; readonly end: SkillEffectActorEnd }
  | { readonly status: "spawn-pending" }
  | { readonly status: "spawn-failed"; readonly reason: string };

export const pendingSkillEffectActorSpawn: SkillEffectActorLocation = { status: "spawn-pending" };

export function failedSkillEffectActorSpawn(reason: string): SkillEffectActorLocation {
  return { status: "spawn-failed", reason };
}

export const nativeSkillEffectActorEnds: ReadonlySet<SkillEffectActorEnd> = new Set(["life-span", "auto-destroy", "magic-stop", "magic-cancel",
  "presentation-released"]);

interface SkillEffectAttachment {
  readonly boneName: string;
  readonly anchor: NativeBoneAnchorView;
  readonly fixture: SkillDispatchAttachFixture;
}

export interface SkillEffectTrailFollower {
  readonly pose: () => SkillEffectActorPose | null;
  readonly turnsWithOwner: boolean;
}

interface SkillAdjustLifeInputs {
  readonly emitterNonNull: boolean;
  readonly actorIsPawn: boolean;
  readonly spawnSecondActorArgumentNonNull: boolean | null;
  readonly casterMagicAniStatus: number | null;
}

type SkillAdjustLifeOutcome =
  | { readonly status: "adjusted"; readonly lifeSeconds: number; readonly changedEmitters: readonly string[] }
  | { readonly status: "skipped"; readonly failedCondition: keyof SkillAdjustLifeGate }
  | { readonly status: "unresolved"; readonly reasons: readonly string[] }
  | { readonly status: "gate-unpublished"; readonly reason: string }
  | { readonly status: "not-applicable" }
  | { readonly status: "pending-emitter" };

type SkillAdjustLifeRequest =
  | { readonly rule: "dispatch-adjust-life-gate"; readonly gate: SkillAdjustLifeGate | null; readonly inputs: Omit<SkillAdjustLifeInputs, "emitterNonNull">;
    readonly lifeSeconds: number }
  | { readonly rule: "locate-effect-casting-life"; readonly lifeSeconds: number };

interface SkillEffectActorParticles {
  readonly peakLiveParticles: number;
  readonly drawnFrames: number;
}

type SkillEffectPlaybackLoadKind = "prepared" | "cold";

interface SkillLifeSpanCountdown {
  readonly initialSeconds: number;
  readonly remainingSeconds: number;
  readonly destroyThresholdSeconds: number;
  readonly ticks: number;
}

export interface SkillDispatchEffectActorSpawn {
  readonly actorObject: string;
  readonly stage: SkillDispatchStage;
  readonly spawnLocation: SourcePosition;
  readonly spawnRotation: RotatorUnits | null;
  readonly attachment: SkillEffectAttachment | null;
  readonly placedPose: SkillEffectActorPose;
  readonly trail: SkillEffectTrailFollower | null;
  readonly lifeSpan: SkillLifeSpanCountdown | null;
  readonly adjustLife: SkillAdjustLifeRequest | null;
  readonly elapsedSeconds: number;
  readonly gaps: readonly string[];
}

export interface SkillDispatchEffectActorInspection {
  readonly actorObject: string;
  readonly stage: SkillDispatchStage;
  readonly status: "loading" | "playing" | "destroyed";
  readonly end: SkillEffectActorEnd | null;
  readonly spawnLocation: readonly [number, number, number];
  readonly spawnRotation: RotatorUnits | null;
  readonly attachBone: { readonly boneName: string; readonly fixtureBoneName: string; readonly fixtureBoneIndex: number; readonly lost: boolean;
    readonly ownerUndrawnUpdates: number } | null;
  readonly trailOwnerLost: boolean | null;
  readonly location: readonly [number, number, number];
  readonly lifeSpan: SkillLifeSpanCountdown | null;
  readonly adjustLife: SkillAdjustLifeOutcome;
  readonly particles: SkillEffectActorParticles;
  readonly playbackLoad: SkillEffectPlaybackLoadKind | null;
  readonly playbackAttachedAfterSeconds: number | null;
  readonly drawScaleAppliedToParticles: false;
  readonly particleDtScaledBySpeedRate: true;
  readonly failure: string | null;
  readonly gaps: readonly string[];
}

export interface SkillDispatchEffectActor {
  readonly actorObject: string;
  readonly stage: SkillDispatchStage;
  readonly alive: boolean;
  readonly signal: AbortSignal;
  location(): SkillEffectActorLocation;
  attachPlayback(playback: EmitterActorPlayback): void;
  awaitPlayback(pending: Promise<EmitterActorPlayback>): void;
  update(elapsedSeconds: number): void;
  destroy(end: SkillEffectActorEnd): void;
  inspection(): SkillDispatchEffectActorInspection;
}

const skillAdjustLifeGateUnpublishedGap = "skill-effect-adjust-life-gate-unpublished";
export const skillEffectColdLoadLatencyGap = "skill-effect-cold-load-latency";
export const skillEffectLateAttachGap = "skill-effect-playback-late-attach";

export function evaluateSkillAdjustLifeGate(gate: SkillAdjustLifeGate | null, inputs: SkillAdjustLifeInputs):
  "adjust" | Extract<SkillAdjustLifeOutcome, { status: "skipped" | "unresolved" | "gate-unpublished" }> {
  if (gate === null) return { status: "gate-unpublished", reason: skillAdjustLifeGateUnpublishedGap };
  const conditions = Object.keys(gate) as (keyof SkillAdjustLifeGate)[];
  const failedCondition = conditions.find(condition => inputs[condition] !== null && inputs[condition] !== gate[condition]);
  if (failedCondition !== undefined) return { status: "skipped", failedCondition };
  const untraced = conditions.filter(condition => inputs[condition] === null);
  return untraced.length === 0 ? "adjust" : { status: "unresolved", reasons: untraced.map(condition => `skill-effect-adjust-life-input-untraced:${condition}`) };
}

function adjustedLife(request: SkillAdjustLifeRequest, playback: EmitterActorPlayback): SkillAdjustLifeOutcome {
  if (request.rule === "dispatch-adjust-life-gate") {
    const decision = evaluateSkillAdjustLifeGate(request.gate, { ...request.inputs, emitterNonNull: true });
    if (decision !== "adjust") return decision;
  }
  const outcome = playback.applyNative({ name: "AdjustparticleLife", lifeSeconds: request.lifeSeconds });
  return { status: "adjusted", lifeSeconds: request.lifeSeconds, changedEmitters: outcome.changedEmitters };
}

function countDrawnFrames(playback: EmitterActorPlayback, onDrawnFrame: () => void): void {
  let lastDrawnFrame: number | null = null;
  for (const mesh of playback.components.flatMap(component => component.meshes)) {
    mesh.onBeforeRenderObservable.add(() => {
      const frame = mesh.getScene().getFrameId();
      if (frame === lastDrawnFrame) return;
      lastDrawnFrame = frame;
      onDrawnFrame();
    });
  }
}

export function skillEffectActorObjectOf(node: Node): string | null {
  for (let ancestor: Node | null = node; ancestor !== null; ancestor = ancestor.parent) {
    const actorObject: unknown = ancestor.metadata?.skillEffectActorObject;
    if (typeof actorObject === "string") return actorObject;
  }
  return null;
}

export function visibleMeshesOfSkillEffectActor(scene: Scene, actorObject: string): Mesh[] {
  return scene.meshes.filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.isVisible && mesh.isEnabled() && skillEffectActorObjectOf(mesh) === actorObject);
}

function pointOf(position: { readonly x: number; readonly y: number; readonly z: number }): readonly [number, number, number] {
  return [position.x, position.y, position.z];
}

export function spawnSkillDispatchEffectActor(spawn: SkillDispatchEffectActorSpawn): SkillDispatchEffectActor {
  const lifetime = new AbortController();
  let alive = true, end: SkillEffectActorEnd | null = null, failure: string | null = null, playback: EmitterActorPlayback | null = null;
  let pose = spawn.placedPose, attachmentLost = false, ownerUndrawnUpdates = 0, trailOwnerLost = false, elapsedSeconds = spawn.elapsedSeconds, ticks = spawn.lifeSpan?.ticks ?? 0;
  let lifeSpanRemainingSeconds = spawn.lifeSpan?.remainingSeconds ?? null, peakLiveParticles = 0, drawnFrames = 0;
  let playbackLoad: SkillEffectPlaybackLoadKind | null = null, playbackAttachedAfterSeconds: number | null = null;
  const sampleLiveParticles = () => { if (playback !== null) peakLiveParticles = Math.max(peakLiveParticles, playback.liveParticles()); };
  let adjustLife: SkillAdjustLifeOutcome = spawn.adjustLife === null ? { status: "not-applicable" } : { status: "pending-emitter" };
  const destroy = (reason: SkillEffectActorEnd) => {
    if (!alive) return;
    alive = false; end = reason;
    lifetime.abort();
    playback?.dispose();
  };
  const boneFollower = spawn.attachment === null ? null : followBoneWhileItsOwnerDraws(spawn.attachment.anchor);
  const placeOnTheBoneAtSpawn = () => {
    if (spawn.attachment === null) return;
    const bonePose = boneActorPose(spawn.attachment.anchor);
    if (bonePose === null) attachmentLost = true;
    else pose = bonePose;
  };
  const followAttachment = () => {
    if (boneFollower === null || attachmentLost) return;
    const placement = boneFollower.placeWhereTheOwnerDrew();
    if (placement.status === "lost") { attachmentLost = true; return; }
    if (placement.status === "owner-undrawn") { ownerUndrawnUpdates += 1; return; }
    pose = placement.pose;
    playback?.place(pose.actor);
  };
  const drawUnlessTheBoneOwnerWentUndrawn = (loaded: EmitterActorPlayback) => {
    if (boneFollower === null) loaded.draw();
    else boneFollower.drawUnlessTheOwnerWentUndrawn(loaded);
  };
  const followTrail = () => {
    if (spawn.trail === null || trailOwnerLost) return;
    const ownerPose = spawn.trail.pose();
    if (ownerPose === null) { trailOwnerLost = true; return; }
    pose = ownerPose;
    if (spawn.trail.turnsWithOwner) playback?.place(pose.actor);
    else playback?.moveTo(pose.actor.location);
  };
  const lifeSpanEnded = () => spawn.lifeSpan !== null && lifeSpanRemainingSeconds! <= spawn.lifeSpan.destroyThresholdSeconds;
  placeOnTheBoneAtSpawn();
  followTrail();
  if (lifeSpanEnded()) destroy("life-span");
  const actor: SkillDispatchEffectActor = {
    actorObject: spawn.actorObject,
    stage: spawn.stage,
    get alive() { return alive; },
    signal: lifetime.signal,
    location: () => end === null ? { status: "following", location: { x: pose.position.x, y: pose.position.y, z: pose.position.z } } : { status: "gone", end },
    attachPlayback(loaded) {
      if (!alive) { loaded.dispose(); return; }
      playback = loaded;
      playbackLoad ??= "prepared";
      playbackAttachedAfterSeconds = elapsedSeconds;
      loaded.root.metadata = { skillEffectActorObject: spawn.actorObject };
      countDrawnFrames(loaded, () => { drawnFrames += 1; });
      loaded.place(pose.actor);
      loaded.start();
      if (spawn.adjustLife !== null) adjustLife = adjustedLife(spawn.adjustLife, loaded);
      if (elapsedSeconds > 0) { loaded.advance(elapsedSeconds); drawUnlessTheBoneOwnerWentUndrawn(loaded); }
      sampleLiveParticles();
    },
    awaitPlayback(pending) {
      playbackLoad = "cold";
      pending.then(loaded => actor.attachPlayback(loaded), (loadFailure: unknown) => {
        if (!alive) return;
        failure = failureText(loadFailure, "the emitter actor playback could not be loaded");
        destroy("playback-failed");
      });
    },
    update(frameSeconds) {
      if (!alive || !(frameSeconds > 0)) return;
      if (spawn.lifeSpan !== null) {
        lifeSpanRemainingSeconds = Math.fround(lifeSpanRemainingSeconds! - Math.fround(frameSeconds));
        ticks += 1;
        if (lifeSpanEnded()) { destroy("life-span"); return; }
      }
      followTrail();
      elapsedSeconds += frameSeconds;
      if (playback === null) { followAttachment(); return; }
      playback.advance(frameSeconds);
      followAttachment();
      drawUnlessTheBoneOwnerWentUndrawn(playback);
      sampleLiveParticles();
      if (!playback.playing) destroy("auto-destroy");
    },
    destroy,
    inspection: () => ({
      actorObject: spawn.actorObject, stage: spawn.stage, status: !alive ? "destroyed" : playback === null ? "loading" : "playing", end,
      spawnLocation: pointOf(spawn.spawnLocation), spawnRotation: spawn.spawnRotation,
      attachBone: spawn.attachment === null ? null : { boneName: spawn.attachment.boneName, fixtureBoneName: spawn.attachment.fixture.boneName,
        fixtureBoneIndex: spawn.attachment.fixture.boneIndex, lost: attachmentLost, ownerUndrawnUpdates },
      trailOwnerLost: spawn.trail === null ? null : trailOwnerLost,
      location: pointOf(pose.position),
      lifeSpan: spawn.lifeSpan === null ? null : { ...spawn.lifeSpan, remainingSeconds: lifeSpanRemainingSeconds!, ticks },
      adjustLife, particles: { peakLiveParticles, drawnFrames }, playbackLoad, playbackAttachedAfterSeconds, drawScaleAppliedToParticles: false, particleDtScaledBySpeedRate: true, failure,
      gaps: [...spawn.gaps, ...spawn.attachment === null ? [] : [skillEffectBoneRotationOrthoRotationAssumedGap, skillEffectAttachPlacementPreviousFrameDrawGap],
        ...playbackLoad === "cold" ? [skillEffectColdLoadLatencyGap] : [],
        ...playbackAttachedAfterSeconds !== null && playbackAttachedAfterSeconds > 0 ? [skillEffectLateAttachGap] : []],
    }),
  };
  return actor;
}
