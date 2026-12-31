import type { FiredClipNotify } from "./nativeUpdateAnimationRounds";
import type { AssetPackage } from "./readAssetPackage";

export interface NativeSoundEvent { eventOrdinal: number; clip: string; timeSeconds: number; sound: string; resolvedFile: string }

const maximumActiveSources = 16;

export interface NativeEventAudio {
  setEnabled(enabled: boolean): Promise<void>;
  reset(): void;
  fire(clip: string, firedNotifies: readonly FiredClipNotify[]): void;
  inspection(): { available: number; enabled: boolean; decoded: number; played: number; skipped: number; error: string | null };
  dispose(): void;
}

export function createNativeEventAudio(asset: AssetPackage, makeContext: () => AudioContext = () => new AudioContext()): NativeEventAudio {
  const events: NativeSoundEvent[] = [];
  (asset.manifest.animationEvents ?? []).forEach((value, eventOrdinal) => {
    if (typeof value !== "object" || !value) return;
    const event = value as Partial<NativeSoundEvent>;
    const file = asset.manifest.files.find(file => file.path === event.resolvedFile);
    if (typeof event.clip === "string" && typeof event.timeSeconds === "number" && Number.isFinite(event.timeSeconds) && event.timeSeconds >= 0 &&
      typeof event.sound === "string" && typeof event.resolvedFile === "string" && file && ["audio/wav", "audio/ogg"].includes(file.mime) && asset.files.has(file.path)) {
      events.push({ eventOrdinal, clip: event.clip, timeSeconds: event.timeSeconds, sound: event.sound, resolvedFile: event.resolvedFile });
    }
  });
  let context: AudioContext | undefined, enabled = false, disposed = false;
  let played = 0, skipped = 0, error: string | null = null;
  let decoding: Promise<void> | undefined;
  const buffers = new Map<string, AudioBuffer>(), active = new Set<AudioBufferSourceNode>();
  const stop = () => { for (const source of active) { source.onended = null; source.stop(); source.disconnect(); } active.clear(); };
  return {
    async setEnabled(value) {
      if (disposed) return;
      enabled = value;
      if (!value) { stop(); return; }
      try {
        context ??= makeContext();
        const ownedContext = context;
        const resume = ownedContext.resume();
        decoding ??= (async () => {
          for (const file of new Set(events.map(event => event.resolvedFile))) {
            if (disposed) return;
            const decoded = await ownedContext.decodeAudioData(asset.files.get(file)!.slice().buffer);
            if (!disposed) buffers.set(file, decoded);
          }
        })();
        await Promise.all([resume, decoding]);
      } catch (reason) {
        if (!disposed) { enabled = false; error = reason instanceof Error ? reason.message : "Linked audio could not be decoded."; stop(); }
      }
    },
    reset() { stop(); },
    fire(clip, firedNotifies) {
      if (!enabled || disposed || !context || context.state !== "running") return;
      const firedEvents = firedNotifies.flatMap(fired => events.filter(event => event.clip === clip && event.eventOrdinal === fired.eventOrdinal));
      for (const event of firedEvents) {
        const buffer = buffers.get(event.resolvedFile);
        if (!buffer || active.size >= maximumActiveSources) { skipped++; continue; }
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        active.add(source);
        source.onended = () => { active.delete(source); source.disconnect(); };
        source.start(context.currentTime);
        played++;
      }
    },
    inspection: () => ({ available: events.length, enabled, decoded: buffers.size, played, skipped, error }),
    dispose() {
      if (disposed) return;
      disposed = true; enabled = false; stop(); buffers.clear();
      if (context) void context.close().catch(() => {});
    },
  };
}
