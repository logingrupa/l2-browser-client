import type { NativeAnimationFamilyClips } from "../assets/native/nativeAnimationFamilyClips";
import {
  deathAnimationFieldAtWaitType, fakeDeathWaitType, refuseUnlistedLocomotionClip, selectCurrentWaitAnimation, selectWeaponTypeSequence, sittingWaitType, standingWaitAnimationReasonPrefix,
  standingWaitType,
  type PawnControllerWaitType, type PawnCurrentWaitInputs, type PawnLocomotionAnimationChoice,
} from "../assets/native/pawnLocomotionAnimationSelection";
import { pawnPlayAnimSequenceOfKey } from "../assets/native/pawnPlayAnimSequence";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { PawnWaitType } from "../world/worldTypes";
import type { ActorClipPacing } from "./actorClipPlayback";
import type { PawnLocomotionNamedGap } from "./pawnLocomotionNamedGaps";
import { pacingAtRate, pawnStateChangeTweenSeconds, type PawnAnimationRate } from "./pawnMovementAnimationRates";
import {
  pawnWaitTypeStandingGaps, sitDeathRw3Answers, sitStandAnimRateUnservedGap, waitAnimationClipUnresolvedGap, waitAnimationNoneNameGap,
  waitMovementRw13Rw16Answers, waitPoseAnswers,
} from "./pawnWaitTypeNamedGaps";

const waitTypeTransitionUpdateMovementAnimType = 1;
export const exPlayAnimationUpdateMovementAnimType = 2;
const clearedUpdateMovementAnimType = 0;

export type PawnPlayOnceUpdateMovementAnimType = typeof waitTypeTransitionUpdateMovementAnimType | typeof exPlayAnimationUpdateMovementAnimType;
export type PawnUpdateMovementAnimType = typeof clearedUpdateMovementAnimType | PawnPlayOnceUpdateMovementAnimType;

export interface PawnPlayOnceRequest {
  readonly kind: "play-once";
  readonly clip: string;
  readonly pacing: ActorClipPacing;
  readonly updateType: PawnPlayOnceUpdateMovementAnimType;
}

export type PawnPlayAnimGateOutcome =
  | { readonly kind: "played"; readonly updateType: PawnPlayOnceUpdateMovementAnimType }
  | { readonly kind: "none-name" }
  | { readonly kind: "failed" };


export const onChangeWaitTypeHandler = "OnChangeWaitType 0x1049bbc0";
export const onDieHandler = "OnDie 0x10490b50";
export const onReviveHandler = "OnRevive 0x10491260";

const fakeDeathEndOnChangeWaitTypeArgument = 3;
export const onChangeWaitTypeArgumentOfChange: Readonly<Record<PawnWaitType, number>> = { sit: sittingWaitType, stand: standingWaitType,
  "fake-death": fakeDeathWaitType, "fake-death-end": fakeDeathEndOnChangeWaitTypeArgument };

export type PawnWaitTypeTrigger = PawnWaitType | "die" | "revive";
type WaitTypeTransitionFamily = "SitAnimName" | "StandAnimName" | "DeathAnimName" | "DeathStandAnimName";

interface PawnWaitTypeTransition {
  readonly trigger: PawnWaitTypeTrigger;
  readonly choice: PawnLocomotionAnimationChoice;
  readonly request: PawnPlayOnceRequest | null;
}

export interface PawnWaitTypeInspection {
  readonly waitType: PawnControllerWaitType;
  readonly dead: boolean;
  readonly updateMovementAnimType: PawnUpdateMovementAnimType;
  readonly lastTrigger: PawnWaitTypeTrigger | null;
  readonly namedGaps: readonly PawnLocomotionNamedGap[];
  readonly source: string;
}

export interface PawnWaitPose {
  readonly waitType: PawnControllerWaitType;
  readonly dead: boolean;
}

export interface PawnWaitTypeAnimation {
  acceptsWaitTypeChange(change: PawnWaitType): boolean;
  changeWaitType(change: PawnWaitType): void;
  die(): void;
  revive(): void;
  acceptMove(): void;
  isDead(): boolean;
  takePendingStopMove(): boolean;
  currentWaitPose(): PawnWaitPose;
  restoreWaitPose(pose: PawnWaitPose): void;
  currentWaitInputs(combatStance: boolean): PawnCurrentWaitInputs;
  skipsStandingMovementUpdate(): boolean;
  skipsMovingMovementUpdate(): boolean;
  liesOnDeathWaitPastFrameZero(clip: string | null, position: number): boolean;
  sitsOnSitWaitPastFrameZero(clip: string | null, position: number): boolean;
  clearUpdateMovementAnimGate(): void;
  settlePlayAnimGate(outcome: PawnPlayAnimGateOutcome): void;
  takePendingTransition(isLoadedClip: (clip: string) => boolean): PawnWaitTypeTransition | null;
  inspection(): PawnWaitTypeInspection;
}

export interface PawnWaitTypeAnimationOptions {
  readonly weaponType: () => WeaponAnimTypeRead | null;
  readonly families: () => NativeAnimationFamilyClips | string;
  readonly poseTransitionRate: () => PawnAnimationRate;
}

interface PendingTransition {
  readonly trigger: PawnWaitTypeTrigger;
  readonly family: WaitTypeTransitionFamily;
  readonly choice: PawnLocomotionAnimationChoice;
  readonly rate: PawnAnimationRate;
}

export const deathAnimationRate: PawnAnimationRate = { status: "served", rate: 1 };
export const sitAndStandAnimationRate: PawnAnimationRate = { status: "unserved", missingInputs: [sitStandAnimRateUnservedGap.name] };

export const playWaitingAnimateStandingSource = "Pawn.AnimEnd on channel 0 calls PlayWaiting, which reaches LineagePawn.AnimateStanding: "
  + "LoopIfNeeded(GetCurWaitAnimName(), 1.0, 0.2), literals in LineageWarrior.u with the 0.2 at AnimateStanding payload offset 60; UpdateMovementAnimation "
  + `then sets the channel rate to +0x6b4, so the wait runs at +0x6b4 (${sitDeathRw3Answers} q4.json db737980, q7.json 63367f8b).`;

const pawnWaitTypeSource = `${onChangeWaitTypeHandler} (user, type, location) returns when type equals WaitType (Controller +0x435); type 0 plays `
  + "SitAnimName[w] at GetSitAnimRate() and sets 0, type 1 plays StandAnimName[w] at GetStandAnimRate() and sets 1 only from WaitType 0 (0x1049bd8c), "
  + `type 2 plays GetDeathAnimName() at +0x6b4 and sets 2, type 3 plays DeathStandAnimName[w] at +0x6b4 and sets 1 from any WaitType. ${onDieHandler} `
  + "sets bDead (+0x41c bit 0), clears bAutoAttacking (0x10490ba6) and bAttackIntend, calls NActionStop and plays GetDeathAnimName() at 1.0 (fld1 "
  + `0x10490c26) with no bDead guard; ${onReviveHandler} clears bDead and plays DeathStandAnimName[w] at +0x6b4; neither touches WaitType. Every `
  + "transition is PlayAnim(0, name, rate, tween float 0.1 at 0x1089df54 (fld 0x1049bc2a), loop 0, update type 1). APawn::PlayAnim 0x106a7c40 sets "
  + "UpdateMovementAnimType +0x710 and bUpdateMovementAnim +0x70c bit 0 from its last argument and clears both when the play fails, and a None "
  + "name returns before either write (jne 0x106a7d82); a standing pawn with the gate set skips UpdateMovementAnimation, and a moving one skips it "
  + "only at type 2, with no clip, no MoveTimer +0x6c0 step and the yaw still saved (RW13-2 q2.json 6b70b5ba). Pawn.AnimEnd on channel 0 calls PlayWaiting and clears both when the type is 1 or 2. An "
  + `accepted move sets WaitType 0, 2 or 4 back to 1 with no Stand clip (pose-sequence events 16 to 19; ${waitPoseAnswers}). GetCurWaitAnimName `
  + "0x10617200 checks bDead first: GetDeathWaitAnimName 0x10614c60 when dead or at WaitType 2, SitWait[w] at WaitType 0. GetDeathAnimName 0x10614b70 "
  + "and GetDeathWaitAnimName give SitDeathAnimName (+0xe6c)[w] and SitDeathWaitAnimName (+0xe8c)[w] at WaitType 0 when the name is not None, which "
  + "only range_golem (LineageMonster.int) serves, and Death[w] and DeathWait[w] otherwise, so a player dies sitting on Death[w] "
  + `(${sitDeathRw3Answers} q1.json f388d0c2). CheckSameAnim 0x1062a250 holds a player that is not bNpc and lies on `
  + "GetDeathWaitAnimName() with GetCurAnimFrame(0) above 0, dead or at WaitType 2 (0x1062a451 to 0x1062a4a6), so a tween's negative frame does not "
  + `count (${waitMovementRw13Rw16Answers}: RW13-1 q1.json 1ba48635). With Controller +0x14d8 set and action +0x62c 9 or 10 and no `
  + "CheckAbnormalState(0x2000) (0x1062a331, 0x1062a3b5) the branch replaces that test: it holds a pawn on SitWaitAnimName[w] (+0x8cc) at WaitType 0 "
  + "with GetCurAnimFrame(0) above 0 (0x1062a372, 0x1062a380, 0x1062a39b; 0x1062a3f8, 0x1062a411), so a standing store pawn is not held. "
  + playWaitingAnimateStandingSource;

export function createPawnWaitTypeAnimation(options: PawnWaitTypeAnimationOptions): PawnWaitTypeAnimation {
  let waitType: PawnControllerWaitType = standingWaitType, dead = false;
  let updateMovementAnimType: PawnUpdateMovementAnimType = clearedUpdateMovementAnimType;
  let pending: PendingTransition | null = null, lastTrigger: PawnWaitTypeTrigger | null = null, stopMovePending = false;
  const unresolvedFamilyGaps = new Map<WaitTypeTransitionFamily, PawnLocomotionNamedGap>();
  const queueTransition = (trigger: PawnWaitTypeTrigger, family: WaitTypeTransitionFamily, rate: PawnAnimationRate,
    fieldAtWeaponType: (weaponType: number, families: NativeAnimationFamilyClips) => string = () => family) => {
    const choice = selectWeaponTypeSequence(options.weaponType(), options.families(), standingWaitAnimationReasonPrefix, (current, families) =>
      pawnPlayAnimSequenceOfKey(families, `${fieldAtWeaponType(current, families)}[${current}]`, standingWaitAnimationReasonPrefix));
    pending = { trigger, family, choice, rate };
    lastTrigger = trigger;
  };
  const deathFieldAtCurrentWaitType = (weaponType: number, families: NativeAnimationFamilyClips) =>
    deathAnimationFieldAtWaitType(families, weaponType, waitType);
  const changeWaitTypeHandlers: Readonly<Record<PawnWaitType, () => void>> = {
    sit: () => { queueTransition("sit", "SitAnimName", sitAndStandAnimationRate); waitType = sittingWaitType; },
    stand: () => {
      if (waitType === fakeDeathWaitType) return;
      queueTransition("stand", "StandAnimName", sitAndStandAnimationRate); waitType = standingWaitType;
    },
    "fake-death": () => { queueTransition("fake-death", "DeathAnimName", options.poseTransitionRate(), deathFieldAtCurrentWaitType); waitType = fakeDeathWaitType; },
    "fake-death-end": () => { queueTransition("fake-death-end", "DeathStandAnimName", options.poseTransitionRate()); waitType = standingWaitType; },
  };
  const acceptsWaitTypeChange = (change: PawnWaitType) => onChangeWaitTypeArgumentOfChange[change] !== waitType;
  const settlePlayAnimGate = (outcome: PawnPlayAnimGateOutcome) => {
    if (outcome.kind === "played") updateMovementAnimType = outcome.updateType;
    else if (outcome.kind === "failed") updateMovementAnimType = clearedUpdateMovementAnimType;
  };
  return {
    acceptsWaitTypeChange,
    changeWaitType(change) {
      if (!acceptsWaitTypeChange(change)) return;
      changeWaitTypeHandlers[change]();
      stopMovePending = true;
    },
    die() { dead = true; stopMovePending = true; queueTransition("die", "DeathAnimName", deathAnimationRate, deathFieldAtCurrentWaitType); },
    revive() { dead = false; queueTransition("revive", "DeathStandAnimName", options.poseTransitionRate()); },
    acceptMove() { waitType = standingWaitType; },
    isDead: () => dead,
    takePendingStopMove() { const stopMove = stopMovePending; stopMovePending = false; return stopMove; },
    currentWaitPose: () => ({ waitType, dead }),
    restoreWaitPose(pose) { waitType = pose.waitType; dead = pose.dead; },
    currentWaitInputs: combatStance => ({ combatStance, waitType, dead }),
    skipsStandingMovementUpdate: () => updateMovementAnimType !== clearedUpdateMovementAnimType,
    skipsMovingMovementUpdate: () => updateMovementAnimType === exPlayAnimationUpdateMovementAnimType,
    liesOnDeathWaitPastFrameZero(clip, position) {
      if (pending !== null || (!dead && waitType !== fakeDeathWaitType)) return false;
      const deathWait = selectCurrentWaitAnimation(options.weaponType(), options.families(), { combatStance: false, waitType, dead });
      return deathWait.status === "play" && deathWait.clip === clip && position > 0;
    },
    sitsOnSitWaitPastFrameZero(clip, position) {
      if (pending !== null || waitType !== sittingWaitType) return false;
      const sitWait = selectCurrentWaitAnimation(options.weaponType(), options.families(), { combatStance: false, waitType, dead: false });
      return sitWait.status === "play" && sitWait.clip === clip && position > 0;
    },
    clearUpdateMovementAnimGate() { updateMovementAnimType = clearedUpdateMovementAnimType; },
    settlePlayAnimGate,
    takePendingTransition(isLoadedClip) {
      if (pending === null) return null;
      const { trigger, family, rate } = pending;
      const choice = refuseUnlistedLocomotionClip(pending.choice, isLoadedClip, standingWaitAnimationReasonPrefix);
      pending = null;
      if (choice.status !== "play") {
        settlePlayAnimGate(choice.status === "gap" ? { kind: "failed" } : { kind: "none-name" });
        unresolvedFamilyGaps.set(family, choice.status === "gap" ? waitAnimationClipUnresolvedGap(family, choice.reason)
          : waitAnimationNoneNameGap(family, choice.key));
        return { trigger, choice, request: null };
      }
      unresolvedFamilyGaps.delete(family);
      settlePlayAnimGate({ kind: "played", updateType: waitTypeTransitionUpdateMovementAnimType });
      return { trigger, choice, request: { kind: "play-once", clip: choice.clip, pacing: pacingAtRate(rate, pawnStateChangeTweenSeconds),
        updateType: waitTypeTransitionUpdateMovementAnimType } };
    },
    inspection: () => ({ waitType, dead, updateMovementAnimType, lastTrigger,
      namedGaps: [...unresolvedFamilyGaps.values(), ...pawnWaitTypeStandingGaps], source: pawnWaitTypeSource }),
  };
}
