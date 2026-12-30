import type { NativeClipPreviewHub } from "../assets/native/nativeClipPreview";
import { memoizedAnimationFamilyClipsOrReason } from "../assets/native/nativeAnimationFamilyClips";
import { resolveEquippedWeaponAnimType } from "../assets/native/nativeWeaponAnimType";
import type { ServedSkillCastTables } from "../assets/native/servedSkillCastTables";
import type { SkillMagicTypeRead } from "../assets/native/skillgrpCastColumns";
import {
  overrideLastSkillAnimationSlice, selectSkillAnimation, type SkillAnimationLastSliceOverride, type SkillAnimationPostWait, type SkillAnimationSelection,
  type SkillAnimationSlice,
} from "../assets/native/skillAnimationSelection";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import type { SkillCastEvent } from "../effects/skillCastPresentation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity } from "../world/worldTypes";
import { keepSequenceAfterClip, type ActorClip, type ActorClipFollower, type ActorClipListing, type ActorClipPlayRequest } from "./actorClipPlayback";
import { skillCastTurnAimOf, type SkillCastCasterTurn } from "./skillCastCasterTurn";
import {
  scheduleSkillCast, skillCastInitRefusal, skillCastScheduleGaps, skillClipTweenSeconds, skillHitTimeNegativeRefusal, skillMagicTypeOfCastStyle,
  type SkillCastSchedule, type SkillCastScheduleRead,
} from "./skillCastSchedule";
import { skillCastClockStep, skillCastClockStopReached, skillCastClockStopRefusal, type SkillCastClockStop } from "./skillCastClockStop";
import { magicStopWaitPoseBlendGapOf, magicStopWaitRequestClipsOf, type MagicStopWaitRequestClip } from "./skillCastMagicStopWaitRequest";
import { loadingSelectionDroppedAtNativeActionStopGap, skillCastNativeActionStopGaps } from "./skillCastNativeActionStopGaps";
import { startSkillCastStages, type SkillCastStageRunner, type SkillCastStageTransition, type SkillCastStopReason } from "./skillCastStageRunner";

export interface SkillCastAnimationContext {
  readonly casterId: string;
  readonly casterPackage: AssetPackage;
  readonly casterEquipment: () => WorldEntity["equipment"];
  readonly tables: Pick<ServedSkillCastTables, "animationTokenOfSkill" | "magicTypeOfSkill" | "handnessOfItem">;
  readonly clips: Pick<NativeClipPreviewHub, "play" | "actorClipListing" | "previewClock">;
  readonly casterTurn: SkillCastCasterTurn;
  readonly casterLastSliceOverride: SkillAnimationLastSliceOverride;
}

export type SkillCastScheduleInspection =
  | (SkillCastSchedule & { readonly status: "scheduled"; readonly transitions: readonly SkillCastStageTransition[]; readonly castSeconds: number;
    readonly gaps: readonly string[] })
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

type SkillCastInit = { readonly status: "ready"; readonly magicType: number } | { readonly status: "refused"; readonly reason: string };

type SkillCastSelectionRead = { readonly token: string | null; readonly selection: SkillAnimationSelection; readonly init: SkillCastInit;
  readonly magicStopWaitRequestClips: readonly MagicStopWaitRequestClip[] };

type SkillCastPlayOutcome =
  | { readonly status: "started" }
  | { readonly status: "init-refused"; readonly reason: string }
  | { readonly status: "unscheduled"; readonly reason: string }
  | { readonly status: "refused"; readonly reason: string };

type SelectedSkillAnimation = Extract<SkillAnimationSelection, { status: "selected" }>;

interface ActiveSkillCast {
  readonly cast: number;
  readonly event: SkillCastEvent;
  readonly schedule: SkillCastSchedule;
  readonly postWait: SkillAnimationPostWait;
  readonly runner: SkillCastStageRunner;
  readonly magicStopWaitRequestClips: readonly MagicStopWaitRequestClip[];
  readonly scheduleGaps: string[];
  playingClip: string | null;
}

export interface SkillCastAnimationWiring {
  inspection(): SkillCastAnimationInspection;
  subscribeStages(listener: (notice: SkillCastStageNotice) => void): () => void;
  update(elapsedSeconds: number): void;
  holdClock(stop: SkillCastClockStop): void;
  releaseClock(): void;
  clockStep(frameSeconds: number): number;
  clockStopReached(): boolean;
  followSkillCasts(adapter: Pick<GameWorldAdapter, "subscribe">): () => void;
  stopNativeAction(): void;
  release(): void;
}

function failureText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

function castInitOf(event: SkillCastEvent, castStyle: SkillMagicTypeRead): SkillCastInit {
  if (event.hitTimeMilliseconds < 0) return { status: "refused", reason: skillHitTimeNegativeRefusal };
  if (castStyle.status === "unresolved") return { status: "refused", reason: castStyle.reason };
  const magicType = skillMagicTypeOfCastStyle(castStyle.magicType);
  if (magicType.status === "refused") return magicType;
  const targetRefusal = skillCastInitRefusal(magicType.magicType, event.targetId !== undefined);
  return targetRefusal === null ? { status: "ready", magicType: magicType.magicType } : { status: "refused", reason: targetRefusal };
}

function postWaitFollowerOf(postWait: SkillAnimationPostWait): ActorClipFollower {
  if (postWait.status === "keep-current") return keepSequenceAfterClip;
  return postWait.status === "selected" ? { clip: postWait.clip, rate: 1, tweenSeconds: skillClipTweenSeconds } : null;
}

function playRequestOfSlice(schedule: SkillCastSchedule, sliceIndex: number, postWait: SkillAnimationPostWait): ActorClipPlayRequest {
  const slice = schedule.slices[sliceIndex]!, lastSlice = sliceIndex === schedule.slices.length - 1;
  return { rate: schedule.playRate, tweenSeconds: slice.tweenSeconds, loop: slice.loop, followedBy: lastSlice ? postWaitFollowerOf(postWait) : null };
}

function listedSlice(slice: SkillAnimationSlice, listing: ActorClipListing): SkillAnimationSlice<ActorClip> {
  if (slice.status === "zeroed") return slice;
  const clip = listing.clips.find(listed => listed.name === slice.clip);
  return clip ? { key: slice.key, status: "bound", clip } : { key: slice.key, status: "zeroed", reason: `skill-anim-clip-unlisted:${slice.clip}` };
}

export function wireSkillCastAnimation(context: SkillCastAnimationContext): SkillCastAnimationWiring {
  let casts = 0, played = 0, selectionGeneration = 0, released = false, active: ActiveSkillCast | null = null, clockStop: SkillCastClockStop | null = null;
  let loadingSelection: SkillCastEvent | null = null;
  const stageListeners = new Set<(notice: SkillCastStageNotice) => void>();
  const announce = (notice: SkillCastStageNotice) => { for (const listener of [...stageListeners]) listener(notice); };
  const announceStages = (event: SkillCastEvent, transitions: readonly SkillCastStageTransition[]) => {
    for (const transition of transitions) announce({ event, transition });
  };
  let latest: Omit<SkillCastAnimationInspection, "casts" | "played" | "schedule"> = { skill: null, token: null, selection: null };
  let latestSchedule: SkillCastScheduleInspection | null = null;
  const casterFamilies = memoizedAnimationFamilyClipsOrReason(context.casterPackage, "skill-anim-families-unavailable");
  const selectionOf = async (event: SkillCastEvent): Promise<SkillCastSelectionRead> => {
    const [castStyle, token, weaponType] = await Promise.all([context.tables.magicTypeOfSkill(event.skillId, event.level),
      context.tables.animationTokenOfSkill(event.skillId, event.level), resolveEquippedWeaponAnimType(context.casterEquipment(), context.tables.handnessOfItem, "player")]);
    const init = castInitOf(event, castStyle);
    if (token.status === "unresolved") return { token: null, selection: { status: "gap", reason: token.reason }, init, magicStopWaitRequestClips: [] };
    const loadedFamilies = casterFamilies();
    if (typeof loadedFamilies === "string") return { token: token.token, selection: { status: "gap", reason: loadedFamilies }, init, magicStopWaitRequestClips: [] };
    return { token: token.token, selection: selectSkillAnimation(token.token, weaponType, loadedFamilies), init,
      magicStopWaitRequestClips: weaponType.status === "resolved" ? magicStopWaitRequestClipsOf(weaponType.weaponType, loadedFamilies) : [] };
  };
  const scheduleOf = (event: SkillCastEvent, selection: SelectedSkillAnimation, magicType: number): SkillCastScheduleRead => {
    const listing = context.clips.actorClipListing(event.casterId);
    if (listing === null) return { status: "gap", reason: "skill-anim-caster-clips-unlisted" };
    const slices = overrideLastSkillAnimationSlice(selection.slices, context.casterLastSliceOverride).map(slice => listedSlice(slice, listing));
    return scheduleSkillCast({ slices, flexibleSlice: selection.flexibleSlice }, event.hitTimeMilliseconds / 1000, magicType);
  };
  const playSlice = (event: SkillCastEvent, schedule: SkillCastSchedule, sliceIndex: number, postWait: SkillAnimationPostWait): string | null => {
    const clip = schedule.slices[sliceIndex]!.clip;
    if (clip === null) return null;
    const refusal = context.clips.play(event.casterId, clip, playRequestOfSlice(schedule, sliceIndex, postWait));
    return refusal === null ? null : `skill-anim-play-refused:${refusal}`;
  };
  const play = (event: SkillCastEvent, selection: SelectedSkillAnimation, magicType: number,
    magicStopWaitRequestClips: readonly MagicStopWaitRequestClip[]): SkillCastPlayOutcome => {
    const read = scheduleOf(event, selection, magicType);
    if (read.status === "gap") { latestSchedule = read; return { status: "unscheduled", reason: read.reason }; }
    const refusal = playSlice(event, read.schedule, 0, selection.postWait);
    if (refusal !== null) return { status: "refused", reason: refusal };
    played += 1;
    const runner = startSkillCastStages(read.schedule, event.targetId !== undefined, magicType);
    const turnAim = skillCastTurnAimOf(magicType, event.targetId);
    const gaps = [...skillCastScheduleGaps, ...skillCastNativeActionStopGaps, ...turnAim.gap === null ? [] : [turnAim.gap]];
    active = { cast: played, event, schedule: read.schedule, postWait: selection.postWait, runner, magicStopWaitRequestClips, scheduleGaps: gaps,
      playingClip: read.schedule.slices[0]!.clip };
    context.casterTurn.start(turnAim.targetEntityId);
    latestSchedule = { ...read.schedule, status: "scheduled", transitions: runner.transitions, get castSeconds() { return runner.castSeconds; }, gaps };
    announceStages(event, runner.transitions);
    return { status: "started" };
  };
  const finishLoopedSliceStillPlaying = ({ event, schedule, postWait }: ActiveSkillCast) => {
    const playingClip = context.clips.previewClock(event.casterId)?.clip ?? null;
    if (playingClip === null || !schedule.slices.some(slice => slice.loop && slice.clip === playingClip)) return;
    context.clips.play(event.casterId, playingClip, { rate: schedule.playRate, tweenSeconds: 0, loop: false, followedBy: postWaitFollowerOf(postWait) });
  };
  const stopActiveCast = (reason: SkillCastStopReason) => {
    if (active === null) return;
    const cast = active, stopped = cast.runner.stop(reason);
    if (stopped === null) return;
    if (reason === "superseded") finishLoopedSliceStillPlaying(cast);
    const waitPoseBlendGap = reason === "native-action-stop" ? magicStopWaitPoseBlendGapOf(cast.playingClip, cast.magicStopWaitRequestClips) : null;
    if (waitPoseBlendGap !== null) cast.scheduleGaps.push(waitPoseBlendGap);
    context.casterTurn.end();
    announce({ event: cast.event, transition: stopped });
  };
  const dropLoadingSelection = () => {
    if (loadingSelection === null) return;
    const event = loadingSelection;
    selectionGeneration += 1;
    loadingSelection = null;
    latestSchedule = { status: "gap", reason: loadingSelectionDroppedAtNativeActionStopGap };
    announce({ event, stagesUnavailable: loadingSelectionDroppedAtNativeActionStopGap });
  };
  const refuseInit = (reason: string): SkillCastPlayOutcome => {
    latestSchedule = { status: "gap", reason };
    return { status: "init-refused", reason };
  };
  const outcomeOf = (event: SkillCastEvent, { selection, init, magicStopWaitRequestClips }: SkillCastSelectionRead): SkillCastPlayOutcome => {
    if (init.status === "refused") return refuseInit(init.reason);
    return selection.status === "selected" ? play(event, selection, init.magicType, magicStopWaitRequestClips) : { status: "unscheduled", reason: selection.reason };
  };
  const present = (event: SkillCastEvent) => {
    casts += 1;
    const generation = ++selectionGeneration, skill = `${event.skillId}:${event.level}`, castIsStale = () => released || generation !== selectionGeneration;
    stopActiveCast("superseded");
    active = null;
    loadingSelection = event;
    latest = { skill, token: null, selection: null };
    latestSchedule = null;
    void selectionOf(event).then(read => {
      if (castIsStale()) return;
      loadingSelection = null;
      const outcome = outcomeOf(event, read);
      latest = { skill, token: read.token, selection: outcome.status === "refused" ? { status: "gap", reason: outcome.reason } : read.selection };
      if (outcome.status !== "started") announce({ event, stagesUnavailable: outcome.reason });
    }, (failure: unknown) => {
      if (castIsStale()) return;
      loadingSelection = null;
      const reason = `skill-anim-read-failed:${failureText(failure)}`;
      latest = { skill, token: null, selection: { status: "gap", reason } };
      announce({ event, stagesUnavailable: reason });
    });
  };
  return {
    inspection: () => ({ casts, played, ...latest, schedule: latestSchedule }),
    subscribeStages(listener) { stageListeners.add(listener); return () => { stageListeners.delete(listener); }; },
    update(elapsedSeconds) {
      if (released || active === null) return;
      const cast = active, { event, schedule, postWait, runner } = cast, endedBeforeFrame = runner.ended;
      const fresh = runner.observe(endedBeforeFrame ? null : context.clips.previewClock(context.casterId), elapsedSeconds);
      for (const transition of fresh) {
        if (transition.kind !== "slice") continue;
        const refusal = playSlice(event, schedule, transition.slice, postWait);
        if (refusal === null) cast.playingClip = transition.clip;
        else latest = { ...latest, selection: { status: "gap", reason: refusal } };
      }
      announceStages(event, fresh);
      if (!endedBeforeFrame && runner.ended) { finishLoopedSliceStillPlaying(cast); context.casterTurn.end(); }
    },
    holdClock(stop) {
      const refusal = skillCastClockStopRefusal(stop, played, active);
      if (refusal !== null) throw new RangeError(refusal);
      clockStop = stop;
    },
    releaseClock() { clockStop = null; },
    clockStep: frameSeconds => skillCastClockStep(clockStop, active, frameSeconds),
    clockStopReached: () => clockStop !== null && skillCastClockStopReached(clockStop, active),
    followSkillCasts: adapter => adapter.subscribe(event => {
      if (!released && event.type === "skill-cast" && event.casterId === context.casterId) present(event);
    }),
    stopNativeAction() {
      if (released) return;
      stopActiveCast("native-action-stop");
      dropLoadingSelection();
    },
    release() {
      if (released) return;
      released = true; clockStop = null; stageListeners.clear();
      if (active !== null && !active.runner.ended) context.casterTurn.end();
    },
  };
}
