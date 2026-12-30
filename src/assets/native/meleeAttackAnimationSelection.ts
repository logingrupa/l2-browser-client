import type { NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";
import { pawnPlayAnimSequenceOfKey } from "./pawnPlayAnimSequence";
import type { WeaponAnimTypeRead } from "./skillAnimationSelection";

const bowWeaponType = 5;
const throwWeaponType = 6;
const swordAttackAnimationFields = ["Atk01AnimName", "Atk02AnimName", "Atk03AnimName"] as const;
const rangedAttackAnimationField = "Atk01AnimName";
const meleeAttackReasonPrefix = "melee-attack";

export type MeleeAttackProcess = "SwordAttackProcess" | "BowAttackProcess" | "ThrowAttackProcess";
export type MeleeAttackNextState = "attack-state-3" | "attack-state-4" | "action-stopped";

interface MeleeAttackGap { readonly status: "gap"; readonly reason: string }

export type MeleeAttackAnimationChoice =
  | { readonly status: "play"; readonly process: MeleeAttackProcess; readonly appRandDraw: number | null; readonly key: string; readonly clip: string;
    readonly nextState: MeleeAttackNextState }
  | { readonly status: "keep-current"; readonly process: MeleeAttackProcess; readonly appRandDraw: number | null; readonly key: string;
    readonly nextState: MeleeAttackNextState }
  | MeleeAttackGap;

export type MeleeAttackOnAttackRead = MeleeAttackGap | { readonly status: "process"; readonly process: MeleeAttackProcess };

const meleeAttackWeaponTypeUnreadReason = "melee-attack-weapon-type-unread";

function gap(reason: string): MeleeAttackGap {
  return { status: "gap", reason };
}

function choiceOfKey(families: NativeAnimationFamilyClips, key: string, process: MeleeAttackProcess, appRandDraw: number | null): MeleeAttackAnimationChoice {
  const sequence = pawnPlayAnimSequenceOfKey(families, key, meleeAttackReasonPrefix);
  if (sequence.status === "gap") return gap(sequence.reason);
  const sword = process === "SwordAttackProcess";
  if (sequence.status === "keep-current") return { status: "keep-current", process, appRandDraw, key, nextState: sword ? "action-stopped" : "attack-state-4" };
  return { status: "play", process, appRandDraw, key, clip: sequence.clip, nextState: sword ? "attack-state-3" : "attack-state-4" };
}

function curWeaponTypeOrGap(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips): number | MeleeAttackGap {
  if (weaponType === null) return gap(meleeAttackWeaponTypeUnreadReason);
  if (weaponType.status === "unresolved") return gap(weaponType.reason);
  const curWeaponType = weaponType.weaponType;
  if (families.weaponTypeName(curWeaponType) === null) return gap(`${meleeAttackReasonPrefix}-weapon-type-unknown:${curWeaponType}`);
  return curWeaponType;
}

function processOfWeaponType(curWeaponType: number): MeleeAttackProcess {
  if (curWeaponType === bowWeaponType) return "BowAttackProcess";
  return curWeaponType === throwWeaponType ? "ThrowAttackProcess" : "SwordAttackProcess";
}

export function readMeleeAttackOnAttack(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string): MeleeAttackOnAttackRead {
  if (typeof families === "string") return gap(families);
  const curWeaponType = curWeaponTypeOrGap(weaponType, families);
  if (typeof curWeaponType !== "number") return curWeaponType;
  return { status: "process", process: processOfWeaponType(curWeaponType) };
}

export function drawSwordAttackAnimation(families: NativeAnimationFamilyClips | string, appRand: () => number,
  readWeaponTypeAfterDraw: () => WeaponAnimTypeRead | null): MeleeAttackAnimationChoice {
  if (typeof families === "string") return gap(families);
  const appRandDraw = appRand();
  const curWeaponType = curWeaponTypeOrGap(readWeaponTypeAfterDraw(), families);
  if (typeof curWeaponType !== "number") return curWeaponType;
  const field = swordAttackAnimationFields[appRandDraw % swordAttackAnimationFields.length]!;
  return choiceOfKey(families, `${field}[${curWeaponType}]`, "SwordAttackProcess", appRandDraw);
}

export function readRangedAttackAnimation(families: NativeAnimationFamilyClips | string, process: Exclude<MeleeAttackProcess, "SwordAttackProcess">,
  readWeaponType: () => WeaponAnimTypeRead | null): MeleeAttackAnimationChoice {
  if (typeof families === "string") return gap(families);
  const curWeaponType = curWeaponTypeOrGap(readWeaponType(), families);
  if (typeof curWeaponType !== "number") return curWeaponType;
  return choiceOfKey(families, `${rangedAttackAnimationField}[${curWeaponType}]`, process, null);
}
