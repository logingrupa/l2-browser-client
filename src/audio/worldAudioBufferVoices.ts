import { disconnectAudioNodes, rampAudioParameter, setAudioParameterSmoothly, setAudioPosition } from "./audioGraphOperations";
import type { WorldAudioPlaybackReceipt, WorldAudioVector, WorldAudioVoice, WorldAudioVoiceOptions } from "./WorldAudioMixer";
import { isFiniteWorldAudioVector, isNonEmptyIdentifier } from "./worldAudioCallValidation";
import type { WorldAudioOutputGraph } from "./worldAudioOutputGraph";
import { worldAudioBuses, type WorldAudioBus } from "./worldAudioOutputSettings";
import type { WorldAudioSoundRegistry } from "./worldAudioSoundRegistry";
import type { WorldAudioStatus } from "./worldAudioStatus";

interface Voice {
  owner: string; key: string; bus: WorldAudioBus; loop: boolean; source: AudioBufferSourceNode;
  fade?: GainNode | undefined; gain?: GainNode | undefined; panner?: PannerNode | undefined; startedAt: number; stopping: boolean;
  onEnded?: ((reason: "natural" | "stopped") => void) | undefined;
}

interface PlaybackTarget { context: AudioContext; master: GainNode; buffer: AudioBuffer }

interface VoiceSummary { owner: string; key: string; loop: boolean }

interface PlayingVoice { key: string; owner: string; startedAt: number }

export class WorldAudioBufferVoices {
  private readonly voices = new Map<number, Voice>();
  private nextId = 1;
  private nowPlaying: (PlayingVoice & { id: number }) | null = null;

  constructor(
    private readonly registry: WorldAudioSoundRegistry,
    private readonly graph: WorldAudioOutputGraph,
    private readonly status: WorldAudioStatus,
    private readonly busLimits: Readonly<Record<WorldAudioBus, number>>,
    private readonly maxCatchupOffsetSeconds: number,
  ) {}

  play(key: string, owner: string, offsetSeconds: number): WorldAudioPlaybackReceipt | null {
    if (!isNonEmptyIdentifier(key) || !isNonEmptyIdentifier(owner) || !Number.isFinite(offsetSeconds) || offsetSeconds < 0) {
      return this.status.recordDrop("invalid-call");
    }
    if (this.graph.isPaused) return this.status.recordDrop("paused");
    if (this.graph.isMuted) return this.status.recordDrop("muted");
    const target = this.playbackTargetOrDropReason(key);
    if (typeof target === "string") return this.status.recordDrop(target);
    const { context, master, buffer } = target;
    if (offsetSeconds > this.maxCatchupOffsetSeconds || offsetSeconds >= buffer.duration) return this.status.recordDrop("stale-offset");
    if (this.countOnBus("effects") >= this.busLimits.effects) return this.status.recordDrop("voice-limit");
    let source: AudioBufferSourceNode | undefined;
    const id = this.nextId++;
    try {
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = false;
      source.connect(this.graph.existingBusInput("effects") ?? master);
      const contextTime = context.currentTime;
      const voice: Voice = { owner, key, bus: "effects", loop: false, source, startedAt: contextTime, stopping: false };
      this.voices.set(id, voice);
      source.onended = () => this.endVoice(id, voice, false);
      source.start(contextTime, offsetSeconds);
      this.status.recordPlayed();
      return { id, key, owner, contextTime, offsetSeconds, durationSeconds: buffer.duration };
    } catch (reason) {
      this.status.recordError(reason);
      const voice = this.voices.get(id);
      if (voice) this.endVoice(id, voice, true);
      else disconnectAudioNodes([source]);
      return this.status.recordDrop("start-failed");
    }
  }

  startVoice(key: string, options: WorldAudioVoiceOptions): WorldAudioVoice | null {
    const { bus, owner } = options;
    const gain = options.gain ?? 1, rate = Math.min(4, Math.max(.25, options.playbackRate ?? 1)), fade = options.fadeInSeconds ?? 0;
    if (!isNonEmptyIdentifier(key) || !isNonEmptyIdentifier(owner) || !worldAudioBuses.includes(bus) || !Number.isFinite(gain) || gain < 0 || gain > 4 ||
        !Number.isFinite(rate) || !Number.isFinite(fade) || fade < 0 || (options.position !== undefined && !isFiniteWorldAudioVector(options.position)) ||
        !Number.isFinite(options.offsetSeconds ?? 0) || (options.offsetSeconds ?? 0) < 0) return this.status.recordDrop("invalid-call");
    if (this.graph.isPaused) return this.status.recordDrop("paused");
    const target = this.playbackTargetOrDropReason(key);
    if (typeof target === "string") return this.status.recordDrop(target);
    const { context, buffer } = target;
    if (this.countOnBus(bus) >= this.busLimits[bus]) return this.status.recordDrop("voice-limit");
    const loop = options.loop === true;
    let offset = options.offsetSeconds ?? 0;
    if (loop) offset %= buffer.duration;
    else if (offset >= buffer.duration) return this.status.recordDrop("stale-offset");
    const id = this.nextId++;
    let source: AudioBufferSourceNode | undefined, fadeGain: GainNode | undefined, levelGain: GainNode | undefined, panner: PannerNode | undefined;
    try {
      const destination = this.graph.ensureBus(bus).gain;
      source = context.createBufferSource();
      source.buffer = buffer; source.loop = loop;
      if (source.playbackRate) source.playbackRate.value = rate;
      fadeGain = context.createGain();
      levelGain = context.createGain();
      const now = context.currentTime;
      if (fade > 0) rampAudioParameter(fadeGain.gain, context, 0, 1, fade);
      else fadeGain.gain.value = 1;
      levelGain.gain.value = gain;
      source.connect(fadeGain); fadeGain.connect(levelGain);
      if (options.position && typeof context.createPanner === "function") {
        panner = context.createPanner();
        panner.panningModel = "equalpower"; panner.distanceModel = "linear";
        panner.rolloffFactor = 0; panner.refDistance = 1; panner.maxDistance = 10000;
        setAudioPosition(panner, options.position);
        levelGain.connect(panner); panner.connect(destination);
      } else levelGain.connect(destination);
      const voice: Voice = { owner, key, bus, loop, source, fade: fadeGain, gain: levelGain, panner, startedAt: now, stopping: false, onEnded: options.onEnded };
      this.voices.set(id, voice);
      source.onended = () => this.endVoice(id, voice, false);
      source.start(now, offset);
      this.status.recordPlayed();
      if (bus === "music") this.nowPlaying = { key, owner, startedAt: now, id };
      return {
        id, key, owner, bus, loop, durationSeconds: buffer.duration, startedAt: now,
        active: () => this.voices.get(id) === voice,
        setGain: (value: number, rampSeconds = .05) => {
          if (this.voices.get(id) !== voice || voice.stopping || !Number.isFinite(value) || value < 0 || value > 4) return;
          setAudioParameterSmoothly(voice.gain!.gain, value, this.graph.context, rampSeconds);
        },
        setPosition: (position: WorldAudioVector) => {
          if (this.voices.get(id) === voice && voice.panner && isFiniteWorldAudioVector(position)) setAudioPosition(voice.panner, position);
        },
        stop: (fadeSeconds = 0) => { this.stopVoice(id, voice, fadeSeconds); },
      };
    } catch (reason) {
      this.status.recordError(reason);
      const voice = this.voices.get(id);
      if (voice) this.endVoice(id, voice, true);
      else disconnectAudioNodes([source, fadeGain, levelGain, panner]);
      return this.status.recordDrop("start-failed");
    }
  }

  stopOwner(owner: string): void {
    for (const [id, voice] of this.voices) if (voice.owner === owner) this.endVoice(id, voice, true);
  }

  stopAll(bus?: WorldAudioBus): void {
    for (const [id, voice] of this.voices) if (!bus || voice.bus === bus) this.endVoice(id, voice, true);
  }

  playsKey(key: string): boolean {
    for (const voice of this.voices.values()) if (voice.key === key) return true;
    return false;
  }

  get activeCount(): number { return this.voices.size; }

  busLimit(bus: WorldAudioBus): number { return this.busLimits[bus]; }

  voicesOnBus(bus: WorldAudioBus): VoiceSummary[] {
    return [...this.voices.values()].filter(voice => voice.bus === bus).map(voice => ({ owner: voice.owner, key: voice.key, loop: voice.loop }));
  }

  playingMusicVoice(): PlayingVoice | null {
    if (!this.nowPlaying || !this.voices.has(this.nowPlaying.id)) return null;
    return { key: this.nowPlaying.key, owner: this.nowPlaying.owner, startedAt: this.nowPlaying.startedAt };
  }

  private countOnBus(bus: WorldAudioBus): number {
    let total = 0;
    for (const voice of this.voices.values()) if (voice.bus === bus) total++;
    return total;
  }

  private playbackTargetOrDropReason(key: string): PlaybackTarget | string {
    const context = this.graph.context, master = this.graph.masterInput;
    if (!context || !master || context.state !== "running") return "context-not-running";
    const sound = this.registry.heldSound(key);
    if (!sound) return "unregistered";
    const buffer = sound.buffer;
    if (!buffer) return sound.error ? "decode-failed" : "not-decoded";
    return { context, master, buffer };
  }

  private stopVoice(id: number, voice: Voice, fadeSeconds: number): void {
    if (this.voices.get(id) !== voice || voice.stopping) return;
    const context = this.graph.context, fade = voice.fade ?? voice.gain;
    if (!context || !fade || !(fadeSeconds > 0) || typeof fade.gain.linearRampToValueAtTime !== "function") {
      this.endVoice(id, voice, true);
      return;
    }
    voice.stopping = true;
    try {
      rampAudioParameter(fade.gain, context, fade.gain.value, 0, fadeSeconds);
      voice.source.stop(context.currentTime + fadeSeconds);
    } catch { this.endVoice(id, voice, true); }
  }

  private endVoice(id: number, voice: Voice, stop: boolean): void {
    if (this.voices.get(id) !== voice) return;
    this.voices.delete(id);
    this.registry.freeSoundWhenUnheld(voice.key);
    voice.source.onended = null;
    if (stop) { try { voice.source.stop(); } catch {} }
    disconnectAudioNodes([voice.source, voice.fade, voice.gain, voice.panner]);
    if (voice.onEnded) {
      try { voice.onEnded(stop || voice.stopping ? "stopped" : "natural"); } catch {}
    }
  }
}
