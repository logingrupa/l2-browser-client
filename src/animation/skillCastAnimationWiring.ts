import type { NativeClipPreviewHub } from "../assets/native/nativeClipPreview";
import { readNativeAnimationFamilyClips, type NativeAnimationFamilyClips } from "../assets/native/nativeAnimationFamilyClips";
import { resolveEquippedWeaponAnimType } from "../assets/native/nativeWeaponAnimType";
import type { ServedSkillCastTables } from "../assets/native/servedSkillCastTables";
import type { SkillMagicTypeRead } from "../assets/native/skillgrpCastColumns";
import { selectSkillAnimation, type SkillAnimationSelection } from "../assets/native/skillAnimationSelection";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import type { SkillCastEvent } from "../effects/skillCastPresentation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity } from "../world/worldTypes";
import type { ActorClipPlayRequest } from "./actorClipPlayback";
import {
  scheduleSkillCastSlice, skillCastInitRefusal, skillCastScheduleGaps, skillClipTweenSeconds, skillHitTimeNegativeRefusal, skillMagicTypeOfCastStyle,
  startSkillCastStages, type SkillCastSliceSchedule, type SkillCastStageRunner, type SkillCastStageTransition,
} from "./skillCastSchedule";

export interface SkillCastAnimationContext {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly casterId: string;
  readonly casterPackage: AssetPackage;
  readonly casterEquipment: () => WorldEntity["equipment"];
  readonly tables: Pick<ServedSkillCastTables, "animationTokenOfSkill" | "magicTypeOfSkill" | "handnessOfItem">;
  readonly clips: Pick<NativeClipPreviewHub, "play" | "actorClipListing" | "previewClock">;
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

export type SkillCastStageNotice =
  | { readonly event: SkillCastEvent; readonly transition: SkillCastStageTransition }
  | { readonly event: SkillCastEvent; readonly stagesUnavailable: string };

type SkillCastInit =
  | { readonly status: "ready"; readonly magicType: number }
  | { readonly status: "refused"; readonly reason: string }
  | { readonly status: "unread"; readonly reason: string };

type SkillCastSelectionRead = { readonly token: string | null; readonly selection: SkillAnimationSelection; readonly init: SkillCastInit };

type SkillCastPlayOutcome =
  | { readonly status: "started" }
  | { readonly status: "init-refused"; readonly reason: string }
  | { readonly status: "unscheduled"; readonly reason: string }
  | { readonly status: "refused"; readonly reason: string };

export interface SkillCastAnimationWiring {
  inspection(): SkillCastAnimationInspection;
  subscribeStages(listener: (notice: SkillCastStageNotice) => void): () => void;
  update(): void;
  release(): void;
}

function failureText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

const unstagedCasterPawnFlag = null;
const selectedSkillAnimationSliceCount = 1;

function castInitOf(event: SkillCastEvent, castStyle: SkillMagicTypeRead): SkillCastInit {
  if (event.hitTimeMilliseconds < 0) return { status: "refused", reason: skillHitTimeNegativeRefusal };
  if (castStyle.status === "unresolved") return { status: "refused", reason: castStyle.reason };
  const magicType = skillMagicTypeOfCastStyle(castStyle.magicType, unstagedCasterPawnFlag, selectedSkillAnimationSliceCount);
  if (magicType.status === "refused") return magicType;
  const targetRefusal = skillCastInitRefusal(magicType.magicType, event.targetId !== undefined);
  return targetRefusal === null ? { status: "ready", magicType: magicType.magicType } : { status: "refused", reason: targetRefusal };
}

function playRequestOf(schedule: SkillCastSliceSchedule, selection: Extract<SkillAnimationSelection, { status: "selected" }>): ActorClipPlayRequest {
  const followedBy = selection.postWait.status === "selected" ? { clip: selection.postWait.clip, rate: 1, tweenSeconds: skillClipTweenSeconds } : null;
  return { rate: schedule.playRate, tweenSeconds: schedule.tweenSeconds, followedBy };
}

export function wireSkillCastAnimation(context: SkillCastAnimationContext): SkillCastAnimationWiring {
  let casts = 0, played = 0, released = false, activeRunner: SkillCastStageRunner | null = null, activeEvent: SkillCastEvent | null = null;
  const stageListeners = new Set<(notice: SkillCastStageNotice) => void>();
  const announce = (notice: SkillCastStageNotice) => { for (const listener of [...stageListeners]) listener(notice); };
  const announceStages = (event: SkillCastEvent, transitions: readonly SkillCastStageTransition[]) => {
    for (const transition of transitions) announce({ event, transition });
  };
  let latest: Omit<SkillCastAnimationInspection, "casts" | "played" | "schedule"> = { skill: null, token: null, selection: null };
  let latestSchedule: SkillCastScheduleInspection | null = null;
  let families: NativeAnimationFamilyClips | string | null = null;
  const casterFamilies = (): NativeAnimationFamilyClips | string => {
    if (families === null) {
      try { families = readNativeAnimationFamilyClips(context.casterPackage); } catch (failure) { families = `skill-anim-families-unavailable:${failureText(failure)}`; }
    }
    return families;
  };
  const selectionOf = async (event: SkillCastEvent): Promise<SkillCastSelectionRead> => {
    const [castStyle, token, weaponType] = await Promise.all([context.tables.magicTypeOfSkill(event.skillId, event.level),
      context.tables.animationTokenOfSkill(event.skillId, event.level), resolveEquippedWeaponAnimType(context.casterEquipment(), context.tables.handnessOfItem)]);
    const init = castInitOf(event, castStyle);
    if (token.status === "unresolved") return { token: null, selection: { status: "gap", reason: token.reason }, init };
    const loadedFamilies = casterFamilies();
    if (typeof loadedFamilies === "string") return { token: token.token, selection: { status: "gap", reason: loadedFamilies }, init };
    return { token: token.token, selection: selectSkillAnimation(token.token, weaponType, loadedFamilies), init };
  };
  const scheduleOf = (event: SkillCastEvent, clipName: string, magicType: number) => {
    const listing = context.clips.actorClipListing(event.casterId);
    if (listing === null) return { status: "gap" as const, reason: "skill-anim-caster-clips-unlisted" };
    const clip = listing.clips.find(listed => listed.name === clipName);
    return clip ? scheduleSkillCastSlice(clip, event.hitTimeMilliseconds / 1000, magicType) : { status: "gap" as const, reason: `skill-anim-clip-unlisted:${clipName}` };
  };
  const play = (event: SkillCastEvent, selection: Extract<SkillAnimationSelection, { status: "selected" }>, magicType: number): SkillCastPlayOutcome => {
    const read = scheduleOf(event, selection.clip, magicType);
    if (read.status === "gap") { latestSchedule = read; return { status: "unscheduled", reason: read.reason }; }
    const refusal = context.clips.play(event.casterId, selection.clip, playRequestOf(read.schedule, selection));
    if (refusal !== null) return { status: "refused", reason: `skill-anim-play-refused:${refusal}` };
    played += 1;
    activeRunner = startSkillCastStages(read.schedule, event.targetId !== undefined);
    activeEvent = event;
    latestSchedule = { ...read.schedule, status: "scheduled", transitions: activeRunner.transitions, gaps: skillCastScheduleGaps };
    announceStages(event, activeRunner.transitions);
    return { status: "started" };
  };
  const refuseInit = (reason: string): SkillCastPlayOutcome => {
    latestSchedule = { status: "gap", reason };
    return { status: "init-refused", reason };
  };
  const present = (event: SkillCastEvent) => {
    const cast = ++casts, skill = `${event.skillId}:${event.level}`;
    activeRunner = null;
    activeEvent = null;
    latest = { skill, token: null, selection: null };
    latestSchedule = null;
    void selectionOf(event).catch((failure: unknown): SkillCastSelectionRead => {
      const reason = `skill-anim-read-failed:${failureText(failure)}`;
      return { token: null, selection: { status: "gap", reason }, init: { status: "unread", reason } };
    }).then(({ token, selection, init }) => {
      if (released || cast !== casts) return;
      const outcome: SkillCastPlayOutcome = init.status === "refused" ? refuseInit(init.reason)
        : init.status === "unread" ? { status: "unscheduled", reason: init.reason }
          : selection.status === "selected" ? play(event, selection, init.magicType) : { status: "unscheduled", reason: selection.reason };
      latest = { skill, token, selection: outcome.status === "refused" ? { status: "gap", reason: outcome.reason } : selection };
      if (outcome.status !== "started") announce({ event, stagesUnavailable: outcome.reason });
    });
  };
  const unsubscribe = context.adapter.subscribe(event => {
    if (!released && event.type === "skill-cast" && event.casterId === context.casterId) present(event);
  });
  return {
    inspection: () => ({ casts, played, ...latest, schedule: latestSchedule }),
    subscribeStages(listener) { stageListeners.add(listener); return () => { stageListeners.delete(listener); }; },
    update() {
      if (released || activeRunner === null || activeEvent === null || activeRunner.ended) return;
      announceStages(activeEvent, activeRunner.observe(context.clips.previewClock(context.casterId)));
    },
    release() { if (released) return; released = true; unsubscribe(); stageListeners.clear(); },
  };
}
