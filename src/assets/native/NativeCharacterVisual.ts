import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { WorldEntity, LocomotionMode } from "../../world/worldTypes";
import { CharacterAnimator, motionlessCharacterAnimationDriver } from "../../animation/CharacterAnimator";
import type { CharacterBounds, CharacterVisual, CharacterVisualFactory } from "../CharacterVisual";
import type { AssetPackage } from "../package/readAssetPackage";
import { NativeActorDriver } from "./nativeActorDriver";
import { NativeActor, type NativeBoneAnchor } from "./NativeActor";
import type { NativeActionCuePlayer, NativeActionCuePreview } from "../../audio/nativeActionCuePreview";
import type { NativeClipPreviewHub } from "./nativeClipPreview";
import { listActorClips } from "../../animation/actorClipPlayback";
import type { MeleeAttackAnimation } from "../../animation/meleeAttackAnimation";
import type { PawnAnimationFamiliesOrFailure, PawnLocomotionAnimation } from "../../animation/pawnLocomotionAnimation";
import { memoizedAnimationFamilyClipsOrFailure, type NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";
import type { NativeAnimationRates } from "./nativeProfileAnimationRates";
import type { ArmorProfile, EquippedItemCharacter, PawnWeaponAttachInputs } from "./nativeEquippedItemPresentation";
import { NativeEquippedBodyPartItems } from "./nativeEquippedBodyPartItems";
import type { BoneAnchorProfile } from "./nativeCharacterBoneAnchor";
import type { WeaponAttachIdMode } from "./nativeWeaponAttachSlot";
import type { NativeEquippedItemSource } from "./nativeEquippedItemSource";
import type { ActorMaterialPrograms } from "./actorMaterialPrograms";
import { convertedActorForwardAxis } from "./convertedActorForwardAxis";
import type { PawnEquipmentApplyQueue } from "./pawnEquipmentApplyQueue";

export type NativeCharacterAssetLoader = (signal: AbortSignal) => Promise<AssetPackage>;

const [convertedActorForwardX, , convertedActorForwardZ] = convertedActorForwardAxis;
const yawAligningConvertedActorForwardWithAdapterHeadingZero = -Math.atan2(convertedActorForwardX, convertedActorForwardZ);
const localPlayerDefaultGait: LocomotionMode = "run";

export interface NativeCharacterProfile {
  readonly asset: AssetPackage | NativeCharacterAssetLoader;
  readonly specialAttackClip?: string;
  readonly profileServedAnimationFamilies?: NativeAnimationFamilyClips | string;
  readonly actorScale?: Vector3;
  readonly boneAnchors?: readonly { id: string; sourceObject: string; boneName: string }[];
  readonly boneAnchorProfile?: BoneAnchorProfile;
  readonly armorProfile?: ArmorProfile;
  readonly localPlayerAnimationOwners?: PawnAnimationOwners;
  readonly weaponAttach?: PawnWeaponAttachInputs;
  readonly animationRates?: NativeAnimationRates;
}

const weaponAttachIdModeOfEntityKind: Readonly<Partial<Record<WorldEntity["kind"], WeaponAttachIdMode>>> = {
  "local-player": "object-id", "remote-player": "direct-class-id",
};

export type PawnMeleeAttack = Pick<MeleeAttackAnimation, "runOnAttack" | "action" | "tickNativeActionProcess" | "runMagicCancel" | "noteChannelZeroClipStarted">;

export type PawnLocomotionTicks = Pick<PawnLocomotionAnimation, "checkSameAnim" | "tickStationary" | "tickMoving" | "tickKeepingActionClip" | "tickFalling"
  | "playMagicCancelWait" | "takePendingPlayAnimations" | "setModelLoaded"
  | "noteNonLocomotionClipTookChannelZero" | "setLinkedSkeletalMesh" | "isDead" | "takePendingStopMove">;

export interface PawnAnimationOwners {
  readonly locomotion: PawnLocomotionTicks;
  readonly meleeAttack: PawnMeleeAttack;
  readonly equipmentApply: PawnEquipmentApplyQueue;
}

export interface PawnMovementInputs extends PawnAnimationOwners {
  readonly gait: () => LocomotionMode | null;
}

export interface SpawnedPawnAnimationInputs {
  locomotionOfPawn(entityId: string, families: PawnAnimationFamiliesOrFailure, animationRates: NativeAnimationRates | undefined): PawnMovementInputs;
}

async function loadNativeCharacterAsset(asset: NativeCharacterProfile["asset"], signal: AbortSignal): Promise<AssetPackage> {
  if (typeof asset !== "function") return asset;
  const loaded = await asset(signal);
  signal.throwIfAborted();
  return loaded;
}

function localPlayerPawnMovement(profile: NativeCharacterProfile, currentEntity: () => WorldEntity): PawnMovementInputs | undefined {
  const owners = profile.localPlayerAnimationOwners;
  return owners && { ...owners, gait: () => currentEntity().locomotion ?? localPlayerDefaultGait };
}

function animationFamiliesOfProfile(profile: NativeCharacterProfile, asset: AssetPackage): PawnAnimationFamiliesOrFailure {
  const served = profile.profileServedAnimationFamilies;
  return served === undefined ? memoizedAnimationFamilyClipsOrFailure(asset) : () => served;
}

export function nativeCharacterFactory(profiles: ReadonlyMap<string, NativeCharacterProfile>, equippedItemSource: NativeEquippedItemSource,
  materialPrograms: ActorMaterialPrograms, actionCuePreview?: NativeActionCuePreview, footstepPreview?: Pick<NativeActionCuePreview, "bindActor">,
  clipPreview?: Pick<NativeClipPreviewHub, "register">, spawnedPawns?: SpawnedPawnAnimationInputs): CharacterVisualFactory {
  return (scene: Scene, initial: WorldEntity, status?: (message: string) => void): CharacterVisual => {
    let unregisterPreview: (() => void) | undefined;
    const root = new TransformNode(`entity:${initial.id}`, scene);
    root.setEnabled(false);
    const animation = new CharacterAnimator(motionlessCharacterAnimationDriver);
    animation.setState(initial.animation);
    const lifetime = new AbortController();
    let current = initial, actor: NativeActor | undefined, driver: NativeActorDriver | undefined, disposed = false;
    let characterAsset: AssetPackage | undefined;
    let unpublishedDriverOwningCleanup: NativeActorDriver | undefined;
    let equipmentApply: PawnEquipmentApplyQueue | undefined, unsubscribeSetPawnResource: (() => void) | undefined;
    let locomotionOfModel: PawnLocomotionTicks | undefined;
    const anchors: { id: string; handle: NativeBoneAnchor }[] = [];
    let placement: TransformNode | undefined, initialized = false, readySettled = false, loadFailureDiagnostic: string | null = null;
    let resolveReady!: () => void, rejectReady!: (error: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    void ready.catch(() => undefined);
    let bounds: CharacterBounds = { minimum: new Vector3(-.2, 0, -.2), maximum: new Vector3(.2, .45, .2),
      labelHeight: .6, selectionRadius: .25 };
    const profile = profiles.get(initial.appearanceId ?? "");
    const weaponAttachIdMode = weaponAttachIdModeOfEntityKind[initial.kind];
    const weaponAttach = profile?.weaponAttach && weaponAttachIdMode ? { ...profile.weaponAttach, idMode: weaponAttachIdMode } : undefined;
    const equippedItemCharacter = (asset: AssetPackage): EquippedItemCharacter => ({ asset,
      ...(profile?.boneAnchorProfile ? { boneAnchorProfile: profile.boneAnchorProfile } : {}), ...(profile?.armorProfile ? { armorProfile: profile.armorProfile } : {}),
      ...(weaponAttach ? { weaponAttach } : {}) });
    const updateBodyPartItems = () => {
      if (actor && characterAsset && initialized && !disposed) bodyPartItems.update(actor, current.equipment, equippedItemCharacter(characterAsset));
    };
    const tagMeshes = (owner: NativeActor) => {
      for (const mesh of owner.ownedMeshes()) { mesh.isPickable = mesh.getTotalVertices() > 0; mesh.metadata = { ...mesh.metadata, clientEntityId: initial.id }; }
    };
    const bodyPartItems = new NativeEquippedBodyPartItems(equippedItemSource, lifetime.signal, message => status?.(message),
      () => { if (actor && !disposed) tagMeshes(actor); }, read => locomotionOfModel?.setLinkedSkeletalMesh(read));
    const dispose = () => {
      if (disposed) return;
      disposed = true; lifetime.abort();
      if (!readySettled) { readySettled = true; rejectReady(new DOMException("Native character loading was cancelled.", "AbortError")); }
      unregisterPreview?.(); unregisterPreview = undefined;
      unsubscribeSetPawnResource?.(); unsubscribeSetPawnResource = undefined; equipmentApply = undefined;
      locomotionOfModel?.setModelLoaded(false);
      animation.dispose(); unpublishedDriverOwningCleanup?.dispose();
      bodyPartItems.dispose();
      for (const anchor of anchors) anchor.handle.dispose();
      actor?.dispose(); placement?.dispose(); root.dispose();
      actor = undefined; driver = undefined; unpublishedDriverOwningCleanup = undefined; initialized = false; locomotionOfModel = undefined;
      scene.onDisposeObservable.remove(observer);
    };
    const observer = scene.onDisposeObservable.add(dispose);
    const initialize = async (): Promise<void> => {
      if (!profile) throw new Error(`${initial.displayName}: native profile unavailable.`);
      const asset = await loadNativeCharacterAsset(profile.asset, lifetime.signal);
      characterAsset = asset;
      const loaded = await NativeActor.create(scene, asset, materialPrograms, lifetime.signal);
      if (disposed) { loaded.dispose(); lifetime.signal.throwIfAborted(); }
      actor = loaded;
      loaded.root.setEnabled(false);
      const anchorIds = new Set<string>();
      for (const binding of profile.boneAnchors ?? []) {
        if (!binding.id || anchorIds.has(binding.id)) throw new Error("Native rig anchor ID is missing or duplicated.");
        anchorIds.add(binding.id);
        anchors.push({ id: binding.id, handle: loaded.createBoneAnchor(binding.sourceObject, binding.boneName) });
      }
      if (profile.actorScale && !profile.actorScale.asArray().every(value => Number.isFinite(value) && value > 0)) {
        throw new Error("Native profile actor scale must be finite and positive.");
      }
      placement = new TransformNode(`${initial.id}:native-actor-placement`, scene);
      placement.scaling.copyFrom(profile.actorScale ?? Vector3.OneReadOnly);
      placement.rotation.y = yawAligningConvertedActorForwardWithAdapterHeadingZero;
      loaded.root.parent = placement;
      const pawnMovement = initial.kind === "local-player" ? localPlayerPawnMovement(profile, () => current)
        : spawnedPawns?.locomotionOfPawn(initial.id, animationFamiliesOfProfile(profile, asset), profile.animationRates);
      if (!pawnMovement) throw new Error(`${initial.displayName}: no pawn locomotion owner drives its native model.`);
      equipmentApply = pawnMovement.equipmentApply;
      locomotionOfModel = pawnMovement.locomotion;
      unsubscribeSetPawnResource = equipmentApply.subscribeSetPawnResource(updateBodyPartItems);
      const specialAttackClip = profile.specialAttackClip;
      if (specialAttackClip && !loaded.clips.some(clip => clip.name === specialAttackClip)) throw new Error(`Native profile clip ${specialAttackClip} is missing.`);
      const cuePlayers = [actionCuePreview?.bindActor(initial.id, asset), footstepPreview?.bindActor(initial.id, asset)]
        .filter((player): player is NativeActionCuePlayer => player !== undefined);
      const listing = listActorClips(loaded.clips, loaded.clipEvents);
      const candidateDriver = new NativeActorDriver(loaded, profile.specialAttackClip, listing, { ...pawnMovement, yawRadians: () => root.rotation.y },
        cuePlayers);
      unpublishedDriverOwningCleanup = candidateDriver;
      const bindPoseBounds = loaded.measureBounds(), bindPoseSize = bindPoseBounds.max.subtract(bindPoseBounds.min);
      if (![...bindPoseBounds.min.asArray(), ...bindPoseBounds.max.asArray()].every(Number.isFinite) || bindPoseSize.y <= 0) {
        throw new Error("Native model has no finite visible bounds.");
      }
      bounds = { minimum: bindPoseBounds.min, maximum: bindPoseBounds.max,
        labelHeight: bindPoseBounds.max.y + Math.max(.06, bindPoseSize.y * .12),
        selectionRadius: Math.max(bindPoseSize.x, bindPoseSize.z) / 2 + .04 };
      candidateDriver.selectActionPreviewWithoutRestartingClip(current.actionPreview);
      candidateDriver.setState(current.animation);
      driver = candidateDriver; animation.replaceDriver(driver); unpublishedDriverOwningCleanup = undefined;
      pawnMovement.locomotion.setModelLoaded(true);
      if (clipPreview) {
        const previewDriver = candidateDriver;
        unregisterPreview = clipPreview.register(initial.id, {
          play: (clip, request) => {
            if (disposed || driver !== previewDriver) throw new Error("The native model was replaced.");
            previewDriver.playClipKeepingRequestedState(clip, request);
          },
          magicCancel: () => { if (!disposed && driver === previewDriver) previewDriver.magicCancel(); },
          releaseChannelZeroToMovementUpdate: () => { if (!disposed && driver === previewDriver) previewDriver.releaseChannelZeroToMovementUpdate(); },
          get previewing() { return driver === previewDriver ? previewDriver.previewing : null; },
          get previewClock() { return driver === previewDriver ? previewDriver.previewClock : null; },
          listing,
        });
      }
      placement.parent = root; tagMeshes(actor);
      initialized = true; loaded.root.setEnabled(true); root.setEnabled(true);
      readySettled = true; resolveReady(); status?.(`${initial.displayName}: native model loaded.`);
      updateBodyPartItems();
    };
    void initialize().catch((error: unknown) => {
      if (disposed) return;
      loadFailureDiagnostic = error instanceof Error ? error.message : "Native model could not be loaded.";
      readySettled = true; rejectReady(error);
      status?.(loadFailureDiagnostic);
      dispose();
    });
    return { root, animation, ready, get hasNativeModel() { return initialized; }, get bounds() { return bounds; },
      get missingAssetDiagnostic() { return loadFailureDiagnostic ?? bodyPartItems.diagnostic; },
      get modelId() { return initialized && characterAsset ? characterAsset.manifest.id : null; },
      attachmentSnapshot: () => [...anchors.map(({ id, handle }) => ({ id, ...handle.inspection() })), ...bodyPartItems.anchorSnapshots()],
      armorRenderSlots: () => bodyPartItems.armorRenderSlotInspection(),
      attachmentAnchor: id => {
        const handle = anchors.find(row => row.id === id)?.handle;
        return handle?.isValid() ? handle : null;
      },
      sourceClock: () => initialized && actor && !disposed ? actor.clock() : null,
      get forwardDirection() {
        if (!initialized || !actor) return null;
        root.computeWorldMatrix(true);
        actor.root.parent?.computeWorldMatrix(true);
        actor.root.computeWorldMatrix(true);
        return actor.root.getDirection(Vector3.FromArray(convertedActorForwardAxis)).normalize();
      },
      setEntity(entity) {
        current = entity;
        driver?.selectActionPreviewWithoutRestartingClip(entity.actionPreview);
        equipmentApply?.onEquipItem();
      }, dispose };
  };
}
