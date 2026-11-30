import { decibelsToGain, disconnectAudioNodes, setAudioParameterSmoothly } from "./audioGraphOperations";
import type { WorldAudioBusInspection, WorldAudioInspection } from "./WorldAudioMixer";
import { worldAudioBuses, worldAudioLimiterDefaults, type WorldAudioBus } from "./worldAudioOutputSettings";
import type { WorldAudioStatus } from "./worldAudioStatus";

interface Bus { gain: GainNode; analyser?: AnalyserNode | undefined }

interface BusSetting { volume: number; muted: boolean }

const LIMITER_POLICY = "Presentation choice — native rule unverified: −3 dB headroom then a DynamicsCompressorNode limiter so overlapping cues never clip.";

export class WorldAudioOutputGraph {
  private readonly closedContexts = new WeakSet<AudioContext>();
  private readonly sampleBuffers = new WeakMap<AnalyserNode, Float32Array<ArrayBuffer>>();
  private readonly buses = new Map<WorldAudioBus, Bus>();
  private readonly busSettings: Record<WorldAudioBus, BusSetting> = {
    music: { volume: 1, muted: false }, ambience: { volume: 1, muted: false }, effects: { volume: 1, muted: false },
  };
  private audioContext: AudioContext | undefined;
  private master: GainNode | undefined;
  private headroom: GainNode | undefined;
  private limiter: DynamicsCompressorNode | undefined;
  private analyser: AnalyserNode | undefined;
  private capture: MediaStreamAudioDestinationNode | undefined;
  private muted = false;
  private volume = 1;
  private paused = false;

  constructor(
    private readonly makeContext: () => AudioContext,
    private readonly useLimiter: boolean,
    private readonly status: WorldAudioStatus,
    private readonly isMixerDisposed: () => boolean,
    private readonly onContextStateChange: () => void,
  ) {}

  get context(): AudioContext | undefined { return this.audioContext; }
  get masterInput(): GainNode | undefined { return this.master; }
  get isMuted(): boolean { return this.muted; }
  get masterVolume(): number { return this.volume; }
  get isPaused(): boolean { return this.paused; }

  createContext(): AudioContext {
    const context = this.makeContext();
    let gain: GainNode | undefined, analyser: AnalyserNode | undefined, headroom: GainNode | undefined, limiter: DynamicsCompressorNode | undefined;
    try {
      gain = context.createGain();
      gain.gain.value = this.muted ? 0 : this.volume;
      if (this.useLimiter && typeof context.createDynamicsCompressor === "function") {
        try {
          const settings = worldAudioLimiterDefaults;
          headroom = context.createGain();
          headroom.gain.value = decibelsToGain(settings.headroomDb);
          limiter = context.createDynamicsCompressor();
          limiter.threshold.value = settings.thresholdDb; limiter.knee.value = settings.kneeDb; limiter.ratio.value = settings.ratio;
          limiter.attack.value = settings.attackSeconds; limiter.release.value = settings.releaseSeconds;
          gain.connect(headroom); headroom.connect(limiter);
        } catch {
          disconnectAudioNodes([headroom, limiter, gain]);
          headroom = undefined; limiter = undefined;
        }
      }
      const tail: AudioNode = limiter ?? gain;
      if (typeof context.createAnalyser === "function") {
        try { analyser = context.createAnalyser(); analyser.fftSize = 2048; }
        catch { if (analyser) analyser.disconnect(); analyser = undefined; }
      }
      if (analyser) { tail.connect(analyser); analyser.connect(context.destination); }
      else tail.connect(context.destination);
      this.audioContext = context;
      this.master = gain;
      this.headroom = headroom;
      this.limiter = limiter;
      this.analyser = analyser;
      try { context.addEventListener?.("statechange", () => this.onContextStateChange()); } catch {}
      for (const bus of worldAudioBuses) if (this.busSettings[bus].volume !== 1 || this.busSettings[bus].muted) this.ensureBus(bus);
      return context;
    } catch (reason) {
      disconnectAudioNodes([gain, headroom, limiter, analyser]);
      this.buses.clear();
      this.closeOnce(context);
      throw reason;
    }
  }

  existingBusInput(name: WorldAudioBus): GainNode | undefined { return this.buses.get(name)?.gain; }

  ensureBus(name: WorldAudioBus): Bus {
    const existing = this.buses.get(name);
    if (existing) return existing;
    const context = this.audioContext, master = this.master;
    if (!context || !master) throw new Error("World audio context is not open.");
    const gain = context.createGain();
    let analyser: AnalyserNode | undefined;
    if (typeof context.createAnalyser === "function") {
      try { analyser = context.createAnalyser(); analyser.fftSize = 1024; gain.connect(analyser); }
      catch { analyser = undefined; }
    }
    gain.connect(master);
    const bus: Bus = { gain, analyser };
    this.buses.set(name, bus);
    this.updateBus(name);
    return bus;
  }

  setMuted(value: boolean): void {
    this.muted = value;
    this.applyMasterGain();
  }

  setVolume(value: number): void {
    this.volume = value;
    this.applyMasterGain();
  }

  setBusVolume(bus: WorldAudioBus, value: number): void {
    this.busSettings[bus].volume = value;
    this.updateBus(bus, true);
  }

  setBusMuted(bus: WorldAudioBus, value: boolean): void {
    this.busSettings[bus].muted = value;
    this.updateBus(bus, true);
  }

  busState(bus: WorldAudioBus): BusSetting { return { ...this.busSettings[bus] }; }

  setPaused(value: boolean): boolean {
    const changed = this.paused !== value;
    this.paused = value;
    return changed;
  }

  refreshPausedBuses(): void { this.updateBus("music"); this.updateBus("ambience"); }

  captureStream(): MediaStream | null {
    if (!this.audioContext || !this.master || this.audioContext.state === "closed") return null;
    if (this.capture) return this.capture.stream;
    if (typeof this.audioContext.createMediaStreamDestination !== "function") return null;
    try {
      const destination = this.audioContext.createMediaStreamDestination();
      this.capture = destination;
      this.outputNode()!.connect(destination);
      return destination.stream;
    } catch (reason) {
      this.status.recordError(reason);
      this.releaseCapture();
      return null;
    }
  }

  outputInspection(levels: boolean): WorldAudioInspection["output"] {
    return levels ? this.measureOutput() : { available: Boolean(this.analyser), rms: null, peak: null, sampledAtContextTime: null };
  }

  limiterInspection(): WorldAudioInspection["limiter"] {
    return this.limiter ? { ...worldAudioLimiterDefaults, active: true,
      reductionDb: typeof this.limiter.reduction === "number" && Number.isFinite(this.limiter.reduction) ? this.limiter.reduction : null,
      policy: LIMITER_POLICY } : null;
  }

  masterInspection(output: WorldAudioInspection["output"]): WorldAudioInspection["buses"]["master"] {
    return { volume: this.volume, muted: this.muted, rms: output.rms, peak: output.peak };
  }

  busInspection(name: WorldAudioBus, levels: boolean): Pick<WorldAudioBusInspection, "volume" | "muted" | "rms" | "peak" | "created"> {
    const node = this.buses.get(name), level = levels && node?.analyser ? this.measureLevel(node.analyser) : null;
    return { ...this.busSettings[name], created: Boolean(node), rms: level?.rms ?? null, peak: level?.peak ?? null };
  }

  dispose(): void {
    this.releaseCapture();
    for (const bus of this.buses.values()) disconnectAudioNodes([bus.gain, bus.analyser]);
    this.buses.clear();
    disconnectAudioNodes([this.master, this.headroom, this.limiter, this.analyser]);
    if (this.audioContext) this.closeOnce(this.audioContext);
    this.master = undefined;
    this.headroom = undefined;
    this.limiter = undefined;
    this.analyser = undefined;
  }

  private outputNode(): AudioNode | undefined { return this.analyser ?? this.limiter ?? this.master; }

  private busGain(name: WorldAudioBus): number {
    const setting = this.busSettings[name];
    return setting.muted || (this.paused && name !== "effects") ? 0 : setting.volume;
  }

  private updateBus(name: WorldAudioBus, create = false): void {
    if (!this.audioContext || !this.master) return;
    const bus = create ? this.ensureBus(name) : this.buses.get(name);
    if (bus) setAudioParameterSmoothly(bus.gain.gain, this.busGain(name), this.audioContext);
  }

  private applyMasterGain(): void { if (this.master) this.master.gain.value = this.muted ? 0 : this.volume; }

  private releaseCapture(): void {
    if (!this.capture) return;
    try { this.outputNode()?.disconnect(this.capture); } catch {}
    for (const track of this.capture.stream.getTracks()) { try { track.stop(); } catch {} }
    try { this.capture.disconnect(); } catch {}
    this.capture = undefined;
  }

  private closeOnce(context: AudioContext): void {
    if (this.closedContexts.has(context)) return;
    this.closedContexts.add(context);
    try { if (context.state !== "closed") void context.close().catch(() => {}); } catch {}
  }

  private measureLevel(analyser: AnalyserNode): { rms: number; peak: number } | null {
    if (this.isMixerDisposed() || !this.audioContext || typeof analyser.getFloatTimeDomainData !== "function") return null;
    try {
      let samples = this.sampleBuffers.get(analyser);
      if (!samples || samples.length !== analyser.fftSize) { samples = new Float32Array(analyser.fftSize); this.sampleBuffers.set(analyser, samples); }
      analyser.getFloatTimeDomainData(samples);
      let sum = 0, peak = 0;
      for (const sample of samples) {
        if (!Number.isFinite(sample)) throw new Error("Non-finite analyser output.");
        sum += sample * sample;
        peak = Math.max(peak, Math.abs(sample));
      }
      return { rms: Math.sqrt(sum / samples.length), peak };
    } catch { return null; }
  }

  private measureOutput(): WorldAudioInspection["output"] {
    if (!this.isMixerDisposed() && this.audioContext && this.analyser) {
      const level = this.measureLevel(this.analyser);
      if (level) return { available: true, ...level, sampledAtContextTime: this.audioContext.currentTime };
    }
    return { available: false, rms: null, peak: null, sampledAtContextTime: null };
  }
}
