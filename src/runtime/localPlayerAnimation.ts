import { createMeleeAttackAnimation, meleeAttackWeaponTypeFailedReason, type MeleeAttackAnimation } from "../animation/meleeAttackAnimation";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../animation/pawnLocomotionAnimation";
import type { SkillCastAnimationWiring } from "../animation/skillCastAnimationWiring";
import type { NativeCharacterProfile } from "../assets/native/NativeCharacterVisual";
import { memoizedAnimationFamilyClipsOrFailure } from "../assets/native/nativeAnimationFamilyClips";
import type { NativePlayerProfile } from "../assets/native/loadNativePlayerProfiles";
import { resolveNativeCharacterBoneAnchor } from "../assets/native/nativeCharacterBoneAnchor";
import { resolveNativeLocomotionClips } from "../assets/native/nativeLocomotion";
import { resolveNativeSpecialAttackPreview } from "../assets/native/nativeSpecialAttackPreview";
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
import { followServedAttackSpeedRate } from "./attackSpeedRateServerInput";
import { followPawnLocomotionServerInputs } from "./pawnLocomotionServerInputs";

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
  readonly footstepDefinitions: readonly NativeFootstepDefinition[];
  readonly locomotionClips: ReturnType<typeof resolveNativeLocomotionClips>;
  readonly specialAttackPreview: ReturnType<typeof resolveNativeSpecialAttackPreview>;
  readonly rightHandBoneAnchor: ReturnType<typeof resolveNativeCharacterBoneAnchor>;
  readonly profile: NativeCharacterProfile;
  followServerInputs(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], stopLocalMove: () => void,
    skillCast: Pick<SkillCastAnimationWiring, "stopNativeAction">): () => void;
}

export function createLocalPlayerAnimation(inputs: LocalPlayerAnimationInputs): LocalPlayerAnimation {
  const { fighter, playerProfile, configuredPlayer } = inputs;
  const weaponAnimType = createEquippedWeaponAnimTypeFollower(inputs.handnessOfItem, meleeAttackWeaponTypeFailedReason, "player");
  const locomotion = createPawnLocomotionAnimation({ families: memoizedAnimationFamilyClipsOrFailure(fighter), weaponType: () => weaponAnimType.current(),
    runStart: () => inputs.runStartOf(localPlayerId), animationRates: playerProfile.animationRates });
  const footstepDefinitions = nativeFootstepDefinitionsOf(fighter, {
    profileWalkFirstWalks: playerProfile.clips.walk === undefined ? [] : locomotion.selectableWalkClips(playerProfile.clips.walk),
    profileRunFirstRuns: locomotion.selectableRunClips(playerProfile.clips.run) });
  const locomotionClips = resolveNativeLocomotionClips(fighter, playerProfile.clips.run, footstepDefinitions, playerProfile.clips.walk);
  const specialAttackPreview = resolveNativeSpecialAttackPreview(playerProfile, inputs.actionCueCoverage);
  const rightHandBoneAnchor = resolveNativeCharacterBoneAnchor(playerProfile, fighter, "RightHandBone");
  const meleeAttack = createMeleeAttackAnimation({ pawnPackage: fighter, appRand: inputs.appRand, weaponType: () => weaponAnimType.current(),
    animationRates: playerProfile.animationRates });
  const profile: NativeCharacterProfile = { ...configuredPlayer, clips: { ...configuredPlayer.clips,
    ...(specialAttackPreview.clip ? { specialAttack: specialAttackPreview.clip } : {}),
  }, boneAnchors: rightHandBoneAnchor.binding ? [{ id: casterRightHandAnchorId, sourceObject: rightHandBoneAnchor.binding.sourceObject,
    boneName: rightHandBoneAnchor.binding.boneName }] : [], localPlayerMeleeAttack: meleeAttack, localPlayerLocomotion: locomotion };
  return {
    locomotion, meleeAttack, footstepDefinitions, locomotionClips, specialAttackPreview, rightHandBoneAnchor, profile,
    followServerInputs(adapter, initialSpawns, stopLocalMove, skillCast) {
      const releaseWeaponAnimType = followEntityEquippedWeaponAnimType(adapter, initialSpawns, localPlayerId, weaponAnimType);
      const releaseLocomotionInputs = followPawnLocomotionServerInputs(adapter, initialSpawns, localPlayerId, locomotion,
        { stopMove: stopLocalMove, stopNativeAction: () => { meleeAttack.stopNativeAction(); skillCast.stopNativeAction(); } });
      const releaseAttackSpeedRate = followServedAttackSpeedRate(adapter, initialSpawns, localPlayerId, meleeAttack);
      return () => { releaseAttackSpeedRate(); releaseLocomotionInputs(); releaseWeaponAnimType(); };
    },
  };
}
