import type { WorldAudioInspection } from "./WorldAudioMixer";
import type { WorldAudioStatus } from "./worldAudioStatus";

export type GestureUnlockTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">;

const gestureEvents = ["pointerdown", "touchend", "click", "keydown"] as const;

export class WorldAudioLockState {
  private readonly unlockHooks = new Set<(context: AudioContext) => void>();
  private readonly lockListeners = new Set<(locked: boolean) => void>();
  private unlocking = 0;
  private lastLocked = true;
  private detachGesture: (() => void) | undefined;
  private gestureAttempts = 0;
  private lastGestureEvent: string | null = null;

  constructor(
    private readonly isLocked: () => boolean,
    private readonly isMixerDisposed: () => boolean,
    private readonly isContextRunning: () => boolean,
    private readonly unlock: () => Promise<void>,
  ) {}

  get isUnlocking(): boolean { return this.unlocking > 0; }

  onLockChange(listener: (locked: boolean) => void): () => void {
    this.lockListeners.add(listener);
    return () => { this.lockListeners.delete(listener); };
  }

  emitLockChange(): void {
    const locked = this.isLocked();
    if (locked === this.lastLocked) return;
    this.lastLocked = locked;
    for (const listener of [...this.lockListeners]) { try { listener(locked); } catch {} }
  }

  clearLockListeners(): void { this.lockListeners.clear(); }

  addUnlockHook(hook: (context: AudioContext) => void): () => void {
    this.unlockHooks.add(hook);
    return () => { this.unlockHooks.delete(hook); };
  }

  runUnlockHooks(context: AudioContext, status: WorldAudioStatus): void {
    for (const hook of [...this.unlockHooks]) {
      try { hook(context); } catch (reason) { status.recordFirstError(reason); }
    }
  }

  clearUnlockHooks(): void { this.unlockHooks.clear(); }

  beginUnlock(): void { this.unlocking++; }

  endUnlock(): void { this.unlocking--; }

  attachGestureUnlock(target: GestureUnlockTarget): () => void {
    this.detachGesture?.();
    const lifetime = new AbortController();
    const handler = (event: Event) => {
      if (!event.isTrusted || this.isMixerDisposed()) return;
      if (this.isContextRunning() && !this.isUnlocking) return;
      this.gestureAttempts++; this.lastGestureEvent = event.type;
      void this.unlock();
    };
    for (const type of gestureEvents) target.addEventListener(type, handler, { capture: true, passive: true, signal: lifetime.signal });
    const detach = () => { lifetime.abort(); if (this.detachGesture === detach) this.detachGesture = undefined; };
    this.detachGesture = detach;
    return detach;
  }

  detachGestureUnlock(): void { this.detachGesture?.(); }

  gestureInspection(): WorldAudioInspection["gestureUnlock"] {
    return { attached: Boolean(this.detachGesture), attempts: this.gestureAttempts, lastEvent: this.lastGestureEvent };
  }
}
