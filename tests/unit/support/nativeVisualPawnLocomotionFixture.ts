import { createMeleeAttackAnimation, type MeleeAttackAnimation } from "../../../src/animation/meleeAttackAnimation";
import { createPawnLocomotionAnimation, type PawnAnimationFamiliesOrFailure, type PawnLocomotionAnimation } from "../../../src/animation/pawnLocomotionAnimation";
import type { PawnAnimationOwners, PawnLocomotionTicks, SpawnedPawnAnimationInputs } from "../../../src/assets/native/NativeCharacterVisual";
import { createMeleeHeldPawnEquipmentApplyQueue } from "../../../src/assets/native/pawnEquipmentApplyQueue";
import { animationFamiliesFile, memoizedAnimationFamilyClipsOrFailure } from "../../../src/assets/native/nativeAnimationFamilyClips";
import type { NativeAnimationRates } from "../../../src/assets/native/nativeProfileAnimationRates";
import type { AssetPackage } from "../../../src/assets/package/readAssetPackage";
import { npcRunsFromFirstTick } from "../../../src/scene/world/movement/core/pawnRunStart";
import type { LocomotionMode } from "../../../src/world/worldTypes";
import { nativeVisualClips } from "../../fixtures/nativeVisualFixture";
import { animationFamiliesDocument } from "./nativeAnimationFamiliesFixture";

const exactHandReference = (key: string, line: number, name: string) =>
  ({ key, line, reference: name, selectionPath: "base-class-direct-getter", status: "exact", matchingExportedClips: [{ name }] });

export const nativeVisualHandFamilyReferences = [
  exactHandReference("WaitAnimName[0]", 1, nativeVisualClips.idle),
  exactHandReference("RunAnimName[0]", 2, nativeVisualClips.run),
  exactHandReference("DeathAnimName[0]", 3, nativeVisualClips.death),
  exactHandReference("Atk01AnimName[0]", 4, nativeVisualClips.attack),
  exactHandReference("Atk02AnimName[0]", 5, nativeVisualClips.attack),
  exactHandReference("Atk03AnimName[0]", 6, nativeVisualClips.attack),
];

export function withNativeVisualHandFamilies(asset: AssetPackage, references: readonly unknown[] = nativeVisualHandFamilyReferences): AssetPackage {
  return { manifest: asset.manifest, files: new Map([...asset.files,
    [animationFamiliesFile, new TextEncoder().encode(JSON.stringify(animationFamiliesDocument(references)))]]) };
}

function bareHandedPawnLocomotion(families: PawnAnimationFamiliesOrFailure, animationRates: NativeAnimationRates | undefined): PawnLocomotionAnimation {
  return createPawnLocomotionAnimation({ families, weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick,
    animationRates });
}

export function bareHandedLocalPlayerLocomotion(asset: AssetPackage): PawnLocomotionAnimation {
  return bareHandedPawnLocomotion(memoizedAnimationFamilyClipsOrFailure(asset), undefined);
}

const firstAppRandDraw = () => 0;

export function bareHandedMeleeAttack(families: PawnAnimationFamiliesOrFailure, animationRates: NativeAnimationRates | undefined = undefined): MeleeAttackAnimation {
  return createMeleeAttackAnimation({ families, weaponType: () => ({ status: "resolved", weaponType: 0 }), appRand: firstAppRandDraw, animationRates });
}

export function localPlayerAnimationOwnersOf(locomotion: PawnLocomotionTicks, meleeAttack: MeleeAttackAnimation): PawnAnimationOwners {
  return { locomotion, meleeAttack, equipmentApply: createMeleeHeldPawnEquipmentApplyQueue("user-pawn", meleeAttack) };
}

export function bareHandedLocalPlayerAnimationOwners(asset: AssetPackage, locomotion: PawnLocomotionAnimation = bareHandedLocalPlayerLocomotion(asset)): PawnAnimationOwners {
  return localPlayerAnimationOwnersOf(locomotion, bareHandedMeleeAttack(memoizedAnimationFamilyClipsOrFailure(asset)));
}

const bareHandedSpawnGait: LocomotionMode = "run";

export interface BareHandedSpawnedPawns {
  readonly inputs: SpawnedPawnAnimationInputs;
  locomotionOf(entityId: string): PawnLocomotionAnimation;
}

export function bareHandedSpawnedPawns(): BareHandedSpawnedPawns {
  const locomotions = new Map<string, PawnLocomotionAnimation>();
  return {
    inputs: {
      locomotionOfPawn(entityId, families, animationRates) {
        const locomotion = bareHandedPawnLocomotion(families, animationRates);
        locomotions.set(entityId, locomotion);
        return { ...localPlayerAnimationOwnersOf(locomotion, bareHandedMeleeAttack(families, animationRates)), gait: () => bareHandedSpawnGait };
      },
    },
    locomotionOf(entityId) {
      const locomotion = locomotions.get(entityId);
      if (locomotion === undefined) throw new Error(`${entityId} has no bare-handed pawn locomotion yet.`);
      return locomotion;
    },
  };
}
