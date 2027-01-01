import type { NativeClipPreviewHub } from "../assets/native/nativeClipPreview";
import { animationFamilyClipsOrUnavailableReason, memoizedAnimationFamilyClipsOrFailure } from "../assets/native/nativeAnimationFamilyClips";
import { resolveEquippedWeaponAnimType } from "../assets/native/nativeWeaponAnimType";
import type { PawnEquipmentApplyQueue } from "../assets/native/pawnEquipmentApplyQueue";
import type { ServedSkillCastTables } from "../assets/native/servedSkillCastTables";
import type { SkillMagicTypeRead } from "../assets/native/skillgrpCastColumns";
import {
  overrideLastSkillAnimationSlice, selectSkillAnimation, type SkillAnimationLastSliceOverride, type SkillAnimationSelection,
} from "../assets/native/skillAnimationSelection";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import { skillEffectDispatchPathGaps } from "../effects/castSkillIndex";
import type { SkillCastEvent } from "../effects/skillCastPresentation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity } from "../world/worldTypes";
import type { ActorClipPlayRequest } from "./actorClipPlayback";
import type { MeleeAttackAnimation } from "./meleeAttackAnimation";
import { requireServedPawnSpeedRate } from "./servedPawnSpeedRate";
import { skillCastTurnAimOf, type SkillCastCasterTurn } from "./skillCastCasterTurn";
import type { SkillCastHitOffsetAgent, SkillCastHitOffsetAgentRead } from "./skillCastHitOffset";
import {
  bindSkillAnimationSliceToListedClip, castStyleWithoutMagicInfo, scheduleSkillCast, skillCastInitRefusal, skillCastScheduleGaps, skillCastSpeedRateUnservedGap, skillHitTimeNegativeRefusal,
  skillMagicTypeOfCastStyle, type SkillCastSchedule, type SkillCastScheduleRead,
} from "./skillCastSchedule";
import { skillCastClockStep, skillCastClockStopReached, skillCastClockStopRefusal, type SkillCastClockStop } from "./skillCastClockStop";
import {
  magicStopWaitPoseBlendGapOf, magicStopWaitRequestClipsOf, type MagicStopWaitRequestClip,
} from "./skillCastMagicStopWaitRequest";
import {
  loadingSelectionDroppedAtMagicCancelGap, loadingSelectionDroppedAtNativeActionStopGap, skillCastCasterDeadRefusal, skillCastStopGaps,
  supersedingTypeZeroTransientCaseUnportedGap,
} from "./skillCastNativeActionStopGaps";
import { startSkillCastStages, type SkillCastStageRunner, type SkillCastStageTransition, type SkillCastStopReason } from "./skillCastStageRunner";

export interface SkillCastAnimationContext {
  readonly casterId: string;
  readonly casterPackage: AssetPackage;
  readonly casterEquipment: () => WorldEntity["equipment"];
  readonly tables: Pick<ServedSkillCastTables, "animationTokenOfSkill" | "magicTypeOfSkill" | "hitOffsetAgentOfSkill" | "handnessOfItem">;
  readonly clips: Pick<NativeClipPreviewHub, "play" | "actorClipListing" | "previewClock" | "releaseChannelZeroToMovementUpdate">;
  readonly casterTurn: SkillCastCasterTurn;
  readonly casterLastSliceOverride: SkillAnimationLastSliceOverride;
  readonly casterEquipmentApply: Pick<PawnEquipmentApplyQueue, "primeActionEnd" | "addNativeActionHolder">;
  readonly casterMeleeAttack: Pick<MeleeAttackAnimation, "stopNativeAction">;
  readonly casterStopMove: () => void;
  readonly casterDead: () => boolean;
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
  readonly castSpeedRate: number | null;
  readonly supersedingGaps: readonly string[];
}

export type SkillCastStageNotice =
  | { readonly event: SkillCastEvent; readonly transition: SkillCastStageTransition }
  | { readonly event: SkillCastEvent; readonly stagesUnavailable: string };

type SkillCastInit =
  | { readonly status: "ready"; readonly magicType: number; readonly castSpeedRate: number | null; readonly hitOffsetAgent: SkillCastHitOffsetAgent }
  | { readonly status: "refused"; readonly reason: string };

type ReadySkillCastInit = Extract<SkillCastInit, { status: "ready" }>;

interface SkillCastPacketNativeActionStop {
  readonly stops: boolean;
  readonly gap: string | null;
}

type SkillCastSelectionRead = { readonly token: string | null; readonly selection: SkillAnimationSelection; readonly init: SkillCastInit;
  readonly magicStopWaitRequestClips: readonly MagicStopWaitRequestClip[]; readonly packetNativeActionStop: SkillCastPacketNativeActionStop };

type SkillCastSelectionOutcome =
  | { readonly status: "read"; readonly read: SkillCastSelectionRead }
  | { readonly status: "failed"; readonly reason: string };

type SkillCastPlayOutcome =
  | { readonly status: "started" }
  | { readonly status: "init-refused"; readonly reason: string }
  | { readonly status: "unscheduled"; readonly reason: string };

type SelectedSkillAnimation = Extract<SkillAnimationSelection, { status: "selected" }>;

interface ActiveSkillCast {
  readonly cast: number;
  readonly event: SkillCastEvent;
  readonly schedule: SkillCastSchedule;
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
  setServedCastSpeedRate(served: unknown): void;
  stopNativeAction(): void;
  release(): void;
}

function failureText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

function castInitOf(event: SkillCastEvent, castStyle: SkillMagicTypeRead, hitOffsetAgent: SkillCastHitOffsetAgentRead, castSpeedRate: number | null): SkillCastInit {
  if (event.hitTimeMilliseconds < 0) return { status: "refused", reason: skillHitTimeNegativeRefusal };
  if (castStyle.status === "unresolved") return { status: "refused", reason: castStyle.reason };
  if (hitOffsetAgent.status === "unresolved") return { status: "refused", reason: hitOffsetAgent.reason };
  const magicType = skillMagicTypeOfCastStyle(castStyle.magicType, hitOffsetAgent.agent);
  if (magicType.status === "refused") return magicType;
  const refusal = skillCastInitRefusal(magicType.magicType, event.targetId !== undefined, castSpeedRate);
  return refusal === null ? { status: "ready", magicType: magicType.magicType, castSpeedRate, hitOffsetAgent: hitOffsetAgent.agent }
    : { status: "refused", reason: refusal };
}

function packetNativeActionStopOf(event: SkillCastEvent, castStyle: SkillMagicTypeRead): SkillCastPacketNativeActionStop {
  if (event.hitTimeMilliseconds < 0 || castStyle.status === "unresolved") return { stops: false, gap: null };
  return castStyle.magicType === castStyleWithoutMagicInfo ? { stops: false, gap: supersedingTypeZeroTransientCaseUnportedGap } : { stops: true, gap: null };
}

function playRequestOfSlice(schedule: SkillCastSchedule, sliceIndex: number): ActorClipPlayRequest {
  const slice = schedule.slices[sliceIndex]!;
  return { rate: schedule.playRate, tweenSeconds: slice.tweenSeconds, loop: slice.loop };
}

export function wireSkillCastAnimation(context: SkillCastAnimationContext): SkillCastAnimationWiring {
  const supersedingGaps: string[] = [];
  let casts = 0, played = 0, droppedSelections = 0, released = false, active: ActiveSkillCast | null = null, clockStop: SkillCastClockStop | null = null;
  let pendingSelections: SkillCastEvent[] = [], castSpeedRate: number | null = null, packetsInArrivalOrder: Promise<void> = Promise.resolve();
  const stageListeners = new Set<(notice: SkillCastStageNotice) => void>();
  const removeNativeActionHolder = context.casterEquipmentApply.addNativeActionHolder(() =>
    pendingSelections.length > 0 || (active !== null && !active.runner.ended));
  const announce = (notice: SkillCastStageNotice) => { for (const listener of [...stageListeners]) listener(notice); };
  const announceStages = (event: SkillCastEvent, transitions: readonly SkillCastStageTransition[]) => {
    for (const transition of transitions) announce({ event, transition });
  };
  let latest: Omit<SkillCastAnimationInspection, "casts" | "played" | "schedule" | "castSpeedRate" | "supersedingGaps"> = { skill: null, token: null, selection: null };
  let latestSchedule: SkillCastScheduleInspection | null = null;
  const casterFamilies = animationFamilyClipsOrUnavailableReason(memoizedAnimationFamilyClipsOrFailure(context.casterPackage), "skill-anim");
  const selectionOf = async (event: SkillCastEvent, castSpeedRateAtCast: number | null): Promise<SkillCastSelectionRead> => {
    const [castStyle, hitOffsetAgent, token, weaponType] = await Promise.all([context.tables.magicTypeOfSkill(event.skillId, event.level),
      context.tables.hitOffsetAgentOfSkill(event.skillId, event.level), context.tables.animationTokenOfSkill(event.skillId, event.level),
      resolveEquippedWeaponAnimType(context.casterEquipment(), context.tables.handnessOfItem, "player")]);
    const init = castInitOf(event, castStyle, hitOffsetAgent, castSpeedRateAtCast), packetNativeActionStop = packetNativeActionStopOf(event, castStyle);
    if (token.status === "unresolved") return { token: null, selection: { status: "gap", reason: token.reason }, init, magicStopWaitRequestClips: [], packetNativeActionStop };
    const loadedFamilies = casterFamilies();
    if (typeof loadedFamilies === "string") {
      return { token: token.token, selection: { status: "gap", reason: loadedFamilies }, init, magicStopWaitRequestClips: [], packetNativeActionStop };
    }
    return { token: token.token, selection: selectSkillAnimation(token.token, weaponType, loadedFamilies), init, packetNativeActionStop,
      magicStopWaitRequestClips: weaponType.status === "resolved" ? magicStopWaitRequestClipsOf(weaponType.weaponType, loadedFamilies) : [] };
  };
  const scheduleOf = (event: SkillCastEvent, selection: SelectedSkillAnimation, init: ReadySkillCastInit): SkillCastScheduleRead => {
    const listing = context.clips.actorClipListing(event.casterId);
    if (listing === null) return { status: "gap", reason: "skill-anim-caster-clips-unlisted" };
    const slices = overrideLastSkillAnimationSlice(selection.slices, context.casterLastSliceOverride).map(slice => bindSkillAnimationSliceToListedClip(slice, listing));
    return scheduleSkillCast({ slices, flexibleSlice: selection.flexibleSlice }, { hitTimeSeconds: event.hitTimeMilliseconds / 1000, magicType: init.magicType,
      castSpeedRate: init.castSpeedRate, hitOffsetAgent: init.hitOffsetAgent });
  };
  const playSlice = (event: SkillCastEvent, schedule: SkillCastSchedule, sliceIndex: number): string | null => {
    const clip = schedule.slices[sliceIndex]!.clip;
    if (clip === null) return null;
    const refusal = context.clips.play(event.casterId, clip, playRequestOfSlice(schedule, sliceIndex));
    return refusal === null ? null : `skill-anim-play-refused:${refusal}`;
  };
  const play = (event: SkillCastEvent, selection: SelectedSkillAnimation, init: ReadySkillCastInit,
    magicStopWaitRequestClips: readonly MagicStopWaitRequestClip[]): SkillCastPlayOutcome => {
    const { magicType } = init, read = scheduleOf(event, selection, init);
    if (read.status === "gap") { latestSchedule = read; return { status: "unscheduled", reason: read.reason }; }
    played += 1;
    const runner = startSkillCastStages(read.schedule, event.targetId !== undefined, magicType, context.clips.previewClock(event.casterId));
    const turnAim = skillCastTurnAimOf(magicType, event.targetId);
    const gaps = [...skillCastScheduleGaps, ...skillEffectDispatchPathGaps, ...init.castSpeedRate === null ? [skillCastSpeedRateUnservedGap] : [],
      ...skillCastStopGaps, ...turnAim.gap === null ? [] : [turnAim.gap]];
    active = { cast: played, event, schedule: read.schedule, runner, magicStopWaitRequestClips, scheduleGaps: gaps,
      playingClip: null };
    context.casterTurn.start(turnAim.targetEntityId);
    latestSchedule = { ...read.schedule, status: "scheduled", transitions: runner.transitions, get castSeconds() { return runner.castSeconds; }, gaps };
    announceStages(event, runner.transitions);
    return { status: "started" };
  };
  const finishLoopedSliceStillPlaying = ({ event, schedule, playingClip }: ActiveSkillCast) => {
    if (playingClip === null || context.clips.previewClock(event.casterId)?.clip !== playingClip) return;
    if (!schedule.slices.some(slice => slice.loop && slice.clip === playingClip)) return;
    context.clips.play(event.casterId, playingClip, { rate: schedule.playRate, tweenSeconds: 0, loop: false });
  };
  const stopActiveCast = (reason: SkillCastStopReason) => {
    if (active === null) return;
    const cast = active, stopped = cast.runner.stop(reason);
    if (stopped === null) return;
    const waitPoseBlendGap = reason === "native-action-stop" ? magicStopWaitPoseBlendGapOf(cast.playingClip, cast.magicStopWaitRequestClips) : null;
    if (waitPoseBlendGap !== null) cast.scheduleGaps.push(waitPoseBlendGap);
    context.casterTurn.end();
    announce({ event: cast.event, transition: stopped });
  };
  const dropLoadingSelection = (droppedGap: string) => {
    if (pendingSelections.length === 0) return;
    const dropped = pendingSelections;
    droppedSelections += 1;
    pendingSelections = [];
    latestSchedule = { status: "gap", reason: droppedGap };
    for (const event of dropped) announce({ event, stagesUnavailable: droppedGap });
  };
  const cancelSkillCast = () => {
    if (active !== null && !active.runner.ended) stopActiveCast("magic-cancel");
    dropLoadingSelection(loadingSelectionDroppedAtMagicCancelGap);
  };
  const refuseInit = (reason: string): SkillCastPlayOutcome => {
    latestSchedule = { status: "gap", reason };
    return { status: "init-refused", reason };
  };
  const outcomeOf = (event: SkillCastEvent, { selection, init, magicStopWaitRequestClips }: SkillCastSelectionRead): SkillCastPlayOutcome => {
    if (init.status === "refused") return refuseInit(init.reason);
    return selection.status === "selected" ? play(event, selection, init, magicStopWaitRequestClips) : { status: "unscheduled", reason: selection.reason };
  };
  const runPacketNativeActionStop = () => {
    context.casterStopMove();
    context.casterMeleeAttack.stopNativeAction();
    stopActiveCast("native-action-stop");
    active = null;
  };
  const present = (event: SkillCastEvent) => {
    casts += 1;
    if (context.casterDead()) {
      latestSchedule = { status: "gap", reason: skillCastCasterDeadRefusal };
      announce({ event, stagesUnavailable: skillCastCasterDeadRefusal });
      return;
    }
    const skill = `${event.skillId}:${event.level}`, droppedSelectionsAtPacket = droppedSelections;
    const droppedOrReleased = () => released || droppedSelections !== droppedSelectionsAtPacket;
    if (event.hitTimeMilliseconds >= 0) context.casterEquipmentApply.primeActionEnd();
    pendingSelections.push(event);
    latest = { skill, token: null, selection: null };
    latestSchedule = null;
    const selection = selectionOf(event, castSpeedRate).then((read): SkillCastSelectionOutcome => ({ status: "read", read }),
      (failure: unknown): SkillCastSelectionOutcome => ({ status: "failed", reason: `skill-anim-read-failed:${failureText(failure)}` }));
    const processed = packetsInArrivalOrder.then(() => selection).then(outcomeOfSelection => {
      if (droppedOrReleased()) return;
      pendingSelections.splice(pendingSelections.indexOf(event), 1);
      if (outcomeOfSelection.status === "failed") {
        latest = { skill, token: null, selection: { status: "gap", reason: outcomeOfSelection.reason } };
        announce({ event, stagesUnavailable: outcomeOfSelection.reason });
        return;
      }
      const { read } = outcomeOfSelection, { stops, gap } = read.packetNativeActionStop;
      if (stops) runPacketNativeActionStop();
      if (gap !== null && !supersedingGaps.includes(gap)) supersedingGaps.push(gap);
      const outcome = outcomeOf(event, read);
      latest = { skill, token: read.token, selection: read.selection };
      if (outcome.status === "started") return;
      if (stops) context.clips.releaseChannelZeroToMovementUpdate(context.casterId);
      announce({ event, stagesUnavailable: outcome.reason });
    });
    packetsInArrivalOrder = processed.catch((failure: unknown) => { queueMicrotask(() => { throw failure; }); });
  };
  return {
    inspection: () => ({ casts, played, ...latest, schedule: latestSchedule, castSpeedRate, supersedingGaps: [...supersedingGaps] }),
    subscribeStages(listener) { stageListeners.add(listener); return () => { stageListeners.delete(listener); }; },
    update(elapsedSeconds) {
      if (released || active === null) return;
      const cast = active, { event, schedule, runner } = cast, endedBeforeFrame = runner.ended;
      const fresh = runner.observe(endedBeforeFrame ? null : context.clips.previewClock(context.casterId), elapsedSeconds);
      for (const transition of fresh) {
        if (transition.kind !== "slice") continue;
        const refusal = playSlice(event, schedule, transition.slice);
        if (refusal === null) cast.playingClip = transition.clip;
        else latest = { ...latest, selection: { status: "gap", reason: refusal } };
      }
      announceStages(event, fresh);
      if (!endedBeforeFrame && runner.ended) { finishLoopedSliceStillPlaying(cast); context.casterTurn.end(); context.casterEquipmentApply.primeActionEnd(); }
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
      if (released) return;
      if (event.type === "skill-cast" && event.casterId === context.casterId) present(event);
      else if (event.type === "skill-cast-canceled" && event.casterId === context.casterId) cancelSkillCast();
    }),
    setServedCastSpeedRate(served) { castSpeedRate = requireServedPawnSpeedRate("castSpeedRate", served); },
    stopNativeAction() {
      if (released) return;
      stopActiveCast("native-action-stop");
      dropLoadingSelection(loadingSelectionDroppedAtNativeActionStopGap);
    },
    release() {
      if (released) return;
      released = true; clockStop = null; stageListeners.clear(); removeNativeActionHolder();
      if (active !== null && !active.runner.ended) context.casterTurn.end();
    },
  };
}
