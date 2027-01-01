import type { Scene } from "@babylonjs/core/scene";
import type { SkillCastStageNotice } from "../animation/skillCastAnimationWiring";
import { skillCatalogKey, type NativeCatalogIndex, type NativeCatalogLookup } from "../assets/native/nativeCatalogIndex";
import { drawNativeSessionSeed } from "../assets/native/nativeSessionSeed";
import type { WorldEvent } from "../world/worldTypes";
import { lookupCastSkill, skillEffectDispatchPathOf, type CastSkillIndex, type SkillEffectComponentIdentity, type SkillEffectDispatchPath } from "./castSkillIndex";
import { skillEffectBoneAttachOpenGaps } from "./locateEffectGapNames";
import { locateEffectAttachUnportedReason } from "./locateEffectSpawns";
import {
  createEffectResourceCache, effectPrimitiveTextureUnresolvedReason, loadCastSkillEffectBundle, simulatedEffectEmitterClasses, type EffectBundle, type EffectComponent,
} from "./nativeEffectComponents";
import { loadEmitterActorPlayback } from "./particles/render/emitterActorPlayback";
import { EmitterRecordError, parseEmitterActorRecord, parseEmitterRecord } from "./particles/sim/emitterRecords";
import { listUnportedEmitterFeatures } from "./particles/sim/particleEmitter";
import { createPreparedSkillEffectPlaybacks, type SkillEffectPlaybackPreparationFailure } from "./preparedSkillEffectPlaybacks";
import { failedSkillEffectActorSpawn, type SkillDispatchEffectActor, type SkillEffectActorLocation } from "./skillDispatchEffectActor";
import {
  startSkillDispatchEffectCast, type SkillDispatchEffectCast, type SkillDispatchEffectCastInspection, type SkillDispatchEffectCastRelease,
  type SkillDispatchEffectSources,
} from "./skillDispatchEffectCast";
import { skillDispatchActorPlacements, skillDispatchPlacementInspection, type SkillDispatchActorPlacement } from "./skillDispatchPlacements";
import {
  locateEffectPlacementInspection, recordedLocateEffectPlacements, type LocateEffectPlacement, type LocateEffectPlacementRead, type SkillEffectPlacement,
} from "./skillEffectPlacements";

export type SkillCastEvent = Extract<WorldEvent, { readonly type: "skill-cast" }>;

export interface SkillCastPresentationContext {
  readonly scene: Scene;
  readonly catalogIndex: NativeCatalogIndex;
  readonly castSkillIndex: CastSkillIndex;
  readonly dispatch: Omit<SkillDispatchEffectSources, "adopt">;
  readonly signal: AbortSignal;
  readonly packetKeepsRunningCast: (event: SkillCastEvent) => boolean;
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
  readonly supersededCastsAwaitingTheirEnd: number;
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
  effectDispatchPath(skill: SkillEffectComponentIdentity): SkillEffectDispatchPath;
  effectsInspection(): SkillCastEffectsInspection;
  advance(elapsedSeconds: number): void;
  dispose(): void;
}

interface CasterPresentation {
  readonly event: SkillCastEvent;
  readonly controller: AbortController;
  readonly dispatch: SkillDispatchEffectCast;
  bundleManifestSha256: string | null;
}

interface StagePlacements {
  readonly dispatch: readonly SkillDispatchActorPlacement[];
  readonly locateReads: readonly LocateEffectPlacementRead[];
  readonly locate: readonly LocateEffectPlacement[];
  readonly featureGaps: readonly string[];
  readonly boneAttachGaps: readonly string[];
}

type ActorEmitterFeatureRead =
  | { readonly status: "parsed"; readonly featureGaps: readonly string[] }
  | { readonly status: "unparsed"; readonly reason: string };

const skillEffectPlacementUnresolvedReason = "skill-effect-placement-unresolved";
const skillCastSupersededReason = "skill-cast-superseded";
export const skillCastPacketKeepsRunningCastReason = "skill-cast-packet-keeps-running-cast:no-NActionStop-dead-caster-type-0-negative-hit-time-or-no-row:RW-12.1";
const dispatchActorEmittersUnportedReason = "skill-effect-dispatch-actor-emitters-unported";
const initEffectActorPresentationAbsentReason = "skill-effect-init-actor-presentation-absent";

function unportedEmitterClassReason(emitterClass: string): string {
  return `emitter-class-unported:${emitterClass}`;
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

function locateReadActorObject(read: LocateEffectPlacementRead): string {
  return read.status === "placed" ? read.placement.actorObject : read.actorObject;
}

function readActorEmitterFeatures(bundle: EffectBundle, actorObject: string): ActorEmitterFeatureRead {
  try {
    const actor = bundle.manifest.actors.find(row => row.object === actorObject)!;
    parseEmitterActorRecord({ object: actor.object, properties: actor.properties ?? {}, effectiveProperties: actor.effectiveProperties });
    return { status: "parsed", featureGaps: simulatedComponentsOf(bundle, actorObject).flatMap(component => listUnportedEmitterFeatures(parseEmitterRecord(component))
      .map(feature => `${component.object} ${feature.reason}`)) };
  } catch (failure) {
    if (!(failure instanceof EmitterRecordError)) throw failure;
    return { status: "unparsed", reason: failure.message };
  }
}

function stagePlacementsOf(bundle: EffectBundle): StagePlacements {
  const featureReadsByActor = new Map<string, ActorEmitterFeatureRead>();
  const featureReadOf = (actorObject: string): ActorEmitterFeatureRead => {
    const known = featureReadsByActor.get(actorObject);
    if (known) return known;
    const read = readActorEmitterFeatures(bundle, actorObject);
    featureReadsByActor.set(actorObject, read);
    return read;
  };
  const dispatch = drawableDispatchPlacements(bundle).map((placed): SkillDispatchActorPlacement => {
    if (placed.status !== "placed") return placed;
    const featureRead = featureReadOf(placed.actorObject);
    return featureRead.status === "parsed" ? placed : { status: "unplaced", actorObject: placed.actorObject, stage: placed.placement.stage, reason: featureRead.reason };
  });
  let boneAttachRefused = false;
  const locateReads = recordedLocateEffectPlacements(bundle.manifest).map((read): LocateEffectPlacementRead => {
    if (read.status !== "placed") return read;
    const { actorObject, sourceStage } = read.placement, attachUnportedReason = locateEffectAttachUnportedReason(read.placement);
    if (attachUnportedReason !== null) { boneAttachRefused = true; return { status: "unplaced", actorObject, sourceStage, reason: attachUnportedReason }; }
    const featureRead = featureReadOf(actorObject);
    return featureRead.status === "parsed" ? read : { status: "unplaced", actorObject, sourceStage, reason: featureRead.reason };
  });
  const featureGaps = [...new Set([...featureReadsByActor.values()].flatMap(read => read.status === "parsed" ? read.featureGaps : []))].sort();
  return { dispatch, locateReads, featureGaps, boneAttachGaps: boneAttachRefused ? skillEffectBoneAttachOpenGaps : [],
    locate: locateReads.flatMap(read => read.status === "placed" && simulatedComponentsOf(bundle, read.placement.actorObject).length > 0 ? [read.placement] : []) };
}

function drawnActorObjectsOf(placements: StagePlacements): string[] {
  return [...new Set([...placements.dispatch.flatMap(placed => placed.status === "placed" ? [placed.actorObject] : []),
    ...placements.locate.map(placement => placement.actorObject)])];
}

function notDrawnOf(bundle: EffectBundle, placements: StagePlacements): SkillCastNotDrawn[] {
  const notDrawn: SkillCastNotDrawn[] = [];
  for (const actor of bundle.manifest.actors) {
    const components = bundle.manifest.components.filter(component => component.actor === actor.object);
    const locateReads = placements.locateReads.filter(read => locateReadActorObject(read) === actor.object);
    const dispatchPlacements = placements.dispatch.filter(placed => placed.actorObject === actor.object);
    if (locateReads.length === 0 && dispatchPlacements.length === 0) {
      for (const component of components) notDrawn.push({ object: component.object, reason: skillEffectPlacementUnresolvedReason });
      continue;
    }
    for (const read of locateReads) if (read.status === "unplaced") notDrawn.push({ object: actor.object, reason: read.reason });
    for (const placed of dispatchPlacements) if (placed.status === "unplaced") notDrawn.push({ object: actor.object, reason: placed.reason });
    for (const component of components) {
      const reason = simulatedEffectEmitterClasses.has(component.class) ? effectPrimitiveTextureUnresolvedReason(component) : unportedEmitterClassReason(component.class);
      if (reason !== null) notDrawn.push({ object: component.object, reason });
    }
  }
  return notDrawn;
}

export function createSkillCastPresentation(context: SkillCastPresentationContext): SkillCastPresentation {
  const { scene, catalogIndex, castSkillIndex, signal } = context;
  const presentationsByCaster = new Map<string, CasterPresentation>();
  const presentationsAwaitingTheirEnd = new Set<CasterPresentation>();
  const liveActors = new Set<SkillDispatchEffectActor>();
  const dispatchSources: SkillDispatchEffectSources = { ...context.dispatch, adopt: actor => { if (actor.alive) liveActors.add(actor); } };
  const effectResources = createEffectResourceCache();
  const preparedPlaybacks = createPreparedSkillEffectPlaybacks((bundle, actorObject, actorSignal) => loadEmitterActorPlayback(scene, bundle,
    { actorObject, emitterObjects: simulatedComponentsOf(bundle, actorObject).map(component => component.object), sessionSeed: drawNativeSessionSeed() },
    actorSignal));
  const preloadLifetime = new AbortController(), bundlePreloadFailures = new Map<string, SkillEffectBundlePreloadFailure>();
  let disposed = false, dispatchCasts = 0, latestDispatch: SkillDispatchEffectCast | null = null;
  let latestPreloadKey: string | null = null, preloadedManifestSha256: string | null = null;

  const releasePresentation = (presentation: CasterPresentation, release: SkillDispatchEffectCastRelease) => {
    presentationsAwaitingTheirEnd.delete(presentation);
    presentation.dispatch.release(release);
    presentation.controller.abort();
  };

  const releaseCaster = (casterId: string, release: SkillDispatchEffectCastRelease) => {
    const presentation = presentationsByCaster.get(casterId);
    if (!presentation) return;
    presentationsByCaster.delete(casterId);
    releasePresentation(presentation, release);
  };

  const supersedeCaster = (casterId: string) => {
    const presentation = presentationsByCaster.get(casterId);
    if (!presentation) return;
    presentationsByCaster.delete(casterId);
    if (!presentation.dispatch.started || presentation.dispatch.ended) releasePresentation(presentation, "superseded");
    else presentationsAwaitingTheirEnd.add(presentation);
  };

  const livePresentations = () => [...presentationsByCaster.values(), ...presentationsAwaitingTheirEnd];

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    for (const casterId of [...presentationsByCaster.keys()]) releaseCaster(casterId, "released");
    for (const presentation of [...presentationsAwaitingTheirEnd]) releasePresentation(presentation, "released");
    for (const actor of [...liveActors].reverse()) actor.destroy("presentation-released");
    liveActors.clear();
    preloadLifetime.abort();
    bundlePreloadFailures.clear();
    preparedPlaybacks.dispose();
  };
  signal.addEventListener("abort", dispose, { once: true });
  if (signal.aborted) dispose();

  const prepareStagePlaybacks = (key: string, bundle: EffectBundle): StagePlacements => {
    bundlePreloadFailures.delete(key);
    const placements = stagePlacementsOf(bundle);
    preparedPlaybacks.prepare(bundle, drawnActorObjectsOf(placements));
    return placements;
  };

  const replacePreloadedBundle = (bundle: EffectBundle) => {
    const previous = preloadedManifestSha256;
    preloadedManifestSha256 = bundle.manifestSha256;
    if (previous === null || previous === bundle.manifestSha256) return;
    if (livePresentations().some(presentation => presentation.bundleManifestSha256 === previous)) return;
    preparedPlaybacks.releaseBundlePlaybacks(previous);
  };

  const readyStagePlacements = (key: string, bundle: EffectBundle, presentation: CasterPresentation): StagePlacements => {
    presentation.bundleManifestSha256 = bundle.manifestSha256;
    const placements = prepareStagePlaybacks(key, bundle);
    presentation.dispatch.placementsReady(placements.dispatch, placements.locate, (actorObject, actorSignal) => preparedPlaybacks.take(bundle, actorObject, actorSignal));
    return placements;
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
        prepareStagePlaybacks(key, bundle);
      }).catch((failure: unknown) => { if (!disposed) bundlePreloadFailures.set(key, { key, failure: failureMessage(failure) }); });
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
      if (context.packetKeepsRunningCast(event)) {
        return { ...answered, reason: skillCastPacketKeepsRunningCastReason, emitterActors: 0, placements: [], notDrawn: [], featureGaps: [], namedGaps: lookup.namedGaps };
      }
      supersedeCaster(event.casterId);
      const dispatch = startSkillDispatchEffectCast({ cast: ++dispatchCasts, casterId: event.casterId, targetId: event.targetId ?? null,
        skill: `${event.skillId}:${event.level}` }, dispatchSources);
      latestDispatch = dispatch;
      const presentation: CasterPresentation = { event, controller: new AbortController(), dispatch, bundleManifestSha256: null };
      presentationsByCaster.set(event.casterId, presentation);
      let bundle: EffectBundle, stagePlacements: StagePlacements;
      try {
        bundle = await loadCastSkillEffectBundle(record, effectResources, presentation.controller.signal);
        presentation.controller.signal.throwIfAborted();
        stagePlacements = readyStagePlacements(key, bundle, presentation);
      } catch (failure) {
        if (!presentation.controller.signal.aborted) {
          if (presentationsByCaster.get(event.casterId) === presentation) releaseCaster(event.casterId, "released");
          else if (presentationsAwaitingTheirEnd.has(presentation)) releasePresentation(presentation, "released");
          throw failure;
        }
        return { ...answered, reason: skillCastSupersededReason, emitterActors: 0, placements: [], notDrawn: [], featureGaps: [], namedGaps: lookup.namedGaps };
      }
      const placedDispatch = stagePlacements.dispatch.flatMap(placed => placed.status === "placed" ? [placed] : []);
      const placements: SkillEffectPlacement[] = [
        ...stagePlacements.locateReads.flatMap(read => read.status === "placed" ? [locateEffectPlacementInspection(read.placement)] : []),
        ...placedDispatch.map(skillDispatchPlacementInspection)];
      return { ...answered, reason: null, emitterActors: placedDispatch.length + stagePlacements.locate.length, placements,
        notDrawn: notDrawnOf(bundle, stagePlacements), featureGaps: stagePlacements.featureGaps, namedGaps: [...lookup.namedGaps, ...stagePlacements.boneAttachGaps] };
    },
    observeStage(notice) {
      if (disposed || "stagesUnavailable" in notice) return;
      const presentation = livePresentations().find(live => live.event === notice.event);
      if (presentation === undefined) return;
      presentation.dispatch.observe(notice.transition);
      if (presentationsAwaitingTheirEnd.has(presentation) && presentation.dispatch.ended) releasePresentation(presentation, "superseded");
    },
    initEffectActorFollower(event) {
      const presentation = presentationsByCaster.get(event.casterId);
      if (presentation?.event !== event) {
        const absent = failedSkillEffectActorSpawn(initEffectActorPresentationAbsentReason);
        return () => absent;
      }
      const { dispatch } = presentation;
      return () => dispatch.initEffectActorLocation();
    },
    effectDispatchPath: skill => skillEffectDispatchPathOf(castSkillIndex, skill),
    effectsInspection: () => ({ casts: dispatchCasts, liveActors: [...liveActors].filter(actor => actor.alive).length,
      supersededCastsAwaitingTheirEnd: presentationsAwaitingTheirEnd.size,
      preparedActorPlaybacks: preparedPlaybacks.preparedActorObjects(), playbackPreparationFailures: preparedPlaybacks.preparationFailures(),
      bundlePreloadFailures: [...bundlePreloadFailures.values()], lastCast: latestDispatch?.inspection() ?? null }),
    advance(elapsedSeconds) {
      if (disposed) return;
      for (const presentation of livePresentations()) presentation.dispatch.update(elapsedSeconds);
      for (const actor of [...liveActors]) {
        actor.update(elapsedSeconds);
        if (!actor.alive) liveActors.delete(actor);
      }
    },
    dispose,
  };
}
