import type { NativeClipPreviewHub } from "../assets/native/nativeClipPreview";
import { readNativeAnimationFamilyClips, type NativeAnimationFamilyClips } from "../assets/native/nativeAnimationFamilyClips";
import { resolveEquippedWeaponAnimType } from "../assets/native/nativeWeaponAnimType";
import type { ServedSkillCastTables } from "../assets/native/servedSkillCastTables";
import { selectSkillAnimation, type SkillAnimationSelection } from "../assets/native/skillAnimationSelection";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import type { SkillCastEvent } from "../effects/skillCastPresentation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity } from "../world/worldTypes";
import type { ActorClipPlayRequest } from "./actorClipPlayback";
import {
  scheduleSkillCastSlice, skillCastScheduleGaps, skillClipTweenSeconds, startSkillCastStages,
  type SkillCastClipClock, type SkillCastSliceSchedule, type SkillCastStageRunner, type SkillCastStageTransition,
} from "./skillCastSchedule";

const castSlicesMagicTimerNonZero = true;

export interface SkillCastAnimationContext {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly casterId: string;
  readonly casterPackage: AssetPackage;
  readonly casterEquipment: () => WorldEntity["equipment"];
  readonly casterClock: () => SkillCastClipClock | null;
  readonly tables: Pick<ServedSkillCastTables, "animationTokenOfSkill" | "handnessOfItem">;
  readonly clips: Pick<NativeClipPreviewHub, "play" | "actorClipListing">;
}

export type SkillCastScheduleInspection =
  | (SkillCastSliceSchedule & { readonly status: "scheduled"; readonly transitions: readonly SkillCastStageTransition[]; readonly gaps: readonly string[] })
  | { readonly status: "gap"; readonly reason: string };

export interface SkillCastAnimationInspection {
  readonly casts: number;
  readonly played: number;
  readonly skill: string | null;
  readonly token: string | null;
  readonly selection: SkillAnimationSelection | null;
  readonly schedule: SkillCastScheduleInspection | null;
}

export interface SkillCastStageEvent {
  readonly cast: number;
  readonly event: SkillCastEvent;
  readonly transition: SkillCastStageTransition;
}

export interface SkillCastAnimationWiring {
  inspection(): SkillCastAnimationInspection;
  subscribeStages(listener: (stage: SkillCastStageEvent) => void): () => void;
  update(): void;
  release(): void;
}

interface ActiveSkillCast {
  readonly cast: number;
  readonly event: SkillCastEvent;
  readonly runner: SkillCastStageRunner;
}

function failureText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

function playRequestOf(schedule: SkillCastSliceSchedule, selection: Extract<SkillAnimationSelection, { status: "selected" }>): ActorClipPlayRequest {
  const followedBy = selection.postWait.status === "selected" ? { clip: selection.postWait.clip, rate: 1, tweenSeconds: skillClipTweenSeconds } : null;
  return { rate: schedule.magicSpeed, tweenSeconds: schedule.tweenSeconds, followedBy };
}

export function wireSkillCastAnimation(context: SkillCastAnimationContext): SkillCastAnimationWiring {
  let casts = 0, played = 0, released = false, active: ActiveSkillCast | null = null;
  let latest: Omit<SkillCastAnimationInspection, "casts" | "played" | "schedule"> = { skill: null, token: null, selection: null };
  let latestSchedule: SkillCastScheduleInspection | null = null;
  let families: NativeAnimationFamilyClips | string | null = null;
  const stageListeners = new Set<(stage: SkillCastStageEvent) => void>();
  const publish = (cast: ActiveSkillCast, transitions: readonly SkillCastStageTransition[]) => {
    for (const transition of transitions) for (const listener of [...stageListeners]) listener({ cast: cast.cast, event: cast.event, transition });
  };
  const casterFamilies = (): NativeAnimationFamilyClips | string => {
    if (families === null) {
      try { families = readNativeAnimationFamilyClips(context.casterPackage); } catch (failure) { families = `skill-anim-families-unavailable:${failureText(failure)}`; }
    }
    return families;
  };
  const selectionOf = async (event: SkillCastEvent): Promise<{ token: string | null; selection: SkillAnimationSelection }> => {
    const [token, weaponType] = await Promise.all([context.tables.animationTokenOfSkill(event.skillId, event.level),
      resolveEquippedWeaponAnimType(context.casterEquipment(), context.tables.handnessOfItem)]);
    if (token.status === "unresolved") return { token: null, selection: { status: "gap", reason: token.reason } };
    const loadedFamilies = casterFamilies();
    if (typeof loadedFamilies === "string") return { token: token.token, selection: { status: "gap", reason: loadedFamilies } };
    return { token: token.token, selection: selectSkillAnimation(token.token, weaponType, loadedFamilies) };
  };
  const scheduleOf = (event: SkillCastEvent, clipName: string) => {
    const listing = context.clips.actorClipListing(event.casterId);
    if (listing === null) return { status: "gap" as const, reason: "skill-anim-caster-clips-unlisted" };
    const clip = listing.clips.find(listed => listed.name === clipName);
    return clip ? scheduleSkillCastSlice(clip, event.hitTimeMilliseconds / 1000) : { status: "gap" as const, reason: `skill-anim-clip-unlisted:${clipName}` };
  };
  const play = (cast: number, event: SkillCastEvent, selection: Extract<SkillAnimationSelection, { status: "selected" }>): string | null => {
    const read = scheduleOf(event, selection.clip);
    if (read.status === "gap") { latestSchedule = read; return null; }
    const refusal = context.clips.play(event.casterId, selection.clip, playRequestOf(read.schedule, selection));
    if (refusal !== null) return `skill-anim-play-refused:${refusal}`;
    played += 1;
    active = { cast, event, runner: startSkillCastStages(read.schedule, event.targetId !== undefined) };
    latestSchedule = { ...read.schedule, status: "scheduled", transitions: active.runner.transitions, gaps: skillCastScheduleGaps };
    publish(active, active.runner.transitions);
    return null;
  };
  const present = (event: SkillCastEvent) => {
    const cast = ++casts, skill = `${event.skillId}:${event.level}`;
    if (active !== null) publish(active, active.runner.supersede());
    active = null;
    latest = { skill, token: null, selection: null };
    latestSchedule = null;
    void selectionOf(event).catch((failure: unknown) => ({ token: null, selection: { status: "gap" as const, reason: `skill-anim-read-failed:${failureText(failure)}` } }))
      .then(({ token, selection }) => {
        if (released || cast !== casts) return;
        const refusal = selection.status === "selected" ? play(cast, event, selection) : null;
        latest = { skill, token, selection: refusal === null ? selection : { status: "gap", reason: refusal } };
      });
  };
  const unsubscribe = context.adapter.subscribe(event => {
    if (!released && event.type === "skill-cast" && event.casterId === context.casterId) present(event);
  });
  return {
    inspection: () => ({ casts, played, ...latest, schedule: latestSchedule }),
    subscribeStages(listener) { stageListeners.add(listener); return () => { stageListeners.delete(listener); }; },
    update() {
      if (released || active === null || active.runner.ended) return;
      publish(active, active.runner.observe(context.casterClock(), castSlicesMagicTimerNonZero));
    },
    release() { if (released) return; released = true; unsubscribe(); stageListeners.clear(); },
  };
}
