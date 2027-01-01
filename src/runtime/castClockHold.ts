import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import type { SkillCastAnimationWiring, SkillCastScheduleInspection } from "../animation/skillCastAnimationWiring";
import type { SkillCastClockStop } from "../animation/skillCastClockStop";
import { refreshParticleMeshBounds } from "../effects/particles/render/particleInstances";
import {
  skillEffectColdLoadLatencyGap, skillEffectLateAttachGap, visibleMeshesOfSkillEffectActor, type SkillDispatchEffectActorInspection,
} from "../effects/skillDispatchEffectActor";
import type { SkillDispatchEffectCastInspection } from "../effects/skillDispatchEffectCast";
import type { SkillCastEffectsOutcome } from "./skillCastWiring";

export interface CastClockHoldRequest {
  readonly stop: SkillCastClockStop;
  readonly drawnActorObject: string | null;
}

export interface HeldParticleMesh {
  readonly meshId: string;
  readonly instances: number;
  readonly worldExtent: readonly [number, number, number];
}

export interface SkillEffectActorFirstDraw {
  readonly castSeconds: number;
  readonly castClockStepSeconds: number;
}

export interface HeldSkillEffectActor {
  readonly actorObject: string;
  readonly stage: SkillDispatchEffectActorInspection["stage"];
  readonly stageCastSeconds: number | null;
  readonly firstDraw: SkillEffectActorFirstDraw | null;
  readonly playbackLoad: SkillDispatchEffectActorInspection["playbackLoad"];
  readonly playbackAttachedAfterSeconds: number | null;
  readonly playbackGaps: readonly string[];
  readonly status: SkillDispatchEffectActorInspection["status"];
  readonly lifeSpanRemainingSeconds: number | null;
  readonly liveParticles: number;
  readonly particleMeshes: readonly HeldParticleMesh[];
}

export interface HeldCastFrame<FrameCopy> {
  readonly castSeconds: number;
  readonly frameId: number;
  readonly framesHeldBeforeDrawn: number;
  readonly effectActors: readonly HeldSkillEffectActor[];
  readonly frameCopy: FrameCopy;
}

export interface CastClockHoldSources {
  readonly animation: Pick<SkillCastAnimationWiring, "holdClock" | "releaseClock" | "clockStopReached" | "inspection">;
  effects(): SkillCastEffectsOutcome;
}

export interface CastClockHolds<FrameCopy> {
  hold(request: CastClockHoldRequest): Promise<HeldCastFrame<FrameCopy>>;
  release(): void;
}

function lastDispatchCastOf(effects: SkillCastEffectsOutcome): SkillDispatchEffectCastInspection | null {
  return "lastCast" in effects ? effects.lastCast : null;
}

function heldParticleMesh(mesh: Mesh): HeldParticleMesh {
  const box = refreshParticleMeshBounds(mesh), extent = box.maximumWorld.subtract(box.minimumWorld);
  return { meshId: mesh.id, instances: mesh.thinInstanceCount, worldExtent: [extent.x, extent.y, extent.z] };
}

type ScheduledCast = Extract<SkillCastScheduleInspection, { status: "scheduled" }>;

function stageCastSecondsOf(schedule: ScheduledCast, stage: SkillDispatchEffectActorInspection["stage"]): number | null {
  return schedule.transitions.find(transition => transition.kind === stage)?.atSeconds ?? null;
}

const playbackTimingGaps: readonly string[] = [skillEffectColdLoadLatencyGap, skillEffectLateAttachGap];

function heldEffectActor(scene: Scene, schedule: ScheduledCast, actor: SkillDispatchEffectActorInspection, firstDraw: SkillEffectActorFirstDraw | null): HeldSkillEffectActor {
  const particleMeshes = actor.status === "playing" ? visibleMeshesOfSkillEffectActor(scene, actor.actorObject).map(heldParticleMesh) : [];
  return { actorObject: actor.actorObject, stage: actor.stage, stageCastSeconds: stageCastSecondsOf(schedule, actor.stage), firstDraw,
    playbackLoad: actor.playbackLoad, playbackAttachedAfterSeconds: actor.playbackAttachedAfterSeconds,
    playbackGaps: actor.gaps.filter(gap => playbackTimingGaps.includes(gap)),
    status: actor.status, lifeSpanRemainingSeconds: actor.lifeSpan?.remainingSeconds ?? null,
    liveParticles: particleMeshes.reduce((sum, mesh) => sum + mesh.instances, 0), particleMeshes };
}

function skillEffectActorIsDrawn(scene: Scene, actorObject: string): boolean {
  const meshes = visibleMeshesOfSkillEffectActor(scene, actorObject);
  return meshes.length > 0 && meshes.every(mesh => mesh.isReady(true));
}

function drawnActorIsReady(scene: Scene, dispatchCast: SkillDispatchEffectCastInspection | null, actorObject: string | null): boolean {
  if (actorObject === null) return true;
  if (dispatchCast === null) throw new Error(`${actorObject} has no skill dispatch effect cast to spawn in.`);
  const unplaced = dispatchCast.unplaced.find(candidate => candidate.actorObject === actorObject);
  if (unplaced !== undefined) throw new Error(`${actorObject} was not placed at ${unplaced.stage}: ${unplaced.reason}`);
  const actor = dispatchCast.actors.filter(candidate => candidate.actorObject === actorObject).at(-1);
  if (actor === undefined && dispatchCast.status === "loading") return false;
  if (actor === undefined) {
    throw new Error(`${actorObject} was not spawned by the held stop of dispatch cast ${dispatchCast.cast} (${dispatchCast.status}): ${dispatchCast.gaps.join(", ")}`);
  }
  if (actor.status === "loading") return false;
  if (actor.status === "destroyed") throw new Error(`${actorObject} ended (${actor.end}) while the cast clock was held${actor.failure === null ? "" : `: ${actor.failure}`}`);
  return visibleMeshesOfSkillEffectActor(scene, actorObject).every(mesh => mesh.isReady(true));
}

function firstDrawKey(dispatchCast: SkillDispatchEffectCastInspection, actorIndex: number): string {
  return `${dispatchCast.cast}:${actorIndex}`;
}

export function createCastClockHolds<FrameCopy>(scene: Scene, sources: CastClockHoldSources, copyFrame: () => FrameCopy): CastClockHolds<FrameCopy> {
  const engine = scene.getEngine();
  const firstDraws = new Map<string, SkillEffectActorFirstDraw>();
  let abandonPending: ((failure: Error) => void) | null = null, firstDrawRecorder: Observer<Scene> | null = null;
  let previousFrameCastClock: { readonly played: number; readonly castSeconds: number } | null = null;
  const recordFirstDraws = () => {
    const animation = sources.animation.inspection(), schedule = animation.schedule, dispatchCast = lastDispatchCastOf(sources.effects());
    if (schedule?.status !== "scheduled") return;
    const castSeconds = schedule.castSeconds;
    const castClockStepSeconds = castSeconds - (previousFrameCastClock?.played === animation.played ? previousFrameCastClock.castSeconds : 0);
    previousFrameCastClock = { played: animation.played, castSeconds };
    if (dispatchCast === null) return;
    dispatchCast.actors.forEach((actor, actorIndex) => {
      const key = firstDrawKey(dispatchCast, actorIndex);
      if (!firstDraws.has(key) && actor.status === "playing" && skillEffectActorIsDrawn(scene, actor.actorObject)) firstDraws.set(key, { castSeconds, castClockStepSeconds });
    });
  };
  const heldEffectActorsOf = (schedule: ScheduledCast, dispatchCast: SkillDispatchEffectCastInspection | null) => dispatchCast === null ? []
    : dispatchCast.actors.map((actor, actorIndex) => heldEffectActor(scene, schedule, actor, firstDraws.get(firstDrawKey(dispatchCast, actorIndex)) ?? null));
  const hold = (request: CastClockHoldRequest) => new Promise<HeldCastFrame<FrameCopy>>((resolve, reject) => {
    abandonPending?.(new Error("A new cast clock hold superseded this hold."));
    sources.animation.holdClock(request.stop);
    firstDrawRecorder ??= scene.onBeforeRenderObservable.add(recordFirstDraws);
    let framesHeldBeforeDrawn = 0, drawnFrame: Omit<HeldCastFrame<FrameCopy>, "frameCopy"> | null = null;
    const watchFrame = () => {
      drawnFrame = null;
      const schedule = sources.animation.inspection().schedule;
      if (schedule?.status === "gap") throw new Error(`The cast has no schedule: ${schedule.reason}`);
      if (schedule?.status !== "scheduled" || !sources.animation.clockStopReached()) return;
      const dispatchCast = lastDispatchCastOf(sources.effects());
      if (!drawnActorIsReady(scene, dispatchCast, request.drawnActorObject)) { framesHeldBeforeDrawn += 1; return; }
      drawnFrame = { castSeconds: schedule.castSeconds, frameId: scene.getFrameId(), framesHeldBeforeDrawn, effectActors: heldEffectActorsOf(schedule, dispatchCast) };
    };
    const beforeRender = scene.onBeforeRenderObservable.add(() => {
      try { watchFrame(); } catch (failure) { settle(); reject(failure); }
    });
    const endFrame = engine.onEndFrameObservable.add(() => {
      if (drawnFrame === null) return;
      const frame = drawnFrame;
      settle();
      try { resolve({ ...frame, frameCopy: copyFrame() }); } catch (failure) { reject(failure); }
    });
    const settle = () => {
      scene.onBeforeRenderObservable.remove(beforeRender);
      engine.onEndFrameObservable.remove(endFrame);
      abandonPending = null;
    };
    abandonPending = failure => { settle(); reject(failure); };
  });
  return {
    hold,
    release() {
      abandonPending?.(new Error("The cast clock hold was released."));
      sources.animation.releaseClock();
      scene.onBeforeRenderObservable.remove(firstDrawRecorder);
      firstDrawRecorder = null;
      previousFrameCastClock = null;
      firstDraws.clear();
    },
  };
}
