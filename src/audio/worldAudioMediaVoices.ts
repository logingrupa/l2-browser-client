import { disconnectAudioNodes, rampAudioParameter, setAudioParameterSmoothly } from "./audioGraphOperations";
import type { WorldAudioMediaVoice } from "./WorldAudioMixer";
import { isNonEmptyIdentifier } from "./worldAudioCallValidation";
import type { WorldAudioOutputGraph } from "./worldAudioOutputGraph";
import { worldAudioBuses, type WorldAudioBus } from "./worldAudioOutputSettings";
import type { WorldAudioStatus } from "./worldAudioStatus";

interface MediaVoice { owner: string; bus: WorldAudioBus; key: string | null; source: AudioNode; fade: GainNode; gain: GainNode; startedAt: number }

interface KeyedMediaSummary { owner: string; key: string; loop: boolean }

export class WorldAudioMediaVoices {
  private readonly media = new Set<MediaVoice>();

  constructor(private readonly graph: WorldAudioOutputGraph, private readonly status: WorldAudioStatus) {}

  connectMedia(element: HTMLMediaElement, options: { bus: WorldAudioBus; owner: string; gain?: number }): WorldAudioMediaVoice | null {
    const context = this.graph.context, gain = options.gain ?? 1;
    if (!isNonEmptyIdentifier(options.owner) || !worldAudioBuses.includes(options.bus) || !Number.isFinite(gain) || gain < 0 || gain > 4) return this.status.recordDrop("invalid-call");
    if (!context || !this.graph.masterInput || context.state === "closed" || typeof context.createMediaElementSource !== "function") return this.status.recordDrop("context-not-open");
    let source: AudioNode | undefined, fade: GainNode | undefined, level: GainNode | undefined;
    try {
      source = context.createMediaElementSource(element);
      fade = context.createGain(); level = context.createGain();
      fade.gain.value = 1; level.gain.value = gain;
      source.connect(fade); fade.connect(level); level.connect(this.graph.ensureBus(options.bus).gain);
    } catch (reason) {
      this.status.recordError(reason);
      disconnectAudioNodes([source, fade, level]);
      return this.status.recordDrop("start-failed");
    }
    const entry: MediaVoice = { owner: options.owner, bus: options.bus, key: null, source, fade, gain: level, startedAt: context.currentTime };
    this.media.add(entry);
    return {
      owner: entry.owner, bus: entry.bus,
      setGain: (value: number, rampSeconds = .05) => {
        if (!this.media.has(entry) || !Number.isFinite(value) || value < 0 || value > 4) return;
        setAudioParameterSmoothly(entry.gain.gain, value, this.graph.context, rampSeconds);
      },
      fadeOut: (seconds: number) => {
        const currentContext = this.graph.context;
        if (!this.media.has(entry) || !currentContext) return;
        rampAudioParameter(entry.fade.gain, currentContext, entry.fade.gain.value, 0, Math.max(0, seconds));
      },
      resetFade: () => {
        const currentContext = this.graph.context;
        if (!this.media.has(entry) || !currentContext) return;
        rampAudioParameter(entry.fade.gain, currentContext, 1, 1, 0);
      },
      setKey: (key: string | null) => {
        if (!this.media.has(entry)) return;
        entry.key = key;
        if (key) entry.startedAt = this.graph.context?.currentTime ?? 0;
      },
      disconnect: () => {
        if (!this.media.delete(entry)) return;
        disconnectAudioNodes([entry.source, entry.fade, entry.gain]);
      },
    };
  }

  keyedMediaOnBus(bus: WorldAudioBus): KeyedMediaSummary[] {
    return [...this.media].flatMap(entry => entry.bus === bus && entry.key ? [{ owner: entry.owner, key: entry.key, loop: false }] : []);
  }

  playingMusicMedia(): { key: string; owner: string; startedAt: number } | null {
    const playing = [...this.media].find(entry => entry.bus === "music" && entry.key);
    return playing ? { key: playing.key!, owner: playing.owner, startedAt: playing.startedAt } : null;
  }

  disconnectEveryMedia(): void {
    for (const entry of [...this.media]) {
      this.media.delete(entry);
      disconnectAudioNodes([entry.source, entry.fade, entry.gain]);
    }
  }
}
