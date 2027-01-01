import { animationFamiliesFile } from "../../../src/assets/native/nativeAnimationFamilyClips";
import type { AssetPackage } from "../../../src/assets/package/readAssetPackage";

export const servedMFighterPackageId = "interlude:assembly:MFighter-native-body-face0-hair0";
export const servedMFighterWeaponTypes = { WT_HAND: 0, WT_1HS: 1, WT_2HS: 2, WT_DUAL: 3, WT_POLE: 4, WT_BOW: 5, WT_THROW: 6, WT_DUALFIST: 7 };

export const servedMFighterSpecialAttackReferences = [
  { key: "SpAtk01AnimName[1]", line: 70, reference: "SpAtk01_1HS_MFighter", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 24, name: "SpAtk01_1HS_MFighter" }] },
  { key: "SpAtk01AnimName[2]", line: 121, reference: "spatk01_2HS_MFighter", selectionPath: "base-class-direct-getter", status: "case-only",
    matchingExportedClips: [{ index: 84, name: "SpAtk01_2HS_MFighter" }] },
  { key: "FishStartAnimName", line: 413, reference: "Fishing_Fly_MFighter", selectionPath: "unverified", status: "case-only",
    matchingExportedClips: [{ index: 100, name: "Fishing_fly_MFighter" }] },
];

export const servedMFighterWaitReferences = [
  { key: "WaitAnimName[1]", line: 50, reference: "wait_1HS_MFighter", selectionPath: "base-class-direct-getter", status: "case-only",
    matchingExportedClips: [{ index: 104, name: "Wait_1HS_MFighter" }] },
];

const servedCaseOnlyReference = (key: string, line: number, reference: string, index: number, name: string) =>
  ({ key, line, reference, selectionPath: "base-class-direct-getter", status: "case-only", matchingExportedClips: [{ index, name }] });

export const servedMFighterRunAndWaitReferences = [
  servedCaseOnlyReference("RunAnimName[0]", 5, "run_Hand_MFighter", 48, "Run_Hand_MFighter"),
  servedCaseOnlyReference("WaitAnimName[0]", 6, "wait_Hand_MFighter", 108, "Wait_Hand_MFighter"),
  servedCaseOnlyReference("RunAnimName[1]", 49, "run_1HS_MFighter", 45, "Run_1HS_MFighter"),
  servedCaseOnlyReference("WaitAnimName[1]", 50, "wait_1HS_MFighter", 104, "Wait_1HS_MFighter"),
  servedCaseOnlyReference("RunAnimName[2]", 100, "run_2HS_MFighter", 47, "Run_2HS_MFighter"),
  servedCaseOnlyReference("RunAnimName[7]", 301, "run_Hand_MFighter", 48, "Run_Hand_MFighter"),
  servedCaseOnlyReference("WaitAnimName[7]", 302, "wait_Hand_MFighter", 108, "Wait_Hand_MFighter"),
];

const servedExportedNameReference = (key: string, line: number, reference: string, name: string) =>
  ({ key, line, reference, selectionPath: "base-class-direct-getter", status: "case-only", matchingExportedClips: [{ name }] });

export const servedMFighterOneHandWalkReference = servedExportedNameReference("WalkAnimName[1]", 48, "walk_1HS_MFighter", "Walk_1HS_MFighter");

export const servedMFighterHandCombatWaitWalkAndTurnReferences = [
  servedExportedNameReference("TurnAnimName[0]", 3, "walk_Hand_MFighter", "Walk_Hand_MFighter"),
  servedExportedNameReference("WalkAnimName[0]", 4, "walk_Hand_MFighter", "Walk_Hand_MFighter"),
  servedExportedNameReference("AtkWaitAnimName[0]", 7, "atkWait_Hand_MFighter", "AtkWait_Hand_MFighter"),
];

const servedExactExportedNameReference = (key: string, line: number, name: string) =>
  ({ key, line, reference: name, selectionPath: "base-class-direct-getter", status: "exact", matchingExportedClips: [{ name }] });

export const servedMFighterHandWaitPoseReferences = [
  servedExactExportedNameReference("SitAnimName[0]", 12, "Sit_MFighter"),
  servedExactExportedNameReference("SitWaitAnimName[0]", 13, "SitWait_MFighter"),
  servedExactExportedNameReference("StandAnimName[0]", 14, "Stand_MFighter"),
  servedExactExportedNameReference("DeathAnimName[0]", 15, "Death_MFighter"),
  servedExactExportedNameReference("DeathWaitAnimName[0]", 16, "DeathWait_MFighter"),
  servedExactExportedNameReference("DeathStandAnimName[0]", 31, "Rebirth_MFighter"),
];

const servedMeleeAttackReference = (key: string, line: number, index: number, name: string) =>
  ({ key, line, reference: name, selectionPath: "base-class-direct-getter", status: "exact", matchingExportedClips: [{ index, name }] });

export const servedMFighterMeleeAttackReferences = [
  servedMeleeAttackReference("Atk01AnimName[0]", 8, 3, "Atk01_Hand_MFighter"),
  servedMeleeAttackReference("Atk02AnimName[0]", 9, 3, "Atk01_Hand_MFighter"),
  servedMeleeAttackReference("Atk03AnimName[0]", 10, 3, "Atk01_Hand_MFighter"),
  servedMeleeAttackReference("Atk01AnimName[1]", 52, 33, "Atk01_1HS_MFighter"),
  servedMeleeAttackReference("Atk02AnimName[1]", 53, 34, "Atk02_1HS_MFighter"),
  servedMeleeAttackReference("Atk03AnimName[1]", 54, 35, "Atk03_1HS_MFighter"),
];

export const servedMFighterBowReferences = [
  servedCaseOnlyReference("TurnAnimName[5]", 255, "walk_Bow_MFighter", 41, "Walk_Bow_MFighter"),
  servedCaseOnlyReference("WalkAnimName[5]", 256, "walk_Bow_MFighter", 41, "Walk_Bow_MFighter"),
  servedCaseOnlyReference("RunAnimName[5]", 257, "run_Bow_MFighter", 46, "Run_Bow_MFighter"),
  servedCaseOnlyReference("WaitAnimName[5]", 258, "wait_Bow_MFighter", 106, "Wait_Bow_MFighter"),
  servedCaseOnlyReference("AtkWaitAnimName[5]", 259, "atkWait_Bow_MFighter", 95, "AtkWait_Bow_MFighter"),
  servedMeleeAttackReference("Atk01AnimName[5]", 260, 113, "Atk01_Bow_MFighter"),
  servedMeleeAttackReference("Atk02AnimName[5]", 261, 113, "Atk01_Bow_MFighter"),
  servedMeleeAttackReference("Atk03AnimName[5]", 262, 113, "Atk01_Bow_MFighter"),
  servedCaseOnlyReference("SpAtk01AnimName[5]", 278, "spatk01_Bow_MFighter", 112, "SpAtk01_Bow_MFighter"),
];

export function animationFamiliesDocument(references: readonly unknown[] = [...servedMFighterSpecialAttackReferences, ...servedMFighterWaitReferences]) {
  return { schemaVersion: 1, section: "MFighter", weaponTypes: servedMFighterWeaponTypes,
    clipResolution: { schemaVersion: 1, clipCount: 114, referenceCount: references.length, references } };
}

export function packageWithAnimationFamilies(document: unknown): AssetPackage {
  const files = new Map<string, Uint8Array>([[animationFamiliesFile, new TextEncoder().encode(JSON.stringify(document))]]);
  return { manifest: { id: servedMFighterPackageId } as AssetPackage["manifest"], files };
}
