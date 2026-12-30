import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { WorldEntity, AnimationState, LocomotionMode, SourceActionPreview } from "../../world/worldTypes";
import { CharacterAnimator, motionlessCharacterAnimationDriver, type CharacterAnimationDriver, type CharacterPlayback } from "../../animation/CharacterAnimator";
import { bindPoseActiveClip } from "../../animation/bindPoseActiveClip";
import type { CharacterBounds, CharacterVisual, CharacterVisualFactory } from "../CharacterVisual";
import type { AssetPackage } from "../package/readAssetPackage";
import { NativeActor, type NativeActorClock, type NativeBoneAnchor } from "./NativeActor";
import type { NativeActionCuePlayer, NativeActionCuePreview } from "../../audio/nativeActionCuePreview";
import type { NativeClipPreviewHub } from "./nativeClipPreview";
import { parseActorClipEvents } from "./actorClipEvents";
import { listActorClips, sourcePacedClipPlay, type ActorClipListing, type ActorClipPacing, type ActorClipPlayRequest } from "../../animation/actorClipPlayback";
import { attackShotCountOfClip } from "./nativeClipNotifies";
import type { MeleeAttackAnimation } from "../../animation/meleeAttackAnimation";
import { clipPacingOfAttackPlayAnim } from "../../animation/meleeAttackPlayRate";
import type { PawnAnimationFamiliesOrFailure, PawnChannelRequest, PawnLocomotionAnimation } from "../../animation/pawnLocomotionAnimation";
import type { PawnLocomotionAnimationChoice } from "./pawnLocomotionAnimationSelection";
import { memoizedAnimationFamilyClipsOrFailure, type NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";
import type { NativeAnimationRates } from "./nativeProfileAnimationRates";
import type { ArmorProfile, EquippedItemCharacter, PawnWeaponAttachInputs } from "./nativeEquippedItemPresentation";
import { NativeEquippedBodyPartItems } from "./nativeEquippedBodyPartItems";
import type { BoneAnchorProfile } from "./nativeCharacterBoneAnchor";
import type { WeaponAttachIdMode } from "./nativeWeaponAttachSlot";
import type { NativeEquippedItemSource } from "./nativeEquippedItemSource";
import type { ActorMaterialPrograms } from "./actorMaterialPrograms";
import { convertedActorForwardAxis } from "./convertedActorForwardAxis";

export type NativeCharacterAssetLoader = (signal: AbortSignal) => Promise<AssetPackage>;

const [convertedActorForwardX, , convertedActorForwardZ] = convertedActorForwardAxis;
const yawAligningConvertedActorForwardWithAdapterHeadingZero = -Math.atan2(convertedActorForwardX, convertedActorForwardZ);
const localPlayerDefaultGait: LocomotionMode = "run";

export interface NativeProfileActionClips {
  readonly attack?: string;
  readonly specialAttack?: string;
}

export interface NativeCharacterProfile {
  readonly asset: AssetPackage | NativeCharacterAssetLoader;
  readonly clips: NativeProfileActionClips;
  readonly profileServedAnimationFamilies?: NativeAnimationFamilyClips | string;
  readonly actorScale?: Vector3;
  readonly boneAnchors?: readonly { id: string; sourceObject: string; boneName: string }[];
  readonly boneAnchorProfile?: BoneAnchorProfile;
  readonly armorProfile?: ArmorProfile;
  readonly localPlayerMeleeAttack?: LocalPlayerMeleeAttack;
  readonly localPlayerLocomotion?: PawnLocomotionTicks;
  readonly weaponAttach?: PawnWeaponAttachInputs;
  readonly animationRates?: NativeAnimationRates;
}

const weaponAttachIdModeOfEntityKind: Readonly<Partial<Record<WorldEntity["kind"], WeaponAttachIdMode>>> = {
  "local-player": "object-id", "remote-player": "direct-class-id",
};

type LocalPlayerMeleeAttack = Pick<MeleeAttackAnimation, "runOnAttack" | "tickNativeActionProcess">;

export type PawnLocomotionTicks = Pick<PawnLocomotionAnimation, "tickStationary" | "tickMoving" | "tickKeepingActionClip"
  | "noteNonLocomotionClipTookChannelZero" | "isDead" | "takePendingStopMove">;

export type PawnFirstAttackSelection = (isLoadedClip: (clip: string) => boolean) => PawnLocomotionAnimationChoice;

export interface PawnMovementInputs {
  readonly locomotion: PawnLocomotionTicks;
  readonly gait: () => LocomotionMode | null;
  readonly firstAttack: PawnFirstAttackSelection | null;
}

export interface SpawnedPawnAnimationInputs {
  locomotionOfPawn(entityId: string, families: PawnAnimationFamiliesOrFailure, animationRates: NativeAnimationRates | undefined): PawnMovementInputs;
}

interface PawnMovementAnimation extends PawnMovementInputs {
  readonly yawRadians: () => number;
}

type PawnMovementState = "idle" | "run" | "walk";
type ShownState = PawnMovementState | "attack" | "specialAttack";
type ChannelZeroShowing = ShownState | "attackWithoutClip" | "clipPreview";

const isPawnMovementState = (state: string): state is PawnMovementState => state === "idle" || state === "run" || state === "walk";

async function loadNativeCharacterAsset(asset: NativeCharacterProfile["asset"], signal: AbortSignal): Promise<AssetPackage> {
  if (typeof asset !== "function") return asset;
  const loaded = await asset(signal);
  signal.throwIfAborted();
  return loaded;
}

function stateToResumeWithoutReplayingAttack(state: AnimationState): AnimationState {
  return state === "attack" ? "idle" : state;
}

function localPlayerPawnMovement(profile: NativeCharacterProfile, currentEntity: () => WorldEntity): PawnMovementInputs | undefined {
  const locomotion = profile.localPlayerLocomotion;
  return locomotion && { locomotion, gait: () => currentEntity().locomotion ?? localPlayerDefaultGait, firstAttack: null };
}

function animationFamiliesOfProfile(profile: NativeCharacterProfile, asset: AssetPackage): PawnAnimationFamiliesOrFailure {
  const served = profile.profileServedAnimationFamilies;
  return served === undefined ? memoizedAnimationFamilyClipsOrFailure(asset) : () => served;
}

class NativeActorDriver implements CharacterAnimationDriver {
  private requested: AnimationState = "idle";
  private actionPreview: SourceActionPreview | undefined;
  private showing: ChannelZeroShowing = "idle";
  private previewClip: string | null = null;
  private completedPreviewClock: NativeActorClock | null = null;
  private channelZeroClipStarts = 0;
  private channelZeroClipStartsAtAttackEvent = 0;
  constructor(private readonly actor: NativeActor, private readonly clips: NativeProfileActionClips, private readonly clipListing: ActorClipListing,
    private readonly pawnMovement: PawnMovementAnimation, private readonly cuePlayers: readonly NativeActionCuePlayer[],
    private readonly meleeAttack: LocalPlayerMeleeAttack | undefined) {}
  private readonly isLoadedClip = (clip: string): boolean => this.actor.clips.some(loaded => loaded.name === clip);
  private get dead(): boolean { return this.pawnMovement.locomotion.isDead(); }
  private get specialAttackClip(): string {
    if (!this.clips.specialAttack) throw new Error("Native special attack preview requires an explicit verified source clip.");
    return this.clips.specialAttack;
  }
  private show(state: AnimationState) {
    if (state !== "attack") { this.keepShowingCurrentSequence(this.movementStateOf(state)); return; }
    if (this.actionPreview === "special-attack") this.startShowing("specialAttack", this.specialAttackClip, "once");
    else if (this.meleeAttack) this.showSelectedMeleeAttack(this.meleeAttack);
    else if (this.pawnMovement.firstAttack) this.showFirstAttackOfFamilies(this.pawnMovement.firstAttack);
    else this.startShowing("attack", this.profileAttackClip, "once");
  }
  private get profileAttackClip(): string {
    if (!this.clips.attack) throw new Error("Native attack requires an explicit verified profile attack clip.");
    return this.clips.attack;
  }
  private showFirstAttackOfFamilies(firstAttack: PawnFirstAttackSelection): void {
    const choice = firstAttack(this.isLoadedClip);
    if (choice.status === "play") this.startShowing("attack", choice.clip, "once");
    else this.keepShowingCurrentSequence("idle");
  }
  private showSelectedMeleeAttack(meleeAttack: LocalPlayerMeleeAttack): void {
    const { clipToPlay } = meleeAttack.runOnAttack(this.isLoadedClip);
    if (clipToPlay !== null) this.startShowing("attack", clipToPlay.clip, "once", clipPacingOfAttackPlayAnim(clipToPlay.pacing));
    else this.keepShowingCurrentSequence("attackWithoutClip");
    this.channelZeroClipStartsAtAttackEvent = this.channelZeroClipStarts;
  }
  private tickMeleeAttackAction(meleeAttack: LocalPlayerMeleeAttack): void {
    const { action, clipToPlay } = meleeAttack.tickNativeActionProcess({ clip: this.actor.clock().clip, isLoadedClip: this.isLoadedClip,
      replacedSinceAttackEvent: this.channelZeroClipStarts !== this.channelZeroClipStartsAtAttackEvent,
      attackShotCountOfClip: clip => attackShotCountOfClip(this.clipListing.clips, clip) });
    if (clipToPlay !== null) this.startShowing("attack", clipToPlay.clip, "once", clipPacingOfAttackPlayAnim(clipToPlay.pacing));
    else if (this.showing === "attackWithoutClip" && action.process === "none") this.show("idle");
  }
  private keepShowingCurrentSequence(displayed: PawnMovementState | "attackWithoutClip"): void {
    this.previewClip = null; this.completedPreviewClock = null;
    this.showing = displayed;
  }
  private endMovingStateAtHandlerStopMove(): void {
    if (this.requested === "run") this.requested = "idle";
    if (this.showing === "run" || this.showing === "walk") this.keepShowingCurrentSequence("idle");
  }
  private movementStateOf(state: Exclude<AnimationState, "attack">): PawnMovementState {
    if (state !== "run") return "idle";
    return this.pawnMovement.gait() === "walk" ? "walk" : "run";
  }
  private movementStateOfRequestedState(): PawnMovementState {
    return this.requested === "attack" ? "idle" : this.movementStateOf(this.requested);
  }
  private tickPawnMovement(deltaSeconds: number): void {
    const { locomotion: animation, yawRadians, gait } = this.pawnMovement, shown = this.showing, clock = this.actor.clock();
    const channel = { clip: clock.clip, rate: this.actor.playRate, elapsedSeconds: clock.elapsedSeconds, completed: clock.completed,
      isLoadedClip: this.isLoadedClip };
    if (!isPawnMovementState(shown)) {
      this.applyPawnChannelRequest(animation.tickKeepingActionClip({ deltaSeconds, yawRadians: yawRadians(), moving: this.requested === "run", channel }),
        this.movementStateOfRequestedState());
      return;
    }
    const tick = { deltaSeconds, yawRadians: yawRadians(), channel };
    const request = shown === "idle" ? animation.tickStationary(tick) : animation.tickMoving({ ...tick, gait: gait() });
    this.applyPawnChannelRequest(request, shown);
  }
  private applyPawnChannelRequest(request: PawnChannelRequest, displayed: PawnMovementState): void {
    if (request.kind === "play") this.playOnChannelZero(displayed, request.clip, "loop", request.pacing);
    else if (request.kind === "play-once") this.startShowing(displayed, request.clip, "once", request.pacing);
    else if (request.kind === "set-rate") this.actor.setPlayRate(request.rate);
  }
  private startShowing(displayed: ShownState, clip: string, mode: "loop" | "once", pacing: ActorClipPacing = sourcePacedClipPlay): void {
    this.previewClip = null; this.completedPreviewClock = null;
    if (!isPawnMovementState(displayed)) this.pawnMovement.locomotion.noteNonLocomotionClipTookChannelZero();
    this.playOnChannelZero(displayed, clip, mode, pacing);
  }
  private playOnChannelZero(displayed: ShownState, clip: string, mode: "loop" | "once", pacing: ActorClipPacing): void {
    this.showing = displayed; this.startChannelZeroClip(clip, mode, pacing);
    this.startCuesOnCurrentClip();
  }
  private startChannelZeroClip(clip: string, mode: "loop" | "once", pacing: ActorClipPacing): void {
    this.channelZeroClipStarts += 1; this.actor.play(clip, mode, true, pacing);
  }
  private startCuesOnCurrentClip(): void { for (const cues of this.cuePlayers) cues.start(this.actor.clock()); }
  get previewing(): string | null { return this.previewClip; }
  get previewClock(): NativeActorClock | null { return this.previewClip !== null ? this.actor.clock() : this.completedPreviewClock; }
  playClipKeepingRequestedState(clip: string, request: ActorClipPlayRequest): void {
    if (this.dead) throw new Error("Revive the character to preview its clips.");
    this.pawnMovement.locomotion.noteNonLocomotionClipTookChannelZero();
    this.startChannelZeroClip(clip, request.loop ? "loop" : "once", request);
    this.previewClip = clip; this.completedPreviewClock = null; this.showing = "clipPreview";
    this.startCuesOnCurrentClip();
  }
  private finishClipPreview(completed: NativeActorClock): void {
    this.show(stateToResumeWithoutReplayingAttack(this.requested));
    this.completedPreviewClock = completed;
  }
  selectActionPreviewWithoutRestartingClip(action: SourceActionPreview | undefined): void {
    if (action !== undefined && (action !== "special-attack" || !this.clips.specialAttack)) {
      throw new Error("Native special attack preview requires an explicit verified source clip.");
    }
    this.actionPreview = action;
  }
  setState(state: AnimationState, retrigger = false): AnimationState {
    if ((this.dead && state !== "idle") || (state === this.requested && !retrigger)) return this.requested;
    this.requested = state;
    if (!this.dead) this.show(state);
    else if (isPawnMovementState(this.showing)) this.keepShowingCurrentSequence("idle");
    return state;
  }
  update(seconds: number): void {
    const previous = this.actor.clock();
    this.actor.update(seconds);
    const advanced = this.actor.clock();
    for (const cues of this.cuePlayers) cues.advance(previous, advanced);
    if (this.pawnMovement.locomotion.takePendingStopMove()) this.endMovingStateAtHandlerStopMove();
    this.tickPawnMovement(seconds);
    if (this.meleeAttack) this.tickMeleeAttackAction(this.meleeAttack);
    const current = this.actor.clock();
    if (current.completed) this.handBackCompletedChannelZeroClip(current);
  }
  private handBackCompletedChannelZeroClip(completed: NativeActorClock): void {
    if (this.showing === "attack" || this.showing === "specialAttack") this.show("idle");
    else if (this.showing === "clipPreview") this.finishClipPreview(completed);
  }
  get playback(): CharacterPlayback {
    const state = this.actor.snapshot();
    return { activeClip: state.clip ?? bindPoseActiveClip, frame: state.timeSeconds * 60, looping: state.mode === "loop", playing: state.playing };
  }
  dispose(): void { for (const cues of this.cuePlayers) cues.dispose(); this.actor.pause(); }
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
      () => { if (actor && !disposed) tagMeshes(actor); });
    const dispose = () => {
      if (disposed) return;
      disposed = true; lifetime.abort();
      if (!readySettled) { readySettled = true; rejectReady(new DOMException("Native character loading was cancelled.", "AbortError")); }
      unregisterPreview?.(); unregisterPreview = undefined;
      animation.dispose(); unpublishedDriverOwningCleanup?.dispose();
      bodyPartItems.dispose();
      for (const anchor of anchors) anchor.handle.dispose();
      actor?.dispose(); placement?.dispose(); root.dispose();
      actor = undefined; driver = undefined; unpublishedDriverOwningCleanup = undefined; initialized = false;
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
      const localPlayer = initial.kind === "local-player";
      const meleeAttack = localPlayer ? profile.localPlayerMeleeAttack : undefined;
      const pawnMovement = localPlayer ? localPlayerPawnMovement(profile, () => current)
        : spawnedPawns?.locomotionOfPawn(initial.id, animationFamiliesOfProfile(profile, asset), profile.animationRates);
      if (!pawnMovement) throw new Error(`${initial.displayName}: no pawn locomotion owner drives its native model.`);
      const profilePlayedClips = [...(meleeAttack || pawnMovement.firstAttack || !profile.clips.attack ? [] : [profile.clips.attack]),
        ...(profile.clips.specialAttack ? [profile.clips.specialAttack] : [])];
      for (const name of profilePlayedClips) if (!loaded.clips.some(clip => clip.name === name)) throw new Error(`Native profile clip ${name} is missing.`);
      const cuePlayers = [actionCuePreview?.bindActor(initial.id, asset), footstepPreview?.bindActor(initial.id, asset)]
        .filter((player): player is NativeActionCuePlayer => player !== undefined);
      const listing = listActorClips(loaded.clips, parseActorClipEvents(asset.manifest.animationEvents));
      const candidateDriver = new NativeActorDriver(loaded, profile.clips, listing, { ...pawnMovement, yawRadians: () => root.rotation.y },
        cuePlayers, meleeAttack);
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
      if (clipPreview) {
        const previewDriver = candidateDriver;
        unregisterPreview = clipPreview.register(initial.id, {
          play: (clip, request) => {
            if (disposed || driver !== previewDriver) throw new Error("The native model was replaced.");
            previewDriver.playClipKeepingRequestedState(clip, request);
          },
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
        updateBodyPartItems();
      }, dispose };
  };
}
