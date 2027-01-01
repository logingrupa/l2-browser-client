import type { AnimationState, SourceActionPreview } from "../../world/worldTypes";
import type { CharacterAnimationDriver, CharacterPlayback } from "../../animation/CharacterAnimator";
import { bindPoseActiveClip } from "../../animation/bindPoseActiveClip";
import type { NativeActor } from "./NativeActor";
import type { NativeActorClock } from "./nativeActorChannelZero";
import type { NativeActionCuePlayer } from "../../audio/nativeActionCuePreview";
import { sourcePacedClipPlay, type ActorClipListing, type ActorClipPacing, type ActorClipPlayRequest } from "../../animation/actorClipPlayback";
import { attackShotCountOfClip } from "./nativeClipNotifies";
import { clipPacingOfAttackPlayAnim } from "../../animation/meleeAttackPlayRate";
import type { PawnChannelRequest, PawnChannelZero } from "../../animation/pawnLocomotionAnimation";
import type { PawnPlayOnceRequest } from "../../animation/pawnWaitTypeAnimation";
import type { PawnMovementAnimationBranch } from "../../scene/world/movement/core/pawnMovementAnimationBranch";
import type { PawnMovementInputs } from "./NativeCharacterVisual";

interface PawnMovementAnimation extends PawnMovementInputs {
  readonly yawRadians: () => number;
}

type PawnMovementState = "idle" | "run" | "walk";
type ShownState = PawnMovementState | "attack" | "specialAttack";
type ChannelZeroShowing = ShownState | "attackWithoutClip" | "clipPreview";

const isPawnMovementState = (state: string): state is PawnMovementState => state === "idle" || state === "run" || state === "walk";

function stateToResumeWithoutReplayingAttack(state: AnimationState): AnimationState {
  return state === "attack" ? "idle" : state;
}

export class NativeActorDriver implements CharacterAnimationDriver {
  private requested: AnimationState = "idle";
  private actionPreview: SourceActionPreview | undefined;
  private showing: ChannelZeroShowing = "idle";
  private movementAnimationBranch: PawnMovementAnimationBranch = "standing";
  private previewClip: string | null = null;
  private completedPreviewClock: NativeActorClock | null = null;
  private channelZeroClipStarts = 0;
  private channelZeroClipStartsAtAttackEvent = 0;
  constructor(private readonly actor: NativeActor, private readonly specialAttackClipOfProfile: string | undefined, private readonly clipListing: ActorClipListing,
    private readonly pawnMovement: PawnMovementAnimation, private readonly cuePlayers: readonly NativeActionCuePlayer[]) {}
  private readonly isLoadedClip = (clip: string): boolean => this.actor.clips.some(loaded => loaded.name === clip);
  private get dead(): boolean { return this.pawnMovement.locomotion.isDead(); }
  private get specialAttackClip(): string {
    if (!this.specialAttackClipOfProfile) throw new Error("Native special attack preview requires an explicit verified source clip.");
    return this.specialAttackClipOfProfile;
  }
  private show(state: AnimationState) {
    if (state !== "attack") { this.keepShowingCurrentSequence(this.movementStateOf(state)); return; }
    if (this.actionPreview === "special-attack") this.startShowing("specialAttack", this.specialAttackClip, "once");
    else this.runOnAttack();
  }
  private runOnAttack(): void {
    this.pawnMovement.equipmentApply.primeActionEnd();
    this.pawnMovement.meleeAttack.runOnAttack();
    this.keepShowingCurrentSequence("attackWithoutClip");
    this.channelZeroClipStartsAtAttackEvent = this.channelZeroClipStarts;
  }
  private tickMeleeAttackAction(): void {
    const { action, clipToPlay } = this.pawnMovement.meleeAttack.tickNativeActionProcess({ clip: this.actor.clock().clip, isLoadedClip: this.isLoadedClip,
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
  private channelZero(): PawnChannelZero {
    const clock = this.actor.clock();
    return { clip: clock.clip, rate: this.actor.playRate, completed: clock.completed, isLoadedClip: this.isLoadedClip };
  }
  private checkSameAnimBeforeAnimationUpdate(): void {
    const outcome = this.pawnMovement.locomotion.checkSameAnim(this.actor.channelZeroState(), this.pawnMovement.meleeAttack.action());
    if (outcome.kind === "freeze") this.actor.freezeChannelZeroAt(outcome.position);
  }
  private playPendingPlayAnimations(): void {
    const requests = this.pawnMovement.locomotion.takePendingPlayAnimations(this.channelZero());
    if (requests.length === 0) return;
    const displayed = isPawnMovementState(this.showing) ? this.showing : this.movementStateOfRequestedState();
    for (const request of requests) this.playAnimationKeepingNativeAction(displayed, request);
  }
  private playAnimationKeepingNativeAction(displayed: PawnMovementState, request: PawnPlayOnceRequest): void {
    this.keepShowingCurrentSequence(displayed);
    if (this.playClipKeepingNativeAction(request.clip, "once", request.pacing)) this.startCuesOnCurrentClip();
  }
  private tickFallingPawn(deltaSeconds: number): void {
    const request = this.pawnMovement.locomotion.tickFalling({ deltaSeconds, yawRadians: this.pawnMovement.yawRadians(), channel: this.channelZero() });
    const displayed = isPawnMovementState(this.showing) ? this.showing : this.movementStateOfRequestedState();
    if (request.kind !== "keep" && request.kind !== "set-rate") this.keepShowingCurrentSequence(displayed);
    this.applyPawnChannelRequest(request, displayed);
  }
  private tickPawnMovement(deltaSeconds: number): void {
    if (this.movementAnimationBranch === "falling") { this.tickFallingPawn(deltaSeconds); return; }
    const { locomotion: animation, yawRadians, gait } = this.pawnMovement, shown = this.showing, channel = this.channelZero();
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
    else if (request.kind === "play-waiting") this.playWaitingOnAnimEndLeftover(displayed, request.clip, request.pacing, request.rateOfMovementUpdate);
    else if (request.kind === "play-once") this.startShowing(displayed, request.clip, "once", request.pacing);
    else if (request.kind === "set-rate") this.actor.setPlayRate(request.rate);
  }
  private playWaitingOnAnimEndLeftover(displayed: PawnMovementState, clip: string, pacing: ActorClipPacing, rateOfMovementUpdate: number | null): void {
    this.playOnChannelZero(displayed, clip, "loop", pacing);
    const started = this.actor.clock();
    this.actor.runClipStartedAtAnimEndOnLeftover();
    for (const cues of this.cuePlayers) cues.advance(started, this.actor.clock());
    if (rateOfMovementUpdate !== null) this.actor.setPlayRate(rateOfMovementUpdate);
  }
  private startShowing(displayed: ShownState, clip: string, mode: "loop" | "once", pacing: ActorClipPacing = sourcePacedClipPlay): void {
    this.previewClip = null; this.completedPreviewClock = null;
    if (!isPawnMovementState(displayed)) this.pawnMovement.locomotion.noteNonLocomotionClipTookChannelZero();
    this.playOnChannelZero(displayed, clip, mode, pacing);
  }
  private playOnChannelZero(displayed: ShownState, clip: string, mode: "loop" | "once", pacing: ActorClipPacing): void {
    this.showing = displayed;
    if (this.startChannelZeroClip(clip, mode, pacing)) this.startCuesOnCurrentClip();
  }
  private startChannelZeroClip(clip: string, mode: "loop" | "once", pacing: ActorClipPacing): boolean {
    const started = this.playClipKeepingNativeAction(clip, mode, pacing);
    if (started) this.channelZeroClipStarts += 1;
    return started;
  }
  private playClipKeepingNativeAction(clip: string, mode: "loop" | "once", pacing: ActorClipPacing): boolean {
    const started = this.actor.play(clip, mode, pacing);
    if (started) this.pawnMovement.meleeAttack.noteChannelZeroClipStarted(clip);
    return started;
  }
  private startCuesOnCurrentClip(): void { for (const cues of this.cuePlayers) cues.start(this.actor.clock()); }
  get previewing(): string | null { return this.previewClip; }
  get previewClock(): NativeActorClock | null { return this.previewClip !== null ? this.actor.clock() : this.completedPreviewClock; }
  playClipKeepingRequestedState(clip: string, request: ActorClipPlayRequest): void {
    if (this.dead) throw new Error("Revive the character to preview its clips.");
    this.pawnMovement.locomotion.noteNonLocomotionClipTookChannelZero();
    const started = this.startChannelZeroClip(clip, request.loop ? "loop" : "once", request);
    this.previewClip = clip; this.completedPreviewClock = null; this.showing = "clipPreview";
    if (started) this.startCuesOnCurrentClip();
  }
  magicCancel(): void {
    const displayed = this.movementStateOfRequestedState();
    const request = this.pawnMovement.locomotion.playMagicCancelWait(this.channelZero());
    if (!isPawnMovementState(this.showing)) this.keepShowingCurrentSequence(displayed);
    this.pawnMovement.meleeAttack.runMagicCancel();
    this.pawnMovement.equipmentApply.primeActionEnd();
    this.applyPawnChannelRequest(request, displayed);
  }
  releaseChannelZeroToMovementUpdate(): void {
    if (this.showing === "clipPreview" || this.showing === "attack") this.keepShowingCurrentSequence(this.movementStateOfRequestedState());
  }
  private finishClipPreview(completed: NativeActorClock): void {
    this.show(stateToResumeWithoutReplayingAttack(this.requested));
    this.completedPreviewClock = completed;
  }
  selectActionPreviewWithoutRestartingClip(action: SourceActionPreview | undefined): void {
    if (action !== undefined && (action !== "special-attack" || !this.specialAttackClipOfProfile)) {
      throw new Error("Native special attack preview requires an explicit verified source clip.");
    }
    this.actionPreview = action;
  }
  setMovementAnimationBranch(branch: PawnMovementAnimationBranch): void { this.movementAnimationBranch = branch; }
  setState(state: AnimationState, retrigger = false): AnimationState {
    if ((this.dead && state !== "idle") || (state === this.requested && !retrigger)) return this.requested;
    this.requested = state;
    if (!this.dead) this.show(state);
    else if (isPawnMovementState(this.showing)) this.keepShowingCurrentSequence("idle");
    return state;
  }
  update(seconds: number): void {
    this.playPendingPlayAnimations();
    this.checkSameAnimBeforeAnimationUpdate();
    const previous = this.actor.clock();
    this.actor.update(seconds);
    const advanced = this.actor.clock();
    for (const cues of this.cuePlayers) cues.advance(previous, advanced);
    if (advanced.completed) this.handBackCompletedChannelZeroClip(advanced);
    if (this.pawnMovement.locomotion.takePendingStopMove()) this.endMovingStateAtHandlerStopMove();
    this.tickPawnMovement(seconds);
    this.tickMeleeAttackAction();
    this.pawnMovement.equipmentApply.updateWaitingChange();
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
