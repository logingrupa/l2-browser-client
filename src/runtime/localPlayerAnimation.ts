import { createMeleeAttackAnimation, meleeAttackWeaponTypeFailedReason, type MeleeAttackAnimation } from "../animation/meleeAttackAnimation";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../animation/pawnLocomotionAnimation";
import { runPrivateStoreReader } from "../animation/privateStoreAction";
import type { SkillCastAnimationWiring } from "../animation/skillCastAnimationWiring";
import type { NativeCharacterProfile } from "../assets/native/NativeCharacterVisual";
import { memoizedAnimationFamilyClipsOrFailure } from "../assets/native/nativeAnimationFamilyClips";
import type { NativePlayerProfile } from "../assets/native/loadNativePlayerProfiles";
import { resolveNativeCharacterBoneAnchor } from "../assets/native/nativeCharacterBoneAnchor";
import { resolveNativeLocomotionClips } from "../assets/native/nativeLocomotion";
import { resolveNativeSpecialAttackPreview } from "../assets/native/nativeSpecialAttackPreview";
import { createMeleeHeldPawnEquipmentApplyQueue, type PawnEquipmentApplyQueue } from "../assets/native/pawnEquipmentApplyQueue";
import type { WeaponHandnessOfItem } from "../assets/native/weapongrpHandness";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import type { NativeActionCueCoverage } from "../audio/nativeActionCuePreview";
import type { NativeFootstepDefinition } from "../audio/nativeFootstepPreview";
import { nativeFootstepDefinitionsOf } from "../audio/nativeFootstepDefinitions";
import type { PawnRunStart } from "../scene/world/movement/core/pawnRunStart";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEvent } from "../world/worldTypes";
import { casterRightHandAnchorId } from "./createNativeSliceEffects";
import { createEquippedWeaponAnimTypeFollower, followEntityEquippedWeaponAnimType } from "./equippedWeaponAnimTypeFollower";
import { followPawnLocomotionServerInputs } from "./pawnLocomotionServerInputs";
import { followServedAttackSpeedRate, followServedCastSpeedRate } from "./servedSpeedRateServerInputs";

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

const localPlayerId = "local-player";

export interface LocalPlayerAnimationInputs {
  readonly fighter: AssetPackage;
  readonly playerProfile: NativePlayerProfile;
  readonly configuredPlayer: NativeCharacterProfile;
  readonly handnessOfItem: WeaponHandnessOfItem;
  readonly actionCueCoverage: readonly NativeActionCueCoverage[];
  readonly appRand: () => number;
  readonly runStartOf: (entityId: string) => PawnRunStart;
}

export interface LocalPlayerAnimation {
  readonly locomotion: PawnLocomotionAnimation;
  readonly meleeAttack: MeleeAttackAnimation;
  readonly equipmentApply: PawnEquipmentApplyQueue;
  readonly footstepDefinitions: readonly NativeFootstepDefinition[];
  readonly locomotionClips: ReturnType<typeof resolveNativeLocomotionClips>;
  readonly specialAttackPreview: ReturnType<typeof resolveNativeSpecialAttackPreview>;
  readonly rightHandBoneAnchor: ReturnType<typeof resolveNativeCharacterBoneAnchor>;
  readonly profile: NativeCharacterProfile;
  followServerInputs(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], stopLocalMove: () => void,
    skillCast: Pick<SkillCastAnimationWiring, "stopNativeAction" | "setServedCastSpeedRate">): () => void;
}

export function createLocalPlayerAnimation(inputs: LocalPlayerAnimationInputs): LocalPlayerAnimation {
  const { fighter, playerProfile, configuredPlayer } = inputs;
  const weaponAnimType = createEquippedWeaponAnimTypeFollower(inputs.handnessOfItem, meleeAttackWeaponTypeFailedReason, "player");
  const families = memoizedAnimationFamilyClipsOrFailure(fighter);
  const locomotion = createPawnLocomotionAnimation({ families, weaponType: () => weaponAnimType.current(),
    runStart: () => inputs.runStartOf(localPlayerId), animationRates: playerProfile.animationRates });
  const footstepDefinitions = nativeFootstepDefinitionsOf(fighter, {
    profileWalkFirstWalks: playerProfile.clips.walk === undefined ? [] : locomotion.selectableWalkClips(playerProfile.clips.walk),
    profileRunFirstRuns: locomotion.selectableRunClips(playerProfile.clips.run) });
  const locomotionClips = resolveNativeLocomotionClips(fighter, playerProfile.clips.run, footstepDefinitions, playerProfile.clips.walk);
  const specialAttackPreview = resolveNativeSpecialAttackPreview(playerProfile, inputs.actionCueCoverage);
  const rightHandBoneAnchor = resolveNativeCharacterBoneAnchor(playerProfile, fighter, "RightHandBone");
  const meleeAttack = createMeleeAttackAnimation({ families, appRand: inputs.appRand, weaponType: () => weaponAnimType.current(),
    animationRates: playerProfile.animationRates, currentWaitAnimation: () => locomotion.currentWaitAnimation() });
  const equipmentApply = createMeleeHeldPawnEquipmentApplyQueue("user-pawn", meleeAttack);
  const profile: NativeCharacterProfile = { ...configuredPlayer, ...(specialAttackPreview.clip ? { specialAttackClip: specialAttackPreview.clip } : {}),
    boneAnchors: rightHandBoneAnchor.binding ? [{ id: casterRightHandAnchorId, sourceObject: rightHandBoneAnchor.binding.sourceObject,
    boneName: rightHandBoneAnchor.binding.boneName }] : [], localPlayerAnimationOwners: { locomotion, meleeAttack, equipmentApply } };
  return {
    locomotion, meleeAttack, equipmentApply, footstepDefinitions, locomotionClips, specialAttackPreview, rightHandBoneAnchor, profile,
    followServerInputs(adapter, initialSpawns, stopLocalMove, skillCast) {
      const releaseWeaponAnimType = followEntityEquippedWeaponAnimType(adapter, initialSpawns, localPlayerId, weaponAnimType);
      const stopNativeAction = () => { meleeAttack.stopNativeAction(); skillCast.stopNativeAction(); equipmentApply.primeActionEnd(); };
      const releaseLocomotionInputs = followPawnLocomotionServerInputs(adapter, initialSpawns, localPlayerId, locomotion,
        { stopMove: stopLocalMove, stopNativeAction }, { readPrivateStoreType: storeType => runPrivateStoreReader(storeType, meleeAttack, stopNativeAction) });
      const releaseAttackSpeedRate = followServedAttackSpeedRate(adapter, initialSpawns, localPlayerId, meleeAttack);
      const releaseCastSpeedRate = followServedCastSpeedRate(adapter, initialSpawns, localPlayerId, skillCast);
      return () => { releaseCastSpeedRate(); releaseAttackSpeedRate(); releaseLocomotionInputs(); releaseWeaponAnimType(); };
    },
  };
}
