import type { SkillCastAnimationWiring } from "../animation/skillCastAnimationWiring";
import { skillCatalogKey, type NativeCatalogIndex } from "../assets/native/nativeCatalogIndex";
import { readSkillSoundRowCatalog } from "../audio/skillSoundRowSelection";
import { wireSkillSoundStages, type SkillSoundStages, type SkillSoundStagesContext } from "../audio/skillSoundStages";
import { loadSpawnedActorSounds } from "../audio/spawnedActorSoundCues";
import { followTriggerShotActionAttacks } from "../audio/triggerShotActionAttack";
import { skillEffectDispatchPathWithoutIndex, type SkillEffectComponentIdentity } from "../effects/castSkillIndex";
import { failedSkillEffectActorSpawn } from "../effects/skillDispatchEffectActor";
import type { SkillCastEffectsInspection, SkillCastInspection, SkillCastPresentation } from "../effects/skillCastPresentation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEvent } from "../world/worldTypes";

export type SkillCastPresentationOutcome =
  | { readonly status: "presented"; readonly key: string; readonly inspection: SkillCastInspection }
  | { readonly status: "failed"; readonly key: string; readonly failure: unknown }
  | { readonly status: "unavailable"; readonly key: string; readonly reason: string };

export interface SkillCastPresentations {
  subscribe(listener: (outcome: SkillCastPresentationOutcome) => void): () => void;
  release(): void;
}

export type SkillCastSoundSources = Pick<SkillSoundStagesContext, "rows" | "loadRowBundle" | "mixer" | "casterLocation" | "casterMeshClass" | "listener"
  | "nowSeconds">;

const skillCastPresentationMissingReason = "no skill cast presentation";

export const skillEffectPreloadTriggerSandboxPickerGap = "skill-effect-preload-trigger-sandbox-picker:no-skill-list-event";

export type SkillCastEffectsOutcome = SkillCastEffectsInspection & { readonly preloadTriggerGaps: readonly string[] } | { readonly unavailable: string };

export interface SkillCastWiringContext {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly casterId: string;
  readonly animation: SkillCastAnimationWiring;
  readonly presentation: Pick<SkillCastPresentation, "prepare" | "present" | "observeStage" | "initEffectActorFollower" | "effectDispatchPath" | "effectsInspection"
    | "advance"> | null;
  readonly presentationFailure: string | null;
  readonly sound: SkillCastSoundSources;
  readonly packetKeepsRunningCast: SkillSoundStagesContext["packetKeepsRunningCast"];
  readonly triggerShotActionAttack: (cast: Extract<WorldEvent, { readonly type: "skill-cast" }>) => void;
}

export interface SkillCastWiring {
  readonly presentations: SkillCastPresentations;
  readonly animation: SkillCastAnimationWiring;
  readonly sound: SkillSoundStages;
  effects(): SkillCastEffectsOutcome;
  prepareSkill(skillId: number, level: number): void;
  update(elapsedSeconds: number): void;
  release(): void;
}

export function servedSkillSoundRows(catalogIndex: Pick<NativeCatalogIndex, "keys" | "lookup">,
  signal: AbortSignal): Pick<SkillCastSoundSources, "rows" | "loadRowBundle"> {
  return { rows: readSkillSoundRowCatalog(catalogIndex), loadRowBundle: entityCatalogKey => loadSpawnedActorSounds(entityCatalogKey, catalogIndex, signal) };
}

export function presentSkillCasts(adapter: Pick<GameWorldAdapter, "subscribe">, presentation: Pick<SkillCastPresentation, "present"> | null,
  presentationFailure: string | null): SkillCastPresentations {
  const listeners = new Set<(outcome: SkillCastPresentationOutcome) => void>();
  let latestCast = 0, released = false;
  const publish = (cast: number, outcome: SkillCastPresentationOutcome) => {
    if (released || cast !== latestCast) return;
    for (const listener of [...listeners]) listener(outcome);
  };
  const unsubscribe = adapter.subscribe(event => {
    if (released || event.type !== "skill-cast") return;
    const cast = ++latestCast, key = skillCatalogKey(event.skillId, event.level);
    if (!presentation) { publish(cast, { status: "unavailable", key, reason: presentationFailure ?? skillCastPresentationMissingReason }); return; }
    void presentation.present(event).then(inspection => publish(cast, { status: "presented", key, inspection }),
      (failure: unknown) => publish(cast, { status: "failed", key, failure }));
  });
  return {
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    release() { if (released) return; released = true; unsubscribe(); listeners.clear(); },
  };
}

export function wireSkillCast(context: SkillCastWiringContext): SkillCastWiring {
  const { presentation, presentationFailure, animation } = context;
  const presentations = presentSkillCasts(context.adapter, presentation, presentationFailure);
  const unfollowAnimationCasts = animation.followSkillCasts(context.adapter);
  const unsubscribeEffectStages = presentation === null ? () => undefined : animation.subscribeStages(notice => presentation.observeStage(notice));
  const effectDispatchPath = (skill: SkillEffectComponentIdentity) => presentation === null
    ? skillEffectDispatchPathWithoutIndex(presentationFailure ?? skillCastPresentationMissingReason) : presentation.effectDispatchPath(skill);
  const unfollowTriggerShotActionAttacks = followTriggerShotActionAttacks(animation, effectDispatchPath, context.triggerShotActionAttack);
  const sound = wireSkillSoundStages({ ...context.sound, adapter: context.adapter, casterId: context.casterId, packetKeepsRunningCast: context.packetKeepsRunningCast,
    stageTransitions: animation,
    initEffectActorFollower: event => {
      if (presentation !== null) return presentation.initEffectActorFollower(event);
      const unavailable = failedSkillEffectActorSpawn(presentationFailure ?? skillCastPresentationMissingReason);
      return () => unavailable;
    },
    effectDispatchPath });
  return {
    presentations,
    animation,
    sound,
    effects: () => presentation === null ? { unavailable: presentationFailure ?? skillCastPresentationMissingReason }
      : { ...presentation.effectsInspection(), preloadTriggerGaps: [skillEffectPreloadTriggerSandboxPickerGap] },
    prepareSkill(skillId, level) { presentation?.prepare(skillId, level); },
    update(elapsedSeconds) { animation.update(elapsedSeconds); presentation?.advance(elapsedSeconds); sound.update(); },
    release() { sound.release(); unfollowTriggerShotActionAttacks(); unsubscribeEffectStages(); unfollowAnimationCasts(); presentations.release(); },
  };
}
