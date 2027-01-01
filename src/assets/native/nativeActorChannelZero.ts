import { createNativeClipPlayback, type NativeClipChannelState, type NativeClipPlayback } from "../package/nativeClipPlayback";
import type { UpdateAnimationLeftover } from "../package/nativeUpdateAnimationRounds";
import { sourcePacedClipPlay, type ActorClipPacing } from "../../animation/actorClipPlayback";
import { nativeClipNotifiesOfClip, type ActorClipEvent } from "./actorClipEvents";
import type { NativeModel } from "./nativeActorModel";

export interface NativeActorFiredNotify {
  readonly clip: string;
  readonly eventOrdinal: number;
  readonly elapsedSeconds: number;
}

export interface NativeActorClock {
  readonly clip: string | null;
  readonly mode: "loop" | "once";
  readonly elapsedSeconds: number;
  readonly updateSerial: number;
  readonly firedNotifies: readonly NativeActorFiredNotify[];
  readonly durationSeconds: number;
  readonly playing: boolean;
  readonly completed: boolean;
}

export interface NativeActorChannelState extends NativeClipChannelState {
  readonly clip: string;
}

interface NativeActorChannelZeroSnapshot {
  readonly clip: string | null;
  readonly mode: "loop" | "once";
  readonly timeSeconds: number;
  readonly durationSeconds: number;
  readonly playing: boolean;
  readonly completed: boolean;
}

interface AnimEndOfLastUpdate {
  readonly endedPlayback: NativeClipPlayback;
  readonly leftover: UpdateAnimationLeftover;
}

export class NativeActorChannelZero {
  private currentClip: string | undefined;
  private currentMode: "loop" | "once" = "loop";
  private currentPacing: ActorClipPacing = sourcePacedClipPlay;
  private updateSerial = 0;
  private firedNotifiesOfLastUpdate: readonly NativeActorFiredNotify[] = [];
  private animEndOfLastUpdate: AnimEndOfLastUpdate | null = null;
  private released = false;

  constructor(private readonly base: NativeModel, private readonly clipEvents: readonly ActorClipEvent[]) {}

  private start(name: string, mode: "loop" | "once", tweenSeconds: number): void {
    const base = this.base, clip = base.clips.get(name);
    if (!clip) throw new Error(`Native part has no exact clip ${name}.`);
    base.playback?.pause();
    base.playback = createNativeClipPlayback(base.nodes.animationGroups[clip.index]!, clip.timing, mode, tweenSeconds, nativeClipNotifiesOfClip(this.clipEvents, name));
    base.playback.play();
  }

  play(name: string, mode: "loop" | "once", pacing: ActorClipPacing): boolean {
    if (this.released) return false;
    if (!(Number.isFinite(pacing.rate) && pacing.rate > 0 && Number.isFinite(pacing.tweenSeconds) && pacing.tweenSeconds >= 0)) {
      throw new Error("Native clip rate must be finite and positive and its tween finite and non-negative.");
    }
    if (!this.base.clips.has(name)) throw new Error(`Native part has no exact clip ${name}.`);
    if (mode === "loop" && this.currentClip === name && this.currentMode === "loop" && this.channelState()?.animating === true) {
      this.currentPacing = pacing;
      return false;
    }
    this.currentClip = name; this.currentMode = mode; this.currentPacing = pacing;
    this.start(name, mode, pacing.tweenSeconds);
    return true;
  }

  get playRate(): number { return this.base.playback?.frozen === true ? 0 : this.currentPacing.rate; }

  setPlayRate(rate: number): void {
    if (!(Number.isFinite(rate) && rate > 0)) throw new Error("Native clip rate must be finite and positive.");
    this.currentPacing = { ...this.currentPacing, rate };
    this.base.playback?.unfreeze();
  }

  freezeAt(position: number): void {
    if (!this.released) this.base.playback?.freezeAt(position);
  }

  channelState(): NativeActorChannelState | null {
    const playback = this.base.playback;
    if (this.released || playback === undefined || this.currentClip === undefined) return null;
    return { clip: this.currentClip, ...playback.channelStateAt(this.currentPacing.rate) };
  }

  pause(): void { this.base.playback?.pause(); }
  seek(timeSeconds: number): void { this.base.playback?.seek(timeSeconds); }

  update(deltaSeconds: number): void {
    this.animEndOfLastUpdate = null;
    const playback = this.base.playback;
    if (this.released || playback === undefined) return;
    this.advancePlayback(playback, deltaSeconds);
  }

  runClipStartedAtAnimEndOnLeftover(): void {
    const animEnd = this.animEndOfLastUpdate, playback = this.base.playback;
    this.animEndOfLastUpdate = null;
    if (this.released || animEnd === null || playback === undefined || playback === animEnd.endedPlayback) return;
    this.advancePlayback(playback, animEnd.leftover.leftSeconds, animEnd.leftover.roundBudget);
  }

  private advancePlayback(playback: NativeClipPlayback, deltaSeconds: number, roundBudget?: number): void {
    playback.advance(deltaSeconds, this.currentPacing.rate, roundBudget);
    const clip = this.currentClip!, durationSeconds = playback.durationSeconds, looping = playback.looping;
    this.updateSerial += 1;
    this.firedNotifiesOfLastUpdate = playback.firedNotifiesOfLastAdvance.map(fired => ({ clip, eventOrdinal: fired.eventOrdinal,
      elapsedSeconds: looping ? fired.completedLoops * durationSeconds + fired.normalizedTime * durationSeconds : fired.normalizedTime * durationSeconds }));
    const leftover = playback.animEndLeftoverOfLastAdvance;
    this.animEndOfLastUpdate = leftover === null ? null : { endedPlayback: playback, leftover };
  }

  clock(): NativeActorClock {
    const playback = this.base.playback;
    return { clip: this.currentClip ?? null, mode: this.currentMode, elapsedSeconds: playback?.elapsedSeconds ?? 0, updateSerial: this.updateSerial,
      firedNotifies: this.firedNotifiesOfLastUpdate, durationSeconds: playback?.durationSeconds ?? 0, playing: playback?.playing ?? false,
      completed: playback?.completed ?? false };
  }

  snapshot(): NativeActorChannelZeroSnapshot {
    const playback = this.base.playback;
    return { clip: this.currentClip ?? null, mode: this.currentMode, timeSeconds: playback?.timeSeconds ?? 0, durationSeconds: playback?.durationSeconds ?? 0,
      playing: playback?.playing ?? false, completed: playback?.completed ?? false };
  }

  release(): void {
    this.released = true;
    this.pause();
  }
}
