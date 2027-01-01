import { animationFamilyClipsOrUnavailableReason, type NativeAnimationFamilyClips } from "../assets/native/nativeAnimationFamilyClips";
import { authoredAnimationRateOfWeaponType, type NativeAnimationRates } from "../assets/native/nativeProfileAnimationRates";
import { pawnPlayAnimNoneNameSource } from "../assets/native/pawnPlayAnimSequence";
import type { NpcSpeedRead } from "../assets/native/npcgrpNpcSpeed";
import {
  fallAnimationReasonPrefix, findPawnWalkSequence, refuseUnlistedLocomotionClip, runAnimationReasonPrefix, selectableRunClips, selectableWalkClips,
  selectCurrentWaitAnimation, selectFallAnimation, selectRunAnimation, selectTurnAnimation, selectWalkAnimation, servesFallAnimationName,
  standingWaitAnimationReasonPrefix, turnAnimationReasonPrefix, walkAnimationReasonPrefix, type PawnLocomotionAnimationChoice,
} from "../assets/native/pawnLocomotionAnimationSelection";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import { pawnRunPhaseAt, pawnRunStartSource, type PawnRunStart, type PawnWalkSequenceLookup } from "../scene/world/movement/core/pawnRunStart";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";
import { worldYawChangeToSourceHeadingUnits } from "../world/sourceFrame";
import type { LocomotionMode } from "../world/worldTypes";
import type { ActorClipPacing } from "./actorClipPlayback";
import { requireServedPawnSpeedRate } from "./servedPawnSpeedRate";
import {
  actionClipGateUntracedGap, constructionClipUntracedGap, locomotionFamiliesUnavailableGap, moveMultiplierUnservedGap, npcSpeedNpcIdAbsentGap,
  npcSpeedUnreadInput, npcSpeedUnservedGap, pawnLocomotionStandingGaps, pawnWeaponTypeUnreadGap, runAnimRateUnservedGap, runWalkRateAnswers,
  walkAnimRateUnservedGap, walkSequenceLookupUnresolvedGap, type PawnLocomotionNamedGap,
} from "./pawnLocomotionNamedGaps";
import {
  npcSpeedFactorLabel, ordinaryGroundWaitTweenSeconds, pacingAtRate, pawnMovementAnimationRateFactors, pawnMovementAnimationRatesOfFactors,
  pawnStateChangeTweenSeconds, playWaitingTweenSeconds, type PawnAnimationRate, type PawnAnimationRateFactor, type PawnMovementAnimationRateFactors,
  type PawnMovementAnimationRates,
} from "./pawnMovementAnimationRates";
import {
  createPawnSameAnimCheck, pawnSameAnimCheckSource, type PawnSameAnimChannel, type PawnSameAnimInspection, type PawnSameAnimOutcome,
} from "./pawnSameAnimCheck";
import { createPawnWaitTypeAnimation, type PawnPlayOnceRequest, type PawnWaitTypeAnimation, type PawnWaitTypeInspection } from "./pawnWaitTypeAnimation";
import { fallAnimNameUnservedGap, sameAnimLinkedSkeletalMeshUnreadGap } from "./pawnWaitTypeNamedGaps";
import { linkedSkeletalMeshEquipmentReadPendingReason, unresolvedLinkedSkeletalMesh, type PawnLinkedSkeletalMeshRead } from "./pawnLinkedSkeletalMesh";
import { magicStopWaitRequestClipsOf, magicStopWaitRequestSlotOf } from "./skillCastMagicStopWaitRequest";
import { magicCancelRw9Answers, type PawnNativeActionState } from "./meleeAttackAction";
import { privateStoreActionOf } from "./privateStoreAction";
import type { PawnCurrentWaitAnimation } from "./meleeAttackStopWaitRequest";

const stationaryTurnHeadingUnitsPerMillisecond = 1;
const magicCancelWaitTweenSeconds = 0;
const millisecondsPerSecond = 1000;

const pawnLocomotionSelectionSource = "UpdateMovementAnimation 0x10624cc0 runs each TickSpecial before NActionProcess. Ordinary stationary ground: "
  + "y = (Rotation.Yaw - saved yaw +0x173c) / (1000 dt) when dt != 0; |y| > 1 plays GetCurTurnAnimName() (TurnAnimName[w] +0x78c, getter 0x10617620) "
  + "on channel 0 when it differs, at rate pawn +0x6b4 with tween float 0.1 (0x1089df54); otherwise when elapsed move time +0x6c0 != 0 or channel 0 is not "
  + "GetCurWaitAnimName(), PlayAnim(0, wait, pawn +0x6b4, tween float 0.2 at 0x108a052c, loop), then elapsed move time 0. GetCurWaitAnimName 0x10617200 "
  + "for a standing pawn is AtkWaitAnimName[w] (+0x88c) while controller +0x41c bit 1 is set (AutoAttackStart 0x10488dc0 and an accepted OnAttack "
  + "0x10497983 set it, AutoAttackStop 0x10488e00 clears it), else WaitAnimName[w] (+0x86c). Moving ground: elapsed move time += dt; the walk gait "
  + "(controller +0x434 != 1) plays WalkAnimName[w] (+0x7ac) at GetWalkAnimRate() times pawn +0x6b4 when channel 0 differs, the run gait plays "
  + "WalkAnimName[w] until the run start limit and RunAnimName[w] (getter 0x10341640, +0x7cc) at GetRunAnimRate() times pawn +0x6b4 on the first tick "
  + `above it, both with tween float 0.1 (0x1089df54; ${runWalkRateAnswers} q4.json 55c00668); SetAnimRate runs only when the rate changed, and a None name or the name channel 0 already plays skips `
  + "PlayAnim but still reaches that rate check (wait 0x1062506a, turn 0x1062506f). The yaw is saved every tick, and the stationary +0x70c bit 0 "
  + "path (0x10624d26 to 0x10625144) plays nothing but still resets elapsed move time and saves the yaw (0x106256a9) "
  + `(rea-in/20261204-run-wait-rw1 q1.json 0bbdaec3, q2.json cff6a3a7, q3.json 09f3c723, q4.json a0868229, manifest 812a0cb7). ${pawnPlayAnimNoneNameSource} `
  + `Confirmed ${liveOfflineViewerCaptures} rw1-q1 5a41f521: with a sword, AutoAttackStart switched channel 0 from Wait_1HS_MFighter to `
  + "AtkWait_1HS_MFighter on the next pawn tick and AutoAttackStop switched it back on the next tick. " + pawnRunStartSource
  + " MagicCancel 0x10512760 tests no action: when channel 0 plays the CastShort, CastMid, CastLong, CastEnd or MagicShot name of the current weapon "
  + "type it plays PlayAnim(0, GetCurWaitAnimName(), +0x6b4, 0, 1, 0) at once, and it always clears +0x70c bit 0 (rea-deliveries/20261230-cast-stop-rw6 "
  + `q1, cases.json Ice Bolt cancel at 1500 ms, caller 0x105128a7; ${magicCancelRw9Answers} q3.json, q5.json: the throw atk01 of NPC 20296 equals its `
  + "MagicShot name and the atkwait cast slots of NPC 18013 match too, while a sword attack clip or SpAtk01 matches none and waits for the next "
  + "UpdateMovementAnimation). The moving test is the length of the whole Velocity (0x10624d46), not Acceleration or a move goal. At Physics 2 "
  + "with Velocity != 0 (0x10625210 to 0x106252ed) it plays FallAnimName[w] (+0x7ec) when not None, else WaitAnimName[w] (+0x86c), with "
  + "PlayAnim(0, clip, +0x6b4, tween float 0.1 at 0x1089df54, loop, type 0) every tick (caller 0x106252ef), tests no bDead and returns before the "
  + "+0x70c and +0x710 gate, elapsed move time and the yaw save; the teleport and landing ticks take the standing branch, DeathWait with tween 0.2 "
  + "(rea-deliveries/20261231-wait-movement-rw13 manifest af1319ef, RW13-8 q8.json b4864ea8, RW13-2 q2.json 6b70b5ba).";

export interface PawnChannelZero {
  readonly clip: string | null;
  readonly rate: number;
  readonly completed: boolean;
  isLoadedClip(clip: string): boolean;
}

export interface PawnMovementTick {
  readonly deltaSeconds: number;
  readonly yawRadians: number;
  readonly channel: PawnChannelZero;
}

export interface PawnMovingTick extends PawnMovementTick {
  readonly gait: LocomotionMode | null;
}

export interface PawnActionClipTick {
  readonly deltaSeconds: number;
  readonly yawRadians: number;
  readonly moving: boolean;
  readonly channel: PawnChannelZero;
}

type PawnLoopPlayRequest = { readonly kind: "play"; readonly clip: string; readonly pacing: ActorClipPacing };
type PawnPlayWaitingRequest = {
  readonly kind: "play-waiting"; readonly clip: string; readonly pacing: ActorClipPacing; readonly rateOfMovementUpdate: number | null;
};

export type PawnChannelRequest =
  | PawnLoopPlayRequest
  | PawnPlayWaitingRequest
  | PawnPlayOnceRequest
  | { readonly kind: "set-rate"; readonly rate: number }
  | { readonly kind: "keep" };

export interface PawnLocomotionPlayedSelection {
  readonly key: string;
  readonly clip: string;
}

export interface PawnLocomotionLastPlayed {
  readonly run: PawnLocomotionPlayedSelection | null;
  readonly walk: PawnLocomotionPlayedSelection | null;
  readonly standingWait: PawnLocomotionPlayedSelection | null;
  readonly turn: PawnLocomotionPlayedSelection | null;
  readonly waitTypeTransition: PawnLocomotionPlayedSelection | null;
  readonly playWaiting: PawnLocomotionPlayedSelection | null;
  readonly magicCancelWait: PawnLocomotionPlayedSelection | null;
  readonly fall: PawnLocomotionPlayedSelection | null;
}

type PawnLocomotionSelectionFamily = keyof PawnLocomotionLastPlayed;

export interface PawnLocomotionAnimationInspection {
  readonly lastPlayed: PawnLocomotionLastPlayed;
  readonly run: PawnLocomotionAnimationChoice | null;
  readonly walk: PawnLocomotionAnimationChoice | null;
  readonly standingWait: PawnLocomotionAnimationChoice | null;
  readonly turn: PawnLocomotionAnimationChoice | null;
  readonly waitTypeTransition: PawnLocomotionAnimationChoice | null;
  readonly playWaiting: PawnLocomotionAnimationChoice | null;
  readonly magicCancelWait: PawnLocomotionAnimationChoice | null;
  readonly fall: PawnLocomotionAnimationChoice | null;
  readonly waitPose: PawnWaitTypeInspection;
  readonly sameAnim: PawnSameAnimInspection;
  readonly linkedSkeletalMesh: PawnLinkedSkeletalMeshRead | null;
  readonly combatStance: boolean;
  readonly curWeaponType: number | null;
  readonly moveMultiplier: number | null;
  readonly elapsedMoveSeconds: number;
  readonly runStart: PawnRunStart;
  readonly rates: PawnMovementAnimationRates;
  readonly rateFactors: PawnMovementAnimationRateFactors;
  readonly namedGaps: readonly PawnLocomotionNamedGap[];
  readonly source: string;
}

export interface PawnLocomotionAnimation extends Pick<PawnWaitTypeAnimation, "acceptsWaitTypeChange" | "changeWaitType" | "revive" | "acceptMove" | "isDead" | "currentWaitPose"
  | "restoreWaitPose" | "takePendingStopMove"> {
  checkSameAnim(channel: PawnSameAnimChannel | null, nativeAction: PawnNativeActionState): PawnSameAnimOutcome;
  tickStationary(tick: PawnMovementTick): PawnChannelRequest;
  tickMoving(tick: PawnMovingTick): PawnChannelRequest;
  tickKeepingActionClip(tick: PawnActionClipTick): PawnChannelRequest;
  tickFalling(tick: PawnMovementTick): PawnChannelRequest;
  playMagicCancelWait(channel: PawnChannelZero): PawnChannelRequest;
  currentWaitAnimation(): PawnCurrentWaitAnimation;
  noteNonLocomotionClipTookChannelZero(): void;
  setLinkedSkeletalMesh(read: PawnLinkedSkeletalMeshRead): void;
  die(): void;
  setCombatStance(active: boolean): void;
  setServedMoveMultiplier(moveMultiplier: unknown): void;
  selectableRunClips(profileRunClip: string): readonly string[];
  selectableWalkClips(profileWalkClip: string): readonly string[];
  walkSequence(): PawnWalkSequenceLookup;
  inspection(): PawnLocomotionAnimationInspection;
}

export type PawnAnimationFamiliesOrFailure = () => NativeAnimationFamilyClips | string;

export type NpcSpeedInput = NpcSpeedRead | { readonly status: "unread" } | { readonly status: "npc-id-absent" };

export interface NpcPawnInputs {
  npcSpeed(): NpcSpeedInput;
}

export interface PawnLocomotionAnimationOptions {
  readonly families: PawnAnimationFamiliesOrFailure;
  readonly weaponType: () => WeaponAnimTypeRead | null;
  readonly runStart: () => PawnRunStart;
  readonly animationRates: NativeAnimationRates | undefined;
  readonly npcPawn?: NpcPawnInputs;
}

const keepChannel: PawnChannelRequest = { kind: "keep" };
const movementRateInputGaps: readonly PawnLocomotionNamedGap[] = [runAnimRateUnservedGap, walkAnimRateUnservedGap, npcSpeedUnservedGap,
  npcSpeedNpcIdAbsentGap];
export const playWaitingRate: PawnAnimationRate = { status: "served", rate: 1 };

function requestRateChange(rate: PawnAnimationRate, channelRate: number): PawnChannelRequest {
  return rate.status === "served" && rate.rate !== channelRate ? { kind: "set-rate", rate: rate.rate } : keepChannel;
}

function requestLoopWhenDifferent(choice: PawnLocomotionAnimationChoice, tick: PawnMovementTick, rate: PawnAnimationRate, tweenSeconds: number,
  replaysSameClip = false): PawnChannelRequest {
  if (choice.status === "gap") return keepChannel;
  if (choice.status === "play" && (replaysSameClip || choice.clip !== tick.channel.clip)) {
    return { kind: "play", clip: choice.clip, pacing: pacingAtRate(rate, tweenSeconds) };
  }
  return requestRateChange(rate, tick.channel.rate);
}

function playWaitingThenMovementUpdate(waiting: PawnPlayWaitingRequest | null, movement: PawnChannelRequest): PawnChannelRequest {
  if (waiting === null || movement.kind === "play" || movement.kind === "play-once" || movement.kind === "play-waiting") return movement;
  if (movement.kind === "set-rate") return { ...waiting, rateOfMovementUpdate: movement.rate };
  return waiting;
}

function channelAfterPlayWaiting(channel: PawnChannelZero, waiting: PawnPlayWaitingRequest | null): PawnChannelZero {
  return waiting === null ? channel : { ...channel, clip: waiting.clip, rate: waiting.pacing.rate, completed: false };
}

interface ChannelZeroHandlerPlays {
  readonly waiting: PawnPlayWaitingRequest | null;
  readonly channel: PawnChannelZero;
  readonly transition: PawnPlayOnceRequest | null;
}

function npcSpeedRateFactor(npcPawn: NpcPawnInputs | undefined): PawnAnimationRateFactor | null {
  if (npcPawn === undefined) return null;
  const read = npcPawn.npcSpeed();
  if (read.status === "unread") return { input: npcSpeedUnreadInput, label: npcSpeedFactorLabel, value: null };
  if (read.status === "npc-id-absent") return { input: npcSpeedNpcIdAbsentGap.name, label: npcSpeedFactorLabel, value: null };
  if (read.status === "unserved") return { input: npcSpeedUnservedGap.name, label: npcSpeedFactorLabel, value: null };
  return read.status === "factor" ? { input: npcSpeedUnservedGap.name, label: npcSpeedFactorLabel, value: read.npcSpeed } : null;
}

function headingUnitsPerMillisecond(yawChangeRadians: number, deltaSeconds: number): number {
  const headingUnits = worldYawChangeToSourceHeadingUnits(yawChangeRadians);
  return deltaSeconds === 0 ? headingUnits : headingUnits / (millisecondsPerSecond * deltaSeconds);
}

export function createPawnLocomotionAnimation(options: PawnLocomotionAnimationOptions): PawnLocomotionAnimation {
  const familiesOrReasonFor = (reasonPrefix: string) => animationFamilyClipsOrUnavailableReason(options.families, reasonPrefix);
  const runFamilies = familiesOrReasonFor(runAnimationReasonPrefix), walkFamilies = familiesOrReasonFor(walkAnimationReasonPrefix);
  const waitFamilies = familiesOrReasonFor(standingWaitAnimationReasonPrefix), turnFamilies = familiesOrReasonFor(turnAnimationReasonPrefix);
  const fallFamilies = familiesOrReasonFor(fallAnimationReasonPrefix);
  const familiesUnavailableGaps = (): PawnLocomotionNamedGap[] => [runFamilies(), walkFamilies(), waitFamilies(), turnFamilies(), fallFamilies()]
    .flatMap(families => typeof families === "string" ? [locomotionFamiliesUnavailableGap(families)] : []);
  const walkSequence = () => findPawnWalkSequence(options.weaponType(), walkFamilies());
  const walkSequenceLookupGaps = (runStart: PawnRunStart): PawnLocomotionNamedGap[] => {
    if (runStart.kind !== "walks-until-limit" && runStart.kind !== "unserved") return [];
    const lookup = walkSequence();
    return lookup.kind === "unresolved" ? [walkSequenceLookupUnresolvedGap(lookup.reason, runStart)] : [];
  };
  const fallAnimationNameGaps = (): PawnLocomotionNamedGap[] => {
    const families = fallFamilies();
    return typeof families !== "string" && !servesFallAnimationName(families) ? [fallAnimNameUnservedGap] : [];
  };
  let run: PawnLocomotionAnimationChoice | null = null, walk: PawnLocomotionAnimationChoice | null = null;
  let standingWait: PawnLocomotionAnimationChoice | null = null, turn: PawnLocomotionAnimationChoice | null = null;
  let waitTypeTransition: PawnLocomotionAnimationChoice | null = null, playWaiting: PawnLocomotionAnimationChoice | null = null;
  let magicCancelWait: PawnLocomotionAnimationChoice | null = null, fall: PawnLocomotionAnimationChoice | null = null;
  let combatStance = false, moveMultiplier: number | null = null, elapsedMoveSeconds = 0, savedYawRadians: number | null = null;
  let channelZeroHoldsConstructionClip = true;
  const lastPlayed: Record<PawnLocomotionSelectionFamily, PawnLocomotionPlayedSelection | null> = { run: null, walk: null, standingWait: null, turn: null,
    waitTypeTransition: null, playWaiting: null, magicCancelWait: null, fall: null };
  const noteChannelZeroSelection = (family: PawnLocomotionSelectionFamily, choice: PawnLocomotionAnimationChoice): PawnLocomotionAnimationChoice => {
    if (choice.status === "play") lastPlayed[family] = { key: choice.key, clip: choice.clip };
    if (choice.status === "play" || (choice.status === "keep-current" && choice.cause === "channel-sequence-already-playing")) {
      channelZeroHoldsConstructionClip = false;
    }
    return choice;
  };
  const servedWeaponType = () => {
    const weaponType = options.weaponType();
    return weaponType?.status === "resolved" ? weaponType.weaponType : null;
  };
  const rateFactors = () => pawnMovementAnimationRateFactors(moveMultiplier, {
    run: authoredAnimationRateOfWeaponType(options.animationRates, "RunAnimRate", servedWeaponType()),
    walk: authoredAnimationRateOfWeaponType(options.animationRates, "WalkAnimRate", servedWeaponType()) }, npcSpeedRateFactor(options.npcPawn));
  const rates = () => pawnMovementAnimationRatesOfFactors(rateFactors());
  const waitPose = createPawnWaitTypeAnimation({ weaponType: options.weaponType, families: waitFamilies,
    poseTransitionRate: () => rates().poseTransition });
  const selectCurrentWait = () => selectCurrentWaitAnimation(options.weaponType(), waitFamilies(), waitPose.currentWaitInputs(combatStance));
  const rateGaps = (current: PawnMovementAnimationRates): PawnLocomotionNamedGap[] => movementRateInputGaps
    .filter(gap => [current.run, current.walk].some(rate => rate.status === "unserved" && rate.missingInputs.includes(gap.name)));
  const isTurningInPlace = (tick: PawnMovementTick) => savedYawRadians !== null
    && Math.abs(headingUnitsPerMillisecond(tick.yawRadians - savedYawRadians, tick.deltaSeconds)) > stationaryTurnHeadingUnitsPerMillisecond;
  const tickStationaryChannel = (tick: PawnMovementTick): PawnChannelRequest => {
    if (isTurningInPlace(tick)) {
      turn = noteChannelZeroSelection("turn", refuseUnlistedLocomotionClip(selectTurnAnimation(options.weaponType(), turnFamilies(),
        tick.channel.clip), tick.channel.isLoadedClip, turnAnimationReasonPrefix));
      return requestLoopWhenDifferent(turn, tick, rates().turn, pawnStateChangeTweenSeconds);
    }
    standingWait = noteChannelZeroSelection("standingWait", refuseUnlistedLocomotionClip(selectCurrentWait(), tick.channel.isLoadedClip, standingWaitAnimationReasonPrefix));
    return requestLoopWhenDifferent(standingWait, tick, rates().wait, ordinaryGroundWaitTweenSeconds, elapsedMoveSeconds !== 0);
  };
  const tickMovingChannel = (tick: PawnMovingTick): PawnChannelRequest => {
    if (tick.gait === null) return keepChannel;
    const runPhase = tick.gait === "walk" ? "walking" : pawnRunPhaseAt(options.runStart(), elapsedMoveSeconds);
    if (runPhase === "unserved") return keepChannel;
    if (runPhase === "walking") {
      walk = noteChannelZeroSelection("walk", refuseUnlistedLocomotionClip(selectWalkAnimation(options.weaponType(), walkFamilies(),
        tick.channel.clip), tick.channel.isLoadedClip, walkAnimationReasonPrefix));
      return requestLoopWhenDifferent(walk, tick, rates().walk, pawnStateChangeTweenSeconds);
    }
    run = noteChannelZeroSelection("run", refuseUnlistedLocomotionClip(selectRunAnimation(options.weaponType(), runFamilies(),
      tick.channel.clip), tick.channel.isLoadedClip, runAnimationReasonPrefix));
    return requestLoopWhenDifferent(run, tick, rates().run, pawnStateChangeTweenSeconds);
  };
  const tickFallingChannel = (tick: PawnMovementTick): PawnChannelRequest => {
    fall = noteChannelZeroSelection("fall", refuseUnlistedLocomotionClip(selectFallAnimation(options.weaponType(), fallFamilies(), tick.channel.clip),
      tick.channel.isLoadedClip, fallAnimationReasonPrefix));
    return requestLoopWhenDifferent(fall, tick, rates().wait, pawnStateChangeTweenSeconds);
  };
  const runAnimEndOnChannelZero = (channel: PawnChannelZero): PawnPlayWaitingRequest | null => {
    waitPose.clearUpdateMovementAnimGate();
    playWaiting = noteChannelZeroSelection("playWaiting", refuseUnlistedLocomotionClip(selectCurrentWait(), channel.isLoadedClip, standingWaitAnimationReasonPrefix));
    if (playWaiting.status !== "play") return null;
    return { kind: "play-waiting", clip: playWaiting.clip, pacing: pacingAtRate(playWaitingRate, playWaitingTweenSeconds), rateOfMovementUpdate: null };
  };
  const takeWaitTypeTransition = (channel: PawnChannelZero): PawnPlayOnceRequest | null => {
    const transition = waitPose.takePendingTransition(channel.isLoadedClip);
    if (transition === null) return null;
    waitTypeTransition = noteChannelZeroSelection("waitTypeTransition", transition.choice);
    return transition.request;
  };
  const sameAnimCheck = createPawnSameAnimCheck();
  let linkedSkeletalMesh: PawnLinkedSkeletalMeshRead | null = options.npcPawn === undefined
    ? unresolvedLinkedSkeletalMesh(linkedSkeletalMeshEquipmentReadPendingReason) : null;
  const runChannelZeroHandlerPlays = (tickChannel: PawnChannelZero): ChannelZeroHandlerPlays => {
    const waiting = tickChannel.completed ? runAnimEndOnChannelZero(tickChannel) : null;
    const channel = channelAfterPlayWaiting(tickChannel, waiting);
    return { waiting, channel, transition: takeWaitTypeTransition(channel) };
  };
  const heldBySameAnim = (plays: ChannelZeroHandlerPlays) => plays.transition === null && sameAnimCheck.sameAnim;
  const updateMovementAfterHandlerPlays = <Tick extends PawnMovementTick>(plays: ChannelZeroHandlerPlays, tick: Tick, standing: boolean,
    updateMovement: (tick: Tick) => PawnChannelRequest): PawnChannelRequest => {
    if (plays.transition !== null) return plays.transition;
    if (standing && waitPose.skipsStandingMovementUpdate()) return plays.waiting ?? keepChannel;
    const movement = updateMovement({ ...tick, channel: plays.channel });
    if (movement.kind === "play") waitPose.clearUpdateMovementAnimGate();
    return playWaitingThenMovementUpdate(plays.waiting, movement);
  };
  return {
    checkSameAnim(channel, nativeAction) {
      const holds = channel !== null && (privateStoreActionOf(nativeAction) !== null
        ? waitPose.sitsOnSitWaitPastFrameZero(channel.clip, channel.position)
        : options.npcPawn === undefined && waitPose.liesOnDeathWaitPastFrameZero(channel.clip, channel.position));
      return sameAnimCheck.check({ holds, linkedSkeletalMeshBlocks: linkedSkeletalMesh?.status === "linked", channel });
    },
    tickStationary(tick) {
      const plays = runChannelZeroHandlerPlays(tick.channel);
      if (heldBySameAnim(plays)) return plays.waiting ?? keepChannel;
      const request = updateMovementAfterHandlerPlays(plays, tick, true, tickStationaryChannel);
      elapsedMoveSeconds = 0; savedYawRadians = tick.yawRadians;
      return request;
    },
    tickMoving(tick) {
      const plays = runChannelZeroHandlerPlays(tick.channel);
      if (heldBySameAnim(plays)) return plays.waiting ?? keepChannel;
      elapsedMoveSeconds = Math.fround(elapsedMoveSeconds + tick.deltaSeconds); savedYawRadians = tick.yawRadians;
      return updateMovementAfterHandlerPlays(plays, tick, false, tickMovingChannel);
    },
    tickFalling(tick) {
      const plays = runChannelZeroHandlerPlays(tick.channel);
      if (heldBySameAnim(plays)) return plays.waiting ?? keepChannel;
      return updateMovementAfterHandlerPlays(plays, tick, false, tickFallingChannel);
    },
    tickKeepingActionClip(tick) {
      const transition = takeWaitTypeTransition(tick.channel);
      if (transition === null && sameAnimCheck.sameAnim) return keepChannel;
      elapsedMoveSeconds = tick.moving ? Math.fround(elapsedMoveSeconds + tick.deltaSeconds) : 0; savedYawRadians = tick.yawRadians;
      return transition ?? keepChannel;
    },
    playMagicCancelWait(channel) {
      waitPose.clearUpdateMovementAnimGate();
      const weaponType = options.weaponType(), families = waitFamilies();
      if (weaponType?.status !== "resolved" || typeof families === "string"
        || magicStopWaitRequestSlotOf(channel.clip, magicStopWaitRequestClipsOf(weaponType.weaponType, families)) === null) return keepChannel;
      magicCancelWait = noteChannelZeroSelection("magicCancelWait", refuseUnlistedLocomotionClip(selectCurrentWait(), channel.isLoadedClip, standingWaitAnimationReasonPrefix));
      return magicCancelWait.status === "play" ? { kind: "play", clip: magicCancelWait.clip, pacing: pacingAtRate(rates().wait, magicCancelWaitTweenSeconds) } : keepChannel;
    },
    currentWaitAnimation: () => ({ choice: selectCurrentWait(), rate: rates().wait }),
    noteNonLocomotionClipTookChannelZero() { channelZeroHoldsConstructionClip = false; waitPose.clearUpdateMovementAnimGate(); },
    acceptsWaitTypeChange: change => waitPose.acceptsWaitTypeChange(change),
    setLinkedSkeletalMesh(read) { if (linkedSkeletalMesh !== null) linkedSkeletalMesh = read; },
    changeWaitType: change => waitPose.changeWaitType(change),
    die() { combatStance = false; waitPose.die(); },
    revive: () => waitPose.revive(),
    acceptMove: () => waitPose.acceptMove(),
    isDead: () => waitPose.isDead(),
    takePendingStopMove: () => waitPose.takePendingStopMove(),
    currentWaitPose: () => waitPose.currentWaitPose(),
    restoreWaitPose: pose => waitPose.restoreWaitPose(pose),
    setCombatStance(active) { combatStance = active; },
    setServedMoveMultiplier(served) { moveMultiplier = requireServedPawnSpeedRate("moveMultiplier", served); },
    selectableRunClips: profileRunClip => selectableRunClips(profileRunClip, runFamilies()),
    selectableWalkClips: profileWalkClip => selectableWalkClips(profileWalkClip, walkFamilies()),
    walkSequence,
    inspection: () => {
      const runStart = options.runStart(), currentRateFactors = rateFactors(), currentRates = pawnMovementAnimationRatesOfFactors(currentRateFactors);
      const waitPoseInspection = waitPose.inspection();
      return { lastPlayed: { ...lastPlayed }, run, walk, standingWait, turn, waitTypeTransition, playWaiting, magicCancelWait, fall, waitPose: waitPoseInspection,
        sameAnim: sameAnimCheck.inspection(), linkedSkeletalMesh, combatStance, curWeaponType: servedWeaponType(),
        moveMultiplier, elapsedMoveSeconds, runStart, rates: currentRates, rateFactors: currentRateFactors,
        namedGaps: [...(options.weaponType() === null ? [pawnWeaponTypeUnreadGap] : []), ...familiesUnavailableGaps(),
          ...(channelZeroHoldsConstructionClip ? [constructionClipUntracedGap] : []),
          ...(moveMultiplier === null ? [moveMultiplierUnservedGap] : []), ...rateGaps(currentRates),
          actionClipGateUntracedGap, ...(runStart.kind === "unserved" ? [runStart.gap] : []), ...walkSequenceLookupGaps(runStart),
          ...pawnLocomotionStandingGaps, ...fallAnimationNameGaps(),
          ...waitPoseInspection.namedGaps, ...(linkedSkeletalMesh?.status === "unresolved" ? [sameAnimLinkedSkeletalMeshUnreadGap(linkedSkeletalMesh.reasons)] : [])],
        source: `${pawnLocomotionSelectionSource} ${waitPoseInspection.source} ${pawnSameAnimCheckSource}` };
    },
  };
}
