import type { PawnWalkSequenceLookup } from "../../scene/world/movement/core/pawnRunStart";
import type { NativeAnimationFamilyClips, NativeFamilyClipRead } from "./nativeAnimationFamilyClips";
import { isAnimationFamilyGapReason } from "./npcAnimationFamilyGapNames";
import { pawnPlayAnimSequenceOfKey, type PawnPlayAnimSequence } from "./pawnPlayAnimSequence";
import type { WeaponAnimTypeRead } from "./skillAnimationSelection";

const runAnimationField = "RunAnimName";
const walkAnimationField = "WalkAnimName";
const turnAnimationField = "TurnAnimName";
const waitAnimationField = "WaitAnimName";
const combatWaitAnimationField = "AtkWaitAnimName";
const sitWaitAnimationField = "SitWaitAnimName";
const deathWaitAnimationField = "DeathWaitAnimName";
const sitDeathWaitAnimationField = "SitDeathWaitAnimName";
const deathAnimationField = "DeathAnimName";
const sitDeathAnimationField = "SitDeathAnimName";
const fallAnimationField = "FallAnimName";
export const runAnimationReasonPrefix = "run-anim";
export const walkAnimationReasonPrefix = "walk-anim";
export const turnAnimationReasonPrefix = "turn-anim";
export const standingWaitAnimationReasonPrefix = "wait-anim";
export const fallAnimationReasonPrefix = "fall-anim";
export const fallAnimationNameUnservedReason = `${fallAnimationReasonPrefix}-name-unserved`;

export const sittingWaitType = 0, standingWaitType = 1, fakeDeathWaitType = 2;
export type PawnControllerWaitType = typeof sittingWaitType | typeof standingWaitType | typeof fakeDeathWaitType;

export interface PawnCurrentWaitInputs {
  readonly combatStance: boolean;
  readonly waitType: PawnControllerWaitType;
  readonly dead: boolean;
}

export type PawnLocomotionAnimationChoice =
  | { readonly status: "play"; readonly key: string; readonly clip: string }
  | { readonly status: "keep-current"; readonly key: string; readonly cause: "channel-sequence-already-playing" | "none-name" }
  | { readonly status: "gap"; readonly reason: string };

type CurrentWeaponTypeFamilies = { readonly weaponType: number; readonly families: NativeAnimationFamilyClips } | { readonly reason: string };

function readCurrentWeaponTypeFamilies(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string,
  reasonPrefix: string): CurrentWeaponTypeFamilies {
  if (weaponType === null) return { reason: `${reasonPrefix}-weapon-type-unread` };
  if (weaponType.status === "unresolved") return { reason: weaponType.reason };
  if (typeof families === "string") return { reason: families };
  if (families.weaponTypeName(weaponType.weaponType) === null) return { reason: `${reasonPrefix}-weapon-type-unknown:${weaponType.weaponType}` };
  return { weaponType: weaponType.weaponType, families };
}

function runSequence(weaponType: number, families: NativeAnimationFamilyClips): PawnPlayAnimSequence {
  return pawnPlayAnimSequenceOfKey(families, `${runAnimationField}[${weaponType}]`, runAnimationReasonPrefix);
}

function walkAnimationKeyOf(weaponType: number): string {
  return `${walkAnimationField}[${weaponType}]`;
}

function walkSequence(weaponType: number, families: NativeAnimationFamilyClips): PawnPlayAnimSequence {
  return pawnPlayAnimSequenceOfKey(families, walkAnimationKeyOf(weaponType), walkAnimationReasonPrefix);
}

const foundWalkSequence: PawnWalkSequenceLookup = Object.freeze({ kind: "found" });

export function findPawnWalkSequence(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string): PawnWalkSequenceLookup {
  const current = readCurrentWeaponTypeFamilies(weaponType, families, walkAnimationReasonPrefix);
  if ("reason" in current) return { kind: "unresolved", reason: current.reason };
  const key = walkAnimationKeyOf(current.weaponType);
  const read = current.families.clipOfKey(key);
  if (read.status === "bound") return foundWalkSequence;
  if (read.status === "none") return { kind: "not-found", key, familyStatus: "unreferenced" };
  if (read.referenceStatus === "missing") return { kind: "not-found", key, familyStatus: "missing" };
  return { kind: "unresolved", reason: `${walkAnimationReasonPrefix}-sequence-lookup-unresolved:${key}:${read.referenceStatus}` };
}

export function selectWeaponTypeSequence(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string, reasonPrefix: string,
  sequenceOf: (weaponType: number, families: NativeAnimationFamilyClips) => PawnPlayAnimSequence): PawnLocomotionAnimationChoice {
  const current = readCurrentWeaponTypeFamilies(weaponType, families, reasonPrefix);
  if ("reason" in current) return { status: "gap", reason: current.reason };
  const sequence = sequenceOf(current.weaponType, current.families);
  if (sequence.status === "gap") return { status: "gap", reason: sequence.reason };
  if (sequence.status === "keep-current") return { status: "keep-current", key: sequence.key, cause: "none-name" };
  return { status: "play", key: sequence.key, clip: sequence.clip };
}

function keepChannelSequenceWhenSame(choice: PawnLocomotionAnimationChoice, currentClip: string | null): PawnLocomotionAnimationChoice {
  return choice.status === "play" && choice.clip === currentClip ? { status: "keep-current", key: choice.key, cause: "channel-sequence-already-playing" } : choice;
}

export function selectRunAnimation(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string,
  currentClip: string | null): PawnLocomotionAnimationChoice {
  return keepChannelSequenceWhenSame(selectWeaponTypeSequence(weaponType, families, runAnimationReasonPrefix, runSequence), currentClip);
}

export function selectWalkAnimation(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string,
  currentClip: string | null): PawnLocomotionAnimationChoice {
  return keepChannelSequenceWhenSame(selectWeaponTypeSequence(weaponType, families, walkAnimationReasonPrefix, walkSequence), currentClip);
}

export function selectTurnAnimation(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string,
  currentClip: string | null): PawnLocomotionAnimationChoice {
  return keepChannelSequenceWhenSame(selectWeaponTypeSequence(weaponType, families, turnAnimationReasonPrefix, (current, read) =>
    pawnPlayAnimSequenceOfKey(read, `${turnAnimationField}[${current}]`, turnAnimationReasonPrefix)), currentClip);
}

export function servesFallAnimationName(families: NativeAnimationFamilyClips): boolean {
  return families.servesFamily(fallAnimationField);
}

function fallOrWaitSequence(weaponType: number, families: NativeAnimationFamilyClips): PawnPlayAnimSequence {
  const fallKey = `${fallAnimationField}[${weaponType}]`;
  if (!servesFallAnimationName(families)) return { status: "gap", key: fallKey, reason: fallAnimationNameUnservedReason };
  const fall = pawnPlayAnimSequenceOfKey(families, fallKey, fallAnimationReasonPrefix);
  return fall.status === "keep-current" ? pawnPlayAnimSequenceOfKey(families, `${waitAnimationField}[${weaponType}]`, fallAnimationReasonPrefix) : fall;
}

export function selectFallAnimation(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string,
  currentClip: string | null): PawnLocomotionAnimationChoice {
  return keepChannelSequenceWhenSame(selectWeaponTypeSequence(weaponType, families, fallAnimationReasonPrefix, fallOrWaitSequence), currentClip);
}

function namesSitDeathRow(read: NativeFamilyClipRead): boolean {
  return read.status === "bound" || (read.status === "unbound" && !isAnimationFamilyGapReason(read.referenceStatus));
}

function sitDeathFieldWhenNamed(families: NativeAnimationFamilyClips, weaponType: number, waitType: PawnControllerWaitType, deathField: string,
  sitDeathField: string): string {
  return waitType === sittingWaitType && namesSitDeathRow(families.clipOfKey(`${sitDeathField}[${weaponType}]`)) ? sitDeathField : deathField;
}

export function deathAnimationFieldAtWaitType(families: NativeAnimationFamilyClips, weaponType: number, waitType: PawnControllerWaitType): string {
  return sitDeathFieldWhenNamed(families, weaponType, waitType, deathAnimationField, sitDeathAnimationField);
}

function currentWaitAnimationField({ combatStance, waitType, dead }: PawnCurrentWaitInputs, families: NativeAnimationFamilyClips, weaponType: number): string {
  if (dead || waitType === fakeDeathWaitType) return sitDeathFieldWhenNamed(families, weaponType, waitType, deathWaitAnimationField, sitDeathWaitAnimationField);
  if (waitType === sittingWaitType) return sitWaitAnimationField;
  return combatStance ? combatWaitAnimationField : waitAnimationField;
}

export function selectCurrentWaitAnimation(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string,
  wait: PawnCurrentWaitInputs): PawnLocomotionAnimationChoice {
  return selectWeaponTypeSequence(weaponType, families, standingWaitAnimationReasonPrefix, (current, read) =>
    pawnPlayAnimSequenceOfKey(read, `${currentWaitAnimationField(wait, read, current)}[${current}]`, standingWaitAnimationReasonPrefix));
}

export function refuseUnlistedLocomotionClip(choice: PawnLocomotionAnimationChoice, isLoadedClip: (clip: string) => boolean,
  reasonPrefix: string): PawnLocomotionAnimationChoice {
  return choice.status === "play" && !isLoadedClip(choice.clip) ? { status: "gap", reason: `${reasonPrefix}-clip-unlisted:${choice.clip}` } : choice;
}

function selectableClipsOfFamily(profileClip: string, families: NativeAnimationFamilyClips | string,
  sequenceOf: (weaponType: number, families: NativeAnimationFamilyClips) => PawnPlayAnimSequence): readonly string[] {
  if (typeof families === "string") return [profileClip];
  const familyClips = families.weaponTypes().flatMap(weaponType => {
    const sequence = sequenceOf(weaponType, families);
    return sequence.status === "play" ? [sequence.clip] : [];
  });
  return [...new Set([profileClip, ...familyClips])];
}

export function selectableRunClips(profileRunClip: string, families: NativeAnimationFamilyClips | string): readonly string[] {
  return selectableClipsOfFamily(profileRunClip, families, runSequence);
}

export function selectableWalkClips(profileWalkClip: string, families: NativeAnimationFamilyClips | string): readonly string[] {
  return selectableClipsOfFamily(profileWalkClip, families, walkSequence);
}
