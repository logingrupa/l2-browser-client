import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { SkillCastStageNotice } from "../animation/skillCastAnimationWiring";
import { skillCatalogKey, type NativeCatalogIndex, type NativeCatalogLookup } from "../assets/native/nativeCatalogIndex";
import { drawNativeSessionSeed } from "../assets/native/nativeSessionSeed";
import type { WorldEvent } from "../world/worldTypes";
import { lookupCastSkill, type CastSkillIndex } from "./castSkillIndex";
import { createEffectResourceCache, loadCastSkillEffectBundle, simulatedEffectEmitterClasses, type EffectBundle, type EffectComponent } from "./nativeEffectComponents";
import { loadEmitterActorPlayback, type EmitterActorPlayback } from "./particles/render/emitterActorPlayback";
import { createPreparedSkillEffectPlaybacks, type SkillEffectPlaybackPreparationFailure } from "./preparedSkillEffectPlaybacks";
import { unspawnedSkillEffectActorLocation, type SkillDispatchEffectActor, type SkillEffectActorLocation } from "./skillDispatchEffectActor";
import {
  startSkillDispatchEffectCast, type SkillDispatchEffectCast, type SkillDispatchEffectCastInspection, type SkillDispatchEffectCastRelease,
  type SkillDispatchEffectSources,
} from "./skillDispatchEffectCast";
import { skillDispatchActorPlacements, skillDispatchPlacementInspection, type SkillDispatchActorPlacement } from "./skillDispatchPlacements";
import { recordedSkillEffectPlacements, type SkillEffectPlacement } from "./skillEffectPlacements";

export type SkillCastEvent = Extract<WorldEvent, { readonly type: "skill-cast" }>;

export interface SkillCastPresentationContext {
  readonly scene: Scene;
  readonly catalogIndex: NativeCatalogIndex;
  readonly castSkillIndex: CastSkillIndex;
  readonly anchors: (entityId: string) => TransformNode | null;
  readonly dispatch: Omit<SkillDispatchEffectSources, "adopt">;
  readonly signal: AbortSignal;
}

export interface SkillCastNotDrawn { readonly object: string; readonly reason: string }

export interface SkillCastInspection {
  readonly key: string;
  readonly casterId: string;
  readonly targetId: string | null;
  readonly catalogStatus: NativeCatalogLookup["status"];
  readonly reason: string | null;
  readonly emitterActors: number;
  readonly placements: readonly SkillEffectPlacement[];
  readonly notDrawn: readonly SkillCastNotDrawn[];
  readonly featureGaps: readonly string[];
  readonly namedGaps: readonly string[];
}

export interface SkillEffectBundlePreloadFailure {
  readonly key: string;
  readonly failure: string;
}

export interface SkillCastEffectsInspection {
  readonly casts: number;
  readonly liveActors: number;
  readonly preparedActorPlaybacks: readonly string[];
  readonly playbackPreparationFailures: readonly SkillEffectPlaybackPreparationFailure[];
  readonly bundlePreloadFailures: readonly SkillEffectBundlePreloadFailure[];
  readonly lastCast: SkillDispatchEffectCastInspection | null;
}

export interface SkillCastPresentation {
  prepare(skillId: number, level: number): void;
  present(event: SkillCastEvent): Promise<SkillCastInspection>;
  observeStage(notice: SkillCastStageNotice): void;
  initEffectActorFollower(event: SkillCastEvent): () => SkillEffectActorLocation;
  effectsInspection(): SkillCastEffectsInspection;
  advance(elapsedSeconds: number): void;
  dispose(): void;
}

interface CasterPresentation {
  readonly event: SkillCastEvent;
  readonly controller: AbortController;
  readonly playbacks: EmitterActorPlayback[];
  readonly dispatch: SkillDispatchEffectCast;
  bundleManifestSha256: string | null;
}

export const skillEffectPlacementUnresolvedReason = "skill-effect-placement-unresolved";
export const skillCastSupersededReason = "skill-cast-superseded";
const dispatchActorEmittersUnportedReason = "skill-effect-dispatch-actor-emitters-unported";

function unportedEmitterClassReason(emitterClass: string): string {
  return `emitter-class-unported:${emitterClass}`;
}

function anchorUnavailableReason(placement: SkillEffectPlacement): string {
  return `skill-effect-anchor-unavailable:${placement.side}`;
}

function failureMessage(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

function simulatedComponentsOf(bundle: EffectBundle, actorObject: string): EffectComponent[] {
  return bundle.manifest.components.filter(component => component.actor === actorObject && simulatedEffectEmitterClasses.has(component.class));
}

function drawableDispatchPlacements(bundle: EffectBundle): readonly SkillDispatchActorPlacement[] {
  return skillDispatchActorPlacements(bundle.manifest).map(placed => placed.status === "placed" && simulatedComponentsOf(bundle, placed.actorObject).length === 0
    ? { status: "unplaced", actorObject: placed.actorObject, stage: placed.placement.stage, reason: dispatchActorEmittersUnportedReason } : placed);
}

export function createSkillCastPresentation(context: SkillCastPresentationContext): SkillCastPresentation {
  const { scene, catalogIndex, castSkillIndex, anchors, signal } = context;
  const presentationsByCaster = new Map<string, CasterPresentation>();
  const liveActors = new Set<SkillDispatchEffectActor>();
  const dispatchSources: SkillDispatchEffectSources = { ...context.dispatch, adopt: actor => { if (actor.alive) liveActors.add(actor); } };
  const effectResources = createEffectResourceCache();
  const preparedPlaybacks = createPreparedSkillEffectPlaybacks((bundle, actorObject, actorSignal) => loadEmitterActorPlayback(scene, bundle,
    { actorObject, emitterObjects: simulatedComponentsOf(bundle, actorObject).map(component => component.object), sessionSeed: drawNativeSessionSeed() },
    actorSignal));
  const preloadLifetime = new AbortController(), bundlePreloadFailures = new Map<string, SkillEffectBundlePreloadFailure>();
  let disposed = false, dispatchCasts = 0, latestDispatch: SkillDispatchEffectCast | null = null;
  let latestPreloadKey: string | null = null, preloadedManifestSha256: string | null = null;

  const releaseCaster = (casterId: string, release: SkillDispatchEffectCastRelease) => {
    const presentation = presentationsByCaster.get(casterId);
    if (!presentation) return;
    presentationsByCaster.delete(casterId);
    presentation.dispatch.release(release);
    presentation.controller.abort();
    for (const playback of presentation.playbacks.splice(0)) playback.dispose();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    for (const casterId of [...presentationsByCaster.keys()]) releaseCaster(casterId, "released");
    for (const actor of [...liveActors].reverse()) actor.destroy("presentation-released");
    liveActors.clear();
    preloadLifetime.abort();
    bundlePreloadFailures.clear();
    preparedPlaybacks.dispose();
  };
  signal.addEventListener("abort", dispose, { once: true });
  if (signal.aborted) dispose();

  async function startPlacements(bundle: EffectBundle, event: SkillCastEvent, presentation: CasterPresentation,
    placements: readonly SkillEffectPlacement[], dispatchPlacements: readonly SkillDispatchActorPlacement[], notDrawn: SkillCastNotDrawn[]) {
    for (const actor of bundle.manifest.actors) {
      const components = bundle.manifest.components.filter(component => component.actor === actor.object);
      const actorPlacements = placements.filter(placement => placement.actorObject === actor.object);
      const actorDispatch = dispatchPlacements.filter(placement => placement.actorObject === actor.object);
      if (actorPlacements.length === 0 && actorDispatch.length === 0) {
        for (const component of components) notDrawn.push({ object: component.object, reason: skillEffectPlacementUnresolvedReason });
        continue;
      }
      for (const unplaced of actorDispatch) if (unplaced.status === "unplaced") notDrawn.push({ object: actor.object, reason: unplaced.reason });
      const simulated = simulatedComponentsOf(bundle, actor.object);
      for (const component of components) if (!simulated.includes(component)) notDrawn.push({ object: component.object, reason: unportedEmitterClassReason(component.class) });
      if (simulated.length === 0) continue;
      for (const placement of actorPlacements) {
        const anchorEntityId = placement.side === "caster" ? event.casterId : event.targetId ?? null;
        const anchor = anchorEntityId === null ? null : anchors(anchorEntityId);
        if (!anchor) { notDrawn.push({ object: actor.object, reason: anchorUnavailableReason(placement) }); continue; }
        let playback: EmitterActorPlayback;
        try {
          playback = await loadEmitterActorPlayback(scene, bundle,
            { actorObject: actor.object, emitterObjects: simulated.map(component => component.object), sessionSeed: drawNativeSessionSeed() },
            presentation.controller.signal);
        } catch (failure) {
          presentation.controller.signal.throwIfAborted();
          notDrawn.push({ object: actor.object, reason: failureMessage(failure) });
          continue;
        }
        if (presentation.controller.signal.aborted) { playback.dispose(); presentation.controller.signal.throwIfAborted(); }
        presentation.playbacks.push(playback);
        playback.root.parent = anchor;
        playback.start();
      }
    }
  }

  const prepareDispatchPlaybacks = (key: string, bundle: EffectBundle): readonly SkillDispatchActorPlacement[] => {
    bundlePreloadFailures.delete(key);
    const dispatchPlacements = drawableDispatchPlacements(bundle);
    preparedPlaybacks.prepare(bundle, dispatchPlacements.flatMap(placed => placed.status === "placed" ? [placed.actorObject] : []));
    return dispatchPlacements;
  };

  const replacePreloadedBundle = (bundle: EffectBundle) => {
    const previous = preloadedManifestSha256;
    preloadedManifestSha256 = bundle.manifestSha256;
    if (previous === null || previous === bundle.manifestSha256) return;
    if ([...presentationsByCaster.values()].some(presentation => presentation.bundleManifestSha256 === previous)) return;
    preparedPlaybacks.releaseBundlePlaybacks(previous);
  };

  const readyDispatch = (key: string, bundle: EffectBundle, presentation: CasterPresentation): readonly SkillDispatchActorPlacement[] => {
    presentation.bundleManifestSha256 = bundle.manifestSha256;
    const dispatchPlacements = prepareDispatchPlaybacks(key, bundle);
    presentation.dispatch.placementsReady(dispatchPlacements, (actorObject, actorSignal) => preparedPlaybacks.take(bundle, actorObject, actorSignal));
    return dispatchPlacements;
  };

  return {
    prepare(skillId, level) {
      const key = skillCatalogKey(skillId, level);
      if (disposed || catalogIndex.lookup(key).status !== "converted") return;
      latestPreloadKey = key;
      const record = lookupCastSkill(castSkillIndex, skillId, level);
      if (!record) {
        bundlePreloadFailures.set(key, { key, failure: `${key} is converted in the catalog index but has no effect component record` });
        return;
      }
      void loadCastSkillEffectBundle(record, effectResources, preloadLifetime.signal).then(bundle => {
        if (disposed || latestPreloadKey !== key) return;
        replacePreloadedBundle(bundle);
        prepareDispatchPlaybacks(key, bundle);
      }, (failure: unknown) => { if (!disposed) bundlePreloadFailures.set(key, { key, failure: failureMessage(failure) }); });
    },
    async present(event) {
      if (disposed) throw new Error("Skill cast presentation: the presentation is disposed.");
      const key = skillCatalogKey(event.skillId, event.level);
      const lookup = catalogIndex.lookup(key);
      const answered = { key, casterId: event.casterId, targetId: event.targetId ?? null, catalogStatus: lookup.status };
      if (lookup.status !== "converted") {
        return { ...answered, reason: lookup.reason, emitterActors: 0, placements: [], notDrawn: [], featureGaps: [], namedGaps: [] };
      }
      const record = lookupCastSkill(castSkillIndex, event.skillId, event.level);
      if (!record) throw new Error(`Skill cast presentation: ${key} is converted in the catalog index but has no effect component record.`);
      releaseCaster(event.casterId, "superseded");
      const dispatch = startSkillDispatchEffectCast({ cast: ++dispatchCasts, casterId: event.casterId, targetId: event.targetId ?? null,
        skill: `${event.skillId}:${event.level}` }, dispatchSources);
      latestDispatch = dispatch;
      const presentation: CasterPresentation = { event, controller: new AbortController(), playbacks: [], dispatch, bundleManifestSha256: null };
      presentationsByCaster.set(event.casterId, presentation);
      const notDrawn: SkillCastNotDrawn[] = [];
      let placements: readonly SkillEffectPlacement[] = [], placedDispatchActors = 0;
      try {
        const bundle = await loadCastSkillEffectBundle(record, effectResources, presentation.controller.signal);
        presentation.controller.signal.throwIfAborted();
        const locatePlacements = recordedSkillEffectPlacements(bundle.manifest), dispatchPlacements = readyDispatch(key, bundle, presentation);
        const placedDispatch = dispatchPlacements.flatMap(placed => placed.status === "placed" ? [placed] : []);
        placedDispatchActors = placedDispatch.length;
        placements = [...locatePlacements, ...placedDispatch.map(skillDispatchPlacementInspection)];
        await startPlacements(bundle, event, presentation, locatePlacements, dispatchPlacements, notDrawn);
      } catch (failure) {
        if (!presentation.controller.signal.aborted) {
          if (presentationsByCaster.get(event.casterId) === presentation) releaseCaster(event.casterId, "released");
          throw failure;
        }
        return { ...answered, reason: skillCastSupersededReason, emitterActors: 0, placements, notDrawn, featureGaps: [], namedGaps: lookup.namedGaps };
      }
      const featureGaps = [...new Set(presentation.playbacks.flatMap(playback => playback.inspect().featureGaps))].sort();
      return { ...answered, reason: null, emitterActors: presentation.playbacks.length + placedDispatchActors, placements, notDrawn, featureGaps,
        namedGaps: lookup.namedGaps };
    },
    observeStage(notice) {
      if (disposed || "stagesUnavailable" in notice) return;
      const presentation = presentationsByCaster.get(notice.event.casterId);
      if (presentation?.event === notice.event) presentation.dispatch.observe(notice.transition);
    },
    initEffectActorFollower(event) {
      const presentation = presentationsByCaster.get(event.casterId);
      if (presentation?.event !== event) return () => unspawnedSkillEffectActorLocation;
      const { dispatch } = presentation;
      return () => dispatch.initEffectActorLocation();
    },
    effectsInspection: () => ({ casts: dispatchCasts, liveActors: [...liveActors].filter(actor => actor.alive).length,
      preparedActorPlaybacks: preparedPlaybacks.preparedActorObjects(), playbackPreparationFailures: preparedPlaybacks.preparationFailures(),
      bundlePreloadFailures: [...bundlePreloadFailures.values()], lastCast: latestDispatch?.inspection() ?? null }),
    advance(elapsedSeconds) {
      if (disposed) return;
      for (const presentation of presentationsByCaster.values()) {
        for (const playback of presentation.playbacks) playback.advance(elapsedSeconds);
        presentation.dispatch.update(elapsedSeconds);
      }
      for (const actor of [...liveActors]) {
        actor.update(elapsedSeconds);
        if (!actor.alive) liveActors.delete(actor);
      }
    },
    dispose,
  };
}
