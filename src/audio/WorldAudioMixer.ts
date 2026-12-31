import { isFiniteWorldAudioVector } from "./worldAudioCallValidation";
import { WorldAudioBufferVoices } from "./worldAudioBufferVoices";
import { WorldAudioListenerPose } from "./worldAudioListenerPose";
import { WorldAudioLockState, type GestureUnlockTarget } from "./worldAudioLockState";
import { WorldAudioMediaVoices } from "./worldAudioMediaVoices";
import { WorldAudioOutputGraph } from "./worldAudioOutputGraph";
import { WORLD_AUDIO_MAX_BUS_VOLUME, worldAudioBuses, type WorldAudioBus, type WorldAudioLimiterSettings } from "./worldAudioOutputSettings";
import { WorldAudioSoundRegistry } from "./worldAudioSoundRegistry";
import { WorldAudioStatus } from "./worldAudioStatus";

export interface WorldAudioMixerOptions {
  makeContext?: () => AudioContext;
  maxActiveSources?: number;
  maxCatchupOffsetSeconds?: number;
  maxAmbienceVoices?: number;
  maxMusicVoices?: number;
  maxConcurrentDecodes?: number;
  limiter?: boolean;
}

export interface WorldAudioPlaybackReceipt {
  id: number;
  key: string;
  owner: string;
  contextTime: number;
  offsetSeconds: number;
  durationSeconds: number;
}

export type WorldAudioVector = readonly [number, number, number];

export interface WorldAudioVoiceOptions {
  bus: WorldAudioBus;
  owner: string;
  loop?: boolean;
  gain?: number;
  playbackRate?: number;
  offsetSeconds?: number;
  fadeInSeconds?: number;
  position?: WorldAudioVector;
  onEnded?: (reason: "natural" | "stopped") => void;
}

export interface WorldAudioVoice {
  readonly id: number;
  readonly key: string;
  readonly owner: string;
  readonly bus: WorldAudioBus;
  readonly loop: boolean;
  readonly durationSeconds: number;
  readonly startedAt: number;
  active(): boolean;
  setGain(value: number, rampSeconds?: number): void;
  setPosition(position: WorldAudioVector): void;
  stop(fadeSeconds?: number): void;
}

export interface WorldAudioMediaVoice {
  readonly owner: string;
  readonly bus: WorldAudioBus;
  setGain(value: number, rampSeconds?: number): void;
  fadeOut(seconds: number): void;
  resetFade(): void;
  setKey(key: string | null): void;
  disconnect(): void;
}

interface BusLevel { volume: number; muted: boolean; rms: number | null; peak: number | null }
export interface WorldAudioBusInspection extends BusLevel {
  created: boolean;
  active: number;
  limit: number;
  voices: { owner: string; key: string; loop: boolean }[];
}

export interface WorldAudioInspection {
  state: AudioContextState | "locked" | "unlocking" | "error" | "disposed";
  locked: boolean;
  error: string | null;
  muted: boolean;
  volume: number;
  paused: boolean;
  registered: number;
  decoded: number;
  decoding: number;
  queuedDecodes: number;
  active: number;
  played: number;
  dropped: number;
  lastDropReason: string | null;
  decodeErrors: Record<string, string>;
  limits: { maxActiveSources: number; maxCatchupOffsetSeconds: number; policy: "source-cue-preview" };
  output: { available: boolean; rms: number | null; peak: number | null; sampledAtContextTime: number | null };
  limiter: (WorldAudioLimiterSettings & { active: boolean; reductionDb: number | null; policy: string }) | null;
  buses: { master: BusLevel } & Record<WorldAudioBus, WorldAudioBusInspection>;
  listener: { position: WorldAudioVector; forward: WorldAudioVector | null } | null;
  nowPlaying: { key: string; owner: string; startedAt: number } | null;
  gestureUnlock: { attached: boolean; attempts: number; lastEvent: string | null };
}

interface WorldAudioMixerLimits {
  maxActiveSources: number;
  maxCatchupOffsetSeconds: number;
  maxConcurrentDecodes: number;
  busLimits: Readonly<Record<WorldAudioBus, number>>;
}

function resolveWorldAudioMixerLimits(options: WorldAudioMixerOptions): Readonly<WorldAudioMixerLimits> {
  const maxActiveSources = options.maxActiveSources ?? 16;
  const maxCatchupOffsetSeconds = options.maxCatchupOffsetSeconds ?? .25;
  const maxConcurrentDecodes = options.maxConcurrentDecodes ?? 4;
  const busLimits = Object.freeze({ effects: maxActiveSources, ambience: options.maxAmbienceVoices ?? 16, music: options.maxMusicVoices ?? 2 });
  if (!Number.isInteger(maxActiveSources) || maxActiveSources < 1 || maxActiveSources > 128 ||
      !Number.isFinite(maxCatchupOffsetSeconds) || maxCatchupOffsetSeconds < 0 || maxCatchupOffsetSeconds > 5 ||
      !Number.isInteger(maxConcurrentDecodes) || maxConcurrentDecodes < 1 || maxConcurrentDecodes > 64 ||
      ![busLimits.ambience, busLimits.music].every(limit => Number.isInteger(limit) && limit >= 1 && limit <= 64)) {
    throw new RangeError("Invalid audio preview limits (1–128 voices; 0–5 seconds catch-up; 1–64 bus voices and decodes).");
  }
  return Object.freeze({ maxActiveSources, maxCatchupOffsetSeconds, maxConcurrentDecodes, busLimits });
}

function requestPlaybackAudioSession(): void {
  try {
    const session = (globalThis.navigator as { audioSession?: { type?: string } } | undefined)?.audioSession;
    if (session && session.type !== "playback") session.type = "playback";
  } catch {}
}

export class WorldAudioMixer {
  private readonly limits: Readonly<WorldAudioMixerLimits>;
  private readonly status: WorldAudioStatus;
  private readonly registry: WorldAudioSoundRegistry;
  private readonly graph: WorldAudioOutputGraph;
  private readonly listenerPose: WorldAudioListenerPose;
  private readonly lockState: WorldAudioLockState;
  private readonly bufferVoices: WorldAudioBufferVoices;
  private readonly mediaVoices: WorldAudioMediaVoices;
  private disposed = false;

  constructor(options: WorldAudioMixerOptions = {}) {
    this.limits = resolveWorldAudioMixerLimits(options);
    this.status = new WorldAudioStatus();
    this.registry = new WorldAudioSoundRegistry(this.limits.maxConcurrentDecodes, () => this.disposed, key => this.bufferVoices.playsKey(key));
    this.graph = new WorldAudioOutputGraph(options.makeContext ?? (() => new AudioContext()), options.limiter !== false, this.status,
      () => this.disposed, () => this.lockState.emitLockChange());
    this.listenerPose = new WorldAudioListenerPose();
    this.lockState = new WorldAudioLockState(() => this.locked, () => this.disposed, () => this.graph.context?.state === "running", () => this.unlock());
    this.bufferVoices = new WorldAudioBufferVoices(this.registry, this.graph, this.status, this.limits.busLimits, this.limits.maxCatchupOffsetSeconds);
    this.mediaVoices = new WorldAudioMediaVoices(this.graph, this.status);
  }

  register(key: string, bytes: Uint8Array): void {
    if (this.disposed) return;
    this.registry.register(key, bytes, this.graph.context);
  }

  release(key: string): void {
    if (this.disposed) return;
    this.registry.release(key);
  }

  isRegistered(key: string): boolean { return this.registry.isRegistered(key); }
  isDecoded(key: string): boolean { return this.registry.isDecoded(key); }
  decodeError(key: string): string | null { return this.registry.decodeError(key); }

  prepare(key: string): Promise<boolean> { return this.registry.prepare(key, this.graph.context); }

  decodedDurationSeconds(key: string): number | null { return this.registry.decodedDurationSeconds(key); }

  get locked(): boolean { return !this.disposed && this.graph.context?.state !== "running"; }

  onLockChange(listener: (locked: boolean) => void): () => void { return this.lockState.onLockChange(listener); }

  addUnlockHook(hook: (context: AudioContext) => void): () => void { return this.lockState.addUnlockHook(hook); }

  unlock(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    let context: AudioContext;
    let resume: Promise<void>;
    try {
      context = this.graph.context ?? this.graph.createContext();
      if (context.state === "closed") throw new Error("World audio context is closed.");
      resume = context.resume();
      this.status.clearError();
    } catch (reason) {
      this.status.recordError(reason);
      return Promise.resolve();
    }
    requestPlaybackAudioSession();
    this.lockState.runUnlockHooks(context, this.status);
    this.lockState.beginUnlock();
    const decodes = this.registry.decodeEverySound(context);
    void resume.then(() => this.lockState.emitLockChange(), () => this.lockState.emitLockChange());
    return Promise.all([resume, ...decodes]).then(() => { this.listenerPose.applyTo(this.graph.context); }, reason => {
      if (!this.disposed) this.status.recordError(reason);
    }).finally(() => { this.lockState.endUnlock(); this.lockState.emitLockChange(); });
  }

  attachGestureUnlock(target: GestureUnlockTarget = globalThis as unknown as EventTarget): () => void {
    if (this.disposed) return () => undefined;
    return this.lockState.attachGestureUnlock(target);
  }

  detachGestureUnlock(): void { this.lockState.detachGestureUnlock(); }

  contextState(): AudioContextState | "locked" | "disposed" {
    return this.disposed ? "disposed" : this.graph.context?.state ?? "locked";
  }

  contextTime(): number | null {
    const context = this.graph.context;
    return context && context.state !== "closed" ? context.currentTime : null;
  }

  setMuted(value: boolean): void {
    if (typeof value !== "boolean") throw new TypeError("Audio mute must be boolean.");
    if (this.disposed) return;
    this.graph.setMuted(value);
  }

  setVolume(value: number): void {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError("Audio volume must be in [0, 1].");
    if (this.disposed) return;
    this.graph.setVolume(value);
  }

  setBusVolume(bus: WorldAudioBus, value: number): void {
    if (!worldAudioBuses.includes(bus)) throw new TypeError("Unknown audio bus.");
    if (!Number.isFinite(value) || value < 0 || value > WORLD_AUDIO_MAX_BUS_VOLUME) throw new RangeError("Bus volume must be in [0, 10].");
    if (this.disposed) return;
    this.graph.setBusVolume(bus, value);
  }

  setBusMuted(bus: WorldAudioBus, value: boolean): void {
    if (!worldAudioBuses.includes(bus)) throw new TypeError("Unknown audio bus.");
    if (typeof value !== "boolean") throw new TypeError("Bus mute must be boolean.");
    if (this.disposed) return;
    this.graph.setBusMuted(bus, value);
  }

  busState(bus: WorldAudioBus): { volume: number; muted: boolean } { return this.graph.busState(bus); }

  setPaused(value: boolean): void {
    if (typeof value !== "boolean") throw new TypeError("Audio pause must be boolean.");
    if (this.disposed) return;
    const changed = this.graph.setPaused(value);
    if (value) this.bufferVoices.stopAll("effects");
    if (changed) this.graph.refreshPausedBuses();
  }

  get isPaused(): boolean { return this.graph.isPaused; }

  setListener(position: WorldAudioVector, forward?: WorldAudioVector, up: WorldAudioVector = [0, 1, 0]): void {
    if (!isFiniteWorldAudioVector(position) || (forward !== undefined && !isFiniteWorldAudioVector(forward)) || !isFiniteWorldAudioVector(up)) {
      throw new TypeError("Audio listener vectors must be finite.");
    }
    if (this.disposed) return;
    this.listenerPose.setPose(position, forward, up);
    this.listenerPose.applyTo(this.graph.context);
  }

  play(key: string, owner: string, offsetSeconds = 0): WorldAudioPlaybackReceipt | null {
    if (this.disposed) return this.status.recordDrop("disposed");
    return this.bufferVoices.play(key, owner, offsetSeconds);
  }

  startVoice(key: string, options: WorldAudioVoiceOptions): WorldAudioVoice | null {
    if (this.disposed) return this.status.recordDrop("disposed");
    return this.bufferVoices.startVoice(key, options);
  }

  connectMedia(element: HTMLMediaElement, options: { bus: WorldAudioBus; owner: string; gain?: number }): WorldAudioMediaVoice | null {
    if (this.disposed) return this.status.recordDrop("disposed");
    return this.mediaVoices.connectMedia(element, options);
  }

  stopOwner(owner: string): void { this.bufferVoices.stopOwner(owner); }

  captureStream(): MediaStream | null {
    if (this.disposed) return null;
    return this.graph.captureStream();
  }

  inspection(options: { levels?: boolean } = {}): WorldAudioInspection {
    const levels = options.levels !== false;
    const decodeErrors = this.registry.decodeErrors();
    const error = this.status.error ?? Object.values(decodeErrors)[0] ?? null;
    const state = this.disposed ? "disposed" : this.lockState.isUnlocking ? "unlocking" :
      this.graph.context?.state ?? (error ? "error" : "locked");
    const output = this.graph.outputInspection(levels);
    const bus = (name: WorldAudioBus): WorldAudioBusInspection => {
      const level = this.graph.busInspection(name, levels);
      const voices = this.bufferVoices.voicesOnBus(name), media = this.mediaVoices.keyedMediaOnBus(name);
      return { volume: level.volume, muted: level.muted, created: level.created, active: voices.length + media.length,
        limit: this.limits.busLimits[name], rms: level.rms, peak: level.peak, voices: [...voices, ...media] };
    };
    return { state, locked: this.locked, error, muted: this.graph.isMuted, volume: this.graph.masterVolume, paused: this.graph.isPaused,
      registered: this.registry.registeredCount, decoded: this.registry.decodedCount,
      decoding: this.registry.decodingCount, queuedDecodes: this.registry.queuedDecodeCount, active: this.bufferVoices.activeCount,
      played: this.status.played, dropped: this.status.dropped, lastDropReason: this.status.lastDropReason, decodeErrors,
      limits: { maxActiveSources: this.limits.maxActiveSources, maxCatchupOffsetSeconds: this.limits.maxCatchupOffsetSeconds, policy: "source-cue-preview" },
      output, limiter: this.graph.limiterInspection(),
      buses: { master: this.graph.masterInspection(output), music: bus("music"), ambience: bus("ambience"), effects: bus("effects") },
      listener: this.listenerPose.inspection(),
      nowPlaying: this.bufferVoices.playingMusicVoice() ?? this.mediaVoices.playingMusicMedia(),
      gestureUnlock: this.lockState.gestureInspection() };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lockState.detachGestureUnlock();
    this.bufferVoices.stopAll();
    this.mediaVoices.disconnectEveryMedia();
    this.registry.dispose();
    this.lockState.clearUnlockHooks();
    this.graph.dispose();
    this.lockState.emitLockChange();
    this.lockState.clearLockListeners();
  }
}
