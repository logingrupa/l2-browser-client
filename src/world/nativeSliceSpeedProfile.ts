import { acisAttackSpeedDerivation } from "./acisAttackSpeedRates";

export interface NativeSliceMoveTypes {
  readonly walk: number;
  readonly run: number;
}

const velocityWithoutAccelerationRampRoutine = "APawn::calcVelocity 0x10639950";

export interface SourcedNativeSliceSpeedProfile {
  readonly isSourced: true;
  readonly walkMetresPerSecond: number;
  readonly runMetresPerSecond: number;
  readonly walkSourceUnitsPerSecond: number;
  readonly runSourceUnitsPerSecond: number;
  readonly swimSourceUnitsPerSecond: number;
  readonly attackSpeedRate: number;
  readonly moveMultiplier: number;
  readonly source: string;
}
export interface UnresolvedNativeSliceSpeedProfile {
  readonly isSourced: false;
  readonly playerClass: string;
  readonly source: string;
}
export type NativeSliceSpeedProfile = SourcedNativeSliceSpeedProfile | UnresolvedNativeSliceSpeedProfile;
export const ACIS_HUMAN_FIGHTER_SPEED = Object.freeze({ walkUnitsPerSecond: 80, runUnitsPerSecond: 115, swimUnitsPerSecond: 50,
  attackSpeedRate: acisAttackSpeedDerivation(300, 30).attackSpeedRate, moveMultiplier: Math.fround(1.1),
  source: "aCis server data, not client data (humanFighter.xml line 6, sha256 6f7ef9f6b5cb8e5e…, class 0, both sexes: walkSpd 80, runSpd 115, swimSpd 50 UU/s, " +
    "dex 30 on line 5; UserInfo.java lines 141-153, sha256 199507324bd130da…, writes swimSpd as both the swim run and the swim walk speed and then " +
    "the doubles getMovementSpeedMultiplier and getAttackSpeedMultiplier; CreatureStatus.java lines 784-801, sha256 0dd90961f1822528…: moveSpeed / " +
    "baseMoveSpeed and 1.1 × pAtkSpd / basePAtkSpd; Creature.java line 201-204, sha256 26886ab105f98ce8…, FuncPAtkSpeed and FuncMoveSpeed multiply " +
    "both by DEX_BONUS[dex] (Formulas.java line 101, sha256 3962443e1727716c…, floor(1.009^(30 - 19.36) × 100 + 0.5) / 100 = 1.1); basePAtkSpd 300 " +
    "(CreatureTemplate.java line 58, sha256 60f2669e183902ab…); so with nothing equipped, no buff, weight, armor grade or swamp modifier: pAtkSpd " +
    "(int)(300 × 1.1) = 330, attack speed rate (float)(1.1 × 330 / 300) = 1.21 and move multiplier (float)(126.5 / 115) = 1.1; " +
    "the client ground speed is the packet walk or run speed times the move multiplier (SPD-1 rea-deliveries/20261228-ground-speed-spd1, manifest " +
    "5011f8c7, q1.json 6f2ed4ec: the pawn tick 0x105d3f20 sets GroundSpeed +0x1550 = GetCurSpeed(0) × +0x6b4 + +0x6d4 at 0x105d40a2 for run +0x6ec " +
    "and walk +0x6f0, attack speed +0x6b0 has no movement effect, live 115 × 1.1 = 126.50 and 80 × 1.1 = 88.00), " +
    `with no acceleration ramp (q2.json b9139e58, ${velocityWithoutAccelerationRampRoutine}))` });
const sourcedServerSpeedByPlayerClass: ReadonlyMap<string, typeof ACIS_HUMAN_FIGHTER_SPEED> = new Map([
  ["LineageWarrior.MFighter", ACIS_HUMAN_FIGHTER_SPEED], ["LineageWarrior.FFighter", ACIS_HUMAN_FIGHTER_SPEED]]);
export const speedProfileAbsent: UnresolvedNativeSliceSpeedProfile = Object.freeze({ isSourced: false, playerClass: "no-speed-profile",
  source: "speed unresolved: the adapter was given no player speed profile" });
export const itemStatSpeedUnmodelledGap = Object.freeze({ name: "item-stat-speed-unmodelled", detail: "The sandbox stands in for the server and "
  + "keeps sending the aCis level 1 unequipped attackSpeedRate and moveMultiplier while an item is equipped: it models no item, weight or armor "
  + "grade stat, so an equipped item's attack and move speed changes are missing." });
export function speedUnresolvedReason(speed: UnresolvedNativeSliceSpeedProfile): string { return `speed-unresolved:${speed.playerClass}`; }
export function nativeSliceSpeedProfile(playerClass: string, sourceUnitsPerMetre: number): NativeSliceSpeedProfile {
  if (!Number.isFinite(sourceUnitsPerMetre) || sourceUnitsPerMetre <= 0) throw new Error("Invalid source units per metre.");
  const sourcedServerSpeed = sourcedServerSpeedByPlayerClass.get(playerClass);
  if (!sourcedServerSpeed) {
    return Object.freeze({ isSourced: false, playerClass,
      source: `speed unresolved for ${playerClass}: no sourced server speed is recorded for this class` });
  }
  return Object.freeze({ isSourced: true, walkMetresPerSecond: sourcedServerSpeed.walkUnitsPerSecond / sourceUnitsPerMetre,
    runMetresPerSecond: sourcedServerSpeed.runUnitsPerSecond / sourceUnitsPerMetre,
    walkSourceUnitsPerSecond: sourcedServerSpeed.walkUnitsPerSecond, runSourceUnitsPerSecond: sourcedServerSpeed.runUnitsPerSecond,
    swimSourceUnitsPerSecond: sourcedServerSpeed.swimUnitsPerSecond, attackSpeedRate: sourcedServerSpeed.attackSpeedRate,
    moveMultiplier: sourcedServerSpeed.moveMultiplier, source: sourcedServerSpeed.source });
}
