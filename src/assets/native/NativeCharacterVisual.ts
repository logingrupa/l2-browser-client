import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { WorldEntity, AnimationState, LocomotionMode, SourceActionPreview } from "../../world/worldTypes";
import { CharacterAnimator, type CharacterAnimationDriver, type CharacterPlayback } from "../../animation/CharacterAnimator";
import type { CharacterBounds, CharacterVisual, CharacterVisualFactory } from "../CharacterVisual";
import type { AssetPackage } from "../package/readAssetPackage";
import { NativeActor, type NativeActorClock, type NativeBoneAnchor } from "./NativeActor";
import type { NativeActionCuePlayer, NativeActionCuePreview } from "../../audio/nativeActionCuePreview";
import type { NativeClipPreviewHub } from "./nativeClipPreview";
import { parseActorClipEvents } from "./actorClipEvents";
import { keepSequenceAfterClip, listActorClips, sourcePacedClipPlay, type ActorClipFollower, type ActorClipPacing,
  type ActorClipPlayRequest } from "../../animation/actorClipPlayback";
import type { MeleeAttackAnimation } from "../../animation/meleeAttackAnimation";
import type { PawnLocomotionAnimation } from "../../animation/pawnLocomotionAnimation";
import type { EquippedItemCharacter, PawnWeaponAttachInputs } from "./nativeEquippedItemPresentation";
import { NativeEquippedBodyPartItems } from "./nativeEquippedBodyPartItems";
import type { BoneAnchorProfile } from "./nativeCharacterBoneAnchor";
import type { WeaponAttachIdMode } from "./nativeWeaponAttachSlot";
import type { NativeEquippedItemSource } from "./nativeEquippedItemSource";
import type { ActorMaterialPrograms } from "./actorMaterialPrograms";
import { convertedActorForwardAxis } from "./convertedActorForwardAxis";

export type NativeCharacterAssetLoader = (signal: AbortSignal) => Promise<AssetPackage>;

const [convertedActorForwardX, , convertedActorForwardZ] = convertedActorForwardAxis;
const yawAligningConvertedActorForwardWithAdapterHeadingZero = -Math.atan2(convertedActorForwardX, convertedActorForwardZ);

export interface NativeCharacterProfile {
  readonly asset: AssetPackage | NativeCharacterAssetLoader;
  readonly clips: Readonly<Record<AnimationState | "death", string> & { walk?: string; specialAttack?: string }>;
  readonly upperItems?: ReadonlyMap<number, AssetPackage>;
  readonly actorScale?: Vector3;
  readonly boneAnchors?: readonly { id: string; sourceObject: string; boneName: string }[];
  readonly boneAnchorProfile?: BoneAnchorProfile;
  readonly localPlayerMeleeAttack?: LocalPlayerMeleeAttack;
  readonly localPlayerLocomotion?: LocalPlayerLocomotionAnimation;
  readonly weaponAttach?: PawnWeaponAttachInputs;
}

const weaponAttachIdModeOfEntityKind: Readonly<Partial<Record<WorldEntity["kind"], WeaponAttachIdMode>>> = {
  "local-player": "object-id", "remote-player": "direct-class-id",
};

type LocalPlayerMeleeAttack = Pick<MeleeAttackAnimation, "runOnAttack" | "tickNativeActionProcess">;

type LocalPlayerLocomotionAnimation = Pick<PawnLocomotionAnimation, "tickStationary" | "tickMoving" | "tickKeepingActionClip"
  | "noteNonLocomotionClipTookChannelZero">;

interface LocalPawnMovementAnimation {
  readonly animation: LocalPlayerLocomotionAnimation;
  readonly yawRadians: () => number;
}

type ShownState = AnimationState | "walk" | "death" | "specialAttack";
type ChannelZeroShowing = ShownState | "attackWithoutClip" | "clipPreview" | "heldSequence";
type PawnMovementState = "idle" | "run" | "walk";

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

class NativeActorDriver implements CharacterAnimationDriver {
  private requested: AnimationState = "idle";
  private locomotion: LocomotionMode = "run";
  private actionPreview: SourceActionPreview | undefined;
  private dead = false;
  private showing: ChannelZeroShowing = "idle";
  private previewClip: string | null = null;
  private previewFollower: ActorClipFollower = null;
  private completedPreviewClock: NativeActorClock | null = null;
  private channelZeroClipStarts = 0;
  private channelZeroClipStartsAtAttackEvent = 0;
  constructor(private readonly actor: NativeActor, private readonly clips: NativeCharacterProfile["clips"],
    private readonly cuePlayers: readonly NativeActionCuePlayer[] = [], private readonly meleeAttack?: LocalPlayerMeleeAttack,
    private readonly pawnMovement?: LocalPawnMovementAnimation) { this.show("idle"); }
  private readonly isLoadedClip = (clip: string): boolean => this.actor.clips.some(loaded => loaded.name === clip);
  private profileClipOf(displayed: ShownState): string {
    const clip = this.clips[displayed];
    if (!clip) throw new Error(displayed === "walk" ? "Native walking requires an explicit verified source clip." :
      "Native special attack preview requires an explicit verified source clip.");
    return clip;
  }
  private show(state: AnimationState | "death") {
    const displayed = state === "run" && this.locomotion === "walk" ? "walk" :
      state === "attack" && this.actionPreview === "special-attack" ? "specialAttack" : state;
    if (displayed === "attack" && this.meleeAttack) { this.showSelectedMeleeAttack(this.meleeAttack); return; }
    if (this.pawnMovement && isPawnMovementState(displayed)) { this.showPawnMovement(displayed); return; }
    this.startShowing(displayed, this.profileClipOf(displayed), state === "attack" || state === "death" ? "once" : "loop");
  }
  private showSelectedMeleeAttack(meleeAttack: LocalPlayerMeleeAttack): void {
    const { clipToPlay } = meleeAttack.runOnAttack(this.isLoadedClip);
    if (clipToPlay !== null) this.startShowing("attack", clipToPlay, "once");
    else this.keepShowingCurrentSequence("attackWithoutClip");
    this.channelZeroClipStartsAtAttackEvent = this.channelZeroClipStarts;
  }
  private tickMeleeAttackAction(meleeAttack: LocalPlayerMeleeAttack): void {
    const { action, clipToPlay } = meleeAttack.tickNativeActionProcess({ clip: this.actor.clock().clip, isLoadedClip: this.isLoadedClip,
      replacedSinceAttackEvent: this.channelZeroClipStarts !== this.channelZeroClipStartsAtAttackEvent });
    if (clipToPlay !== null) this.startShowing("attack", clipToPlay, "once");
    else if (this.showing === "attackWithoutClip" && action.process === "none") this.show("idle");
  }
  private showPawnMovement(displayed: PawnMovementState): void {
    if (this.actor.clock().clip === null) this.startShowing(displayed, this.profileClipOf(displayed), "loop");
    else this.keepShowingCurrentSequence(displayed);
  }
  private keepShowingCurrentSequence(displayed: PawnMovementState | "attackWithoutClip"): void {
    this.previewClip = null; this.previewFollower = null; this.completedPreviewClock = null;
    this.showing = displayed;
  }
  private tickPawnMovement(pawnMovement: LocalPawnMovementAnimation, deltaSeconds: number): void {
    if (this.dead) return;
    const shown = this.showing, yawRadians = pawnMovement.yawRadians();
    if (!isPawnMovementState(shown)) {
      pawnMovement.animation.tickKeepingActionClip({ deltaSeconds, yawRadians, moving: this.requested === "run" });
      return;
    }
    const tick = { deltaSeconds, yawRadians, channel: { clip: this.actor.clock().clip, rate: this.actor.playRate, isLoadedClip: this.isLoadedClip } };
    const moving: PawnMovementState = this.locomotion === "walk" ? "walk" : "run";
    const request = shown === "idle" ? pawnMovement.animation.tickStationary(tick) : pawnMovement.animation.tickMoving({ ...tick, gait: this.locomotion });
    if (request.kind === "play") this.playOnChannelZero(shown === "idle" ? "idle" : moving, request.clip, "loop", request.pacing);
    else if (request.kind === "set-rate") this.actor.setPlayRate(request.rate);
  }
  private startShowing(displayed: ShownState, clip: string, mode: "loop" | "once", pacing: ActorClipPacing = sourcePacedClipPlay): void {
    this.previewClip = null; this.previewFollower = null; this.completedPreviewClock = null;
    if (!isPawnMovementState(displayed)) this.pawnMovement?.animation.noteNonLocomotionClipTookChannelZero();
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
    this.pawnMovement?.animation.noteNonLocomotionClipTookChannelZero();
    this.startChannelZeroClip(clip, request.loop ? "loop" : "once", request);
    this.previewClip = clip; this.previewFollower = request.followedBy; this.completedPreviewClock = null; this.showing = "clipPreview";
    this.startCuesOnCurrentClip();
  }
  private finishClipPreview(completed: NativeActorClock): void {
    const follower = this.previewFollower, resumed = stateToResumeWithoutReplayingAttack(this.requested);
    if (follower === null || resumed !== "idle" || this.pawnMovement) this.show(resumed);
    else {
      this.previewClip = null; this.previewFollower = null;
      if (follower === keepSequenceAfterClip) this.showing = "heldSequence";
      else this.playOnChannelZero("idle", follower.clip, "loop", follower);
    }
    this.completedPreviewClock = completed;
  }
  selectActionPreviewWithoutRestartingClip(action: SourceActionPreview | undefined): void {
    if (action !== undefined && (action !== "special-attack" || !this.clips.specialAttack)) {
      throw new Error("Native special attack preview requires an explicit verified source clip.");
    }
    this.actionPreview = action;
  }
  setLocomotion(mode: LocomotionMode): void {
    if (mode === this.locomotion) return;
    if (mode === "walk" && !this.clips.walk) throw new Error("Native walking requires an explicit verified source clip.");
    this.locomotion = mode;
    if (!this.dead && this.requested === "run") this.show("run");
  }
  setState(state: AnimationState, retrigger = false): void {
    if (state === this.requested && !retrigger) return;
    this.requested = state; if (!this.dead) this.show(state);
  }
  setDead(dead: boolean): void {
    if (this.dead === dead) return;
    this.dead = dead;
    if (!dead) this.requested = stateToResumeWithoutReplayingAttack(this.requested);
    this.show(dead ? "death" : this.requested);
  }
  update(seconds: number): void {
    const previous = this.actor.clock();
    this.actor.update(seconds);
    const advanced = this.actor.clock();
    for (const cues of this.cuePlayers) cues.advance(previous, advanced);
    if (this.pawnMovement) this.tickPawnMovement(this.pawnMovement, seconds);
    if (this.meleeAttack) this.tickMeleeAttackAction(this.meleeAttack);
    const current = this.actor.clock();
    if ((this.showing === "attack" || this.showing === "specialAttack") && current.completed) this.show("idle");
    else if (this.showing === "clipPreview" && current.completed) this.finishClipPreview(current);
  }
  get playback(): CharacterPlayback {
    const state = this.actor.snapshot();
    return { activeClip: state.clip ?? "", frame: state.timeSeconds * 60, looping: state.mode === "loop", playing: state.playing };
  }
  dispose(): void { for (const cues of this.cuePlayers) cues.dispose(); this.actor.pause(); }
}

export function nativeCharacterFactory(profiles: ReadonlyMap<string, NativeCharacterProfile>, equippedItemSource: NativeEquippedItemSource,
  materialPrograms: ActorMaterialPrograms, actionCuePreview?: NativeActionCuePreview, footstepPreview?: Pick<NativeActionCuePreview, "bindActor">,
  clipPreview?: Pick<NativeClipPreviewHub, "register">): CharacterVisualFactory {
  return (scene: Scene, initial: WorldEntity, status?: (message: string) => void): CharacterVisual => {
    let unregisterPreview: (() => void) | undefined;
    const root = new TransformNode(`entity:${initial.id}`, scene);
    root.setEnabled(false);
    const meshlessDriverWhileAssemblyLoads: CharacterAnimationDriver = { setState() {}, update() {}, dispose() {} };
    const animation = new CharacterAnimator(meshlessDriverWhileAssemblyLoads);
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
    let upper: number | undefined, committedUpper: number | undefined, replacedObject: string | undefined, equipmentRequest = 0;
    let rejectedEquipment: { readonly upper: number | undefined } | undefined;
    let equipmentTask = Promise.resolve();
    let bounds: CharacterBounds = { minimum: new Vector3(-.2, 0, -.2), maximum: new Vector3(.2, .45, .2),
      labelHeight: .6, selectionRadius: .25 };
    const profile = profiles.get(initial.appearanceId ?? "");
    const bodyPartItems = new NativeEquippedBodyPartItems(equippedItemSource, lifetime.signal, message => status?.(message));
    const weaponAttachIdMode = weaponAttachIdModeOfEntityKind[initial.kind];
    const weaponAttach = profile?.weaponAttach && weaponAttachIdMode ? { ...profile.weaponAttach, idMode: weaponAttachIdMode } : undefined;
    const equippedItemCharacter = (asset: AssetPackage): EquippedItemCharacter => ({ asset,
      ...(profile?.boneAnchorProfile ? { boneAnchorProfile: profile.boneAnchorProfile } : {}), ...(weaponAttach ? { weaponAttach } : {}) });
    const updateBodyPartItems = () => {
      if (actor && characterAsset && initialized && !disposed) bodyPartItems.update(actor, current.equipment, equippedItemCharacter(characterAsset));
    };
    const tagMeshes = (owner: NativeActor) => {
      for (const mesh of owner.ownedMeshes()) { mesh.isPickable = mesh.getTotalVertices() > 0; mesh.metadata = { ...mesh.metadata, clientEntityId: initial.id }; }
    };
    const updateEquipment = (): Promise<void> => {
      const item = current.equipment?.upper;
      if (rejectedEquipment && rejectedEquipment.upper !== item) rejectedEquipment = undefined;
      if (!actor || !profile || upper === item || rejectedEquipment) return equipmentTask;
      const owner = actor;
      const replacement = item === undefined ? undefined : profile.upperItems?.get(item);
      const sourceObject = replacement?.manifest.source.object ?? replacedObject;
      upper = item;
      const request = ++equipmentRequest;
      equipmentTask = Promise.resolve().then(async () => {
        lifetime.signal.throwIfAborted();
        if (request !== equipmentRequest) return;
        if (item !== undefined && !replacement) throw new Error(`Native item ${item} has no verified upper-body binding.`);
        if (sourceObject) {
          replacedObject = sourceObject;
          await owner.replacePart(sourceObject, replacement ?? null);
        }
        if (!disposed && request === equipmentRequest) { committedUpper = item; tagMeshes(owner); }
      }).catch((error: unknown) => {
        if (!disposed && request === equipmentRequest) {
          upper = committedUpper;
          if (initialized && !(error instanceof DOMException && error.name === "AbortError")) {
            rejectedEquipment = { upper: item };
            status?.(`${error instanceof Error ? error.message : "Equipment could not be loaded."} Previous appearance retained.`);
          }
        }
        throw error;
      });
      void equipmentTask.catch(() => undefined);
      return equipmentTask;
    };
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
    const settleLatestEquipmentRequest = async (): Promise<void> => {
      for (;;) {
        const task = updateEquipment();
        try { await task; } catch (error) { if (task === equipmentTask) throw error; }
        lifetime.signal.throwIfAborted();
        if (task === equipmentTask && upper === current.equipment?.upper) return;
      }
    };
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
      for (const name of Object.values(profile.clips)) if (!loaded.clips.some(clip => clip.name === name)) throw new Error(`Native profile clip ${name} is missing.`);
      const cuePlayers = [actionCuePreview?.bindActor(initial.id, asset), footstepPreview?.bindActor(initial.id, asset)]
        .filter((player): player is NativeActionCuePlayer => player !== undefined);
      const localPlayer = initial.kind === "local-player";
      const candidateDriver = new NativeActorDriver(loaded, profile.clips, cuePlayers,
        localPlayer ? profile.localPlayerMeleeAttack : undefined,
        localPlayer && profile.localPlayerLocomotion ? { animation: profile.localPlayerLocomotion, yawRadians: () => root.rotation.y } : undefined);
      unpublishedDriverOwningCleanup = candidateDriver;
      await settleLatestEquipmentRequest();
      const idleReferenceBounds = loaded.measureBounds(), idleReferenceSize = idleReferenceBounds.max.subtract(idleReferenceBounds.min);
      if (![...idleReferenceBounds.min.asArray(), ...idleReferenceBounds.max.asArray()].every(Number.isFinite) || idleReferenceSize.y <= 0) {
        throw new Error("Native model has no finite visible bounds.");
      }
      bounds = { minimum: idleReferenceBounds.min, maximum: idleReferenceBounds.max,
        labelHeight: idleReferenceBounds.max.y + Math.max(.06, idleReferenceSize.y * .12),
        selectionRadius: Math.max(idleReferenceSize.x, idleReferenceSize.z) / 2 + .04 };
      candidateDriver.setLocomotion(current.locomotion ?? "run");
      candidateDriver.selectActionPreviewWithoutRestartingClip(current.actionPreview);
      candidateDriver.setState(current.animation); candidateDriver.setDead(current.health <= 0);
      driver = candidateDriver; animation.replaceDriver(driver); unpublishedDriverOwningCleanup = undefined;
      if (clipPreview) {
        const previewDriver = candidateDriver;
        const listing = listActorClips(loaded.clips, parseActorClipEvents(asset.manifest.animationEvents));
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
        driver?.setDead(entity.health <= 0);
        driver?.setLocomotion(entity.locomotion ?? "run");
        updateEquipment();
        updateBodyPartItems();
      }, dispose };
  };
}
