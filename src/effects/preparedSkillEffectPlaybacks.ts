import { failureText } from "../runtime/settledTasks";
import type { EffectBundle } from "./nativeEffectComponents";
import type { EmitterActorPlayback } from "./particles/render/emitterActorPlayback";

export type SkillEffectPlaybackLoad =
  | { readonly status: "prepared"; readonly playback: EmitterActorPlayback }
  | { readonly status: "cold"; readonly playback: Promise<EmitterActorPlayback> };

export type SkillEffectPlaybackLoader = (bundle: EffectBundle, actorObject: string, signal: AbortSignal) => Promise<EmitterActorPlayback>;

export interface SkillEffectPlaybackPreparationFailure {
  readonly actorObject: string;
  readonly failure: string;
}

export interface PreparedSkillEffectPlaybacks {
  prepare(bundle: EffectBundle, actorObjects: readonly string[]): void;
  take(bundle: EffectBundle, actorObject: string, signal: AbortSignal): SkillEffectPlaybackLoad;
  releaseBundlePlaybacks(manifestSha256: string): void;
  preparedActorObjects(): readonly string[];
  preparationFailures(): readonly SkillEffectPlaybackPreparationFailure[];
  dispose(): void;
}

interface PreparingPlayback {
  readonly manifestSha256: string;
  readonly actorObject: string;
  readonly controller: AbortController;
  readonly ready: Promise<EmitterActorPlayback>;
  playback: EmitterActorPlayback | null;
}

function preparedPlaybackKey(bundle: Pick<EffectBundle, "manifestSha256">, actorObject: string): string {
  return `${bundle.manifestSha256}:${actorObject}`;
}

async function loadCompiledPlayback(load: SkillEffectPlaybackLoader, bundle: EffectBundle, actorObject: string, signal: AbortSignal): Promise<EmitterActorPlayback> {
  const playback = await load(bundle, actorObject, signal);
  try {
    await playback.compileMaterials();
    signal.throwIfAborted();
  } catch (failure) {
    playback.dispose();
    throw failure;
  }
  return playback;
}

function discardPreparingPlayback(entry: PreparingPlayback): void {
  entry.controller.abort();
  if (entry.playback !== null) entry.playback.dispose();
  else entry.ready.then(playback => playback.dispose(), () => undefined);
}

function forwardAbort(from: AbortSignal, to: AbortController): void {
  if (from.aborted) { to.abort(from.reason); return; }
  from.addEventListener("abort", () => to.abort(from.reason), { once: true });
}

export function createPreparedSkillEffectPlaybacks(load: SkillEffectPlaybackLoader): PreparedSkillEffectPlaybacks {
  const preparing = new Map<string, PreparingPlayback>(), failures = new Map<string, SkillEffectPlaybackPreparationFailure>();
  let disposed = false;
  const startPreparing = (bundle: EffectBundle, actorObject: string) => {
    const key = preparedPlaybackKey(bundle, actorObject), controller = new AbortController();
    const entry: PreparingPlayback = { manifestSha256: bundle.manifestSha256, actorObject, controller, playback: null, ready: loadCompiledPlayback(load, bundle, actorObject, controller.signal) };
    entry.ready.then(playback => { entry.playback = playback; failures.delete(key); }, (failure: unknown) => {
      if (preparing.get(key) !== entry) return;
      preparing.delete(key);
      failures.set(key, { actorObject, failure: failureText(failure, "the skill effect playback could not be prepared") });
    });
    preparing.set(key, entry);
  };
  return {
    prepare(bundle, actorObjects) {
      if (disposed) return;
      for (const actorObject of actorObjects) if (!preparing.has(preparedPlaybackKey(bundle, actorObject))) startPreparing(bundle, actorObject);
    },
    take(bundle, actorObject, signal) {
      if (disposed) throw new Error("Prepared skill effect playbacks: the playbacks are disposed.");
      const key = preparedPlaybackKey(bundle, actorObject), entry = preparing.get(key);
      preparing.delete(key);
      startPreparing(bundle, actorObject);
      if (entry?.playback) return { status: "prepared", playback: entry.playback };
      if (entry === undefined) return { status: "cold", playback: loadCompiledPlayback(load, bundle, actorObject, signal) };
      forwardAbort(signal, entry.controller);
      return { status: "cold", playback: entry.ready };
    },
    releaseBundlePlaybacks(manifestSha256) {
      for (const [key, entry] of [...preparing]) {
        if (entry.manifestSha256 !== manifestSha256) continue;
        preparing.delete(key);
        discardPreparingPlayback(entry);
      }
      for (const [key, failure] of [...failures]) if (key === preparedPlaybackKey({ manifestSha256 }, failure.actorObject)) failures.delete(key);
    },
    preparedActorObjects: () => [...preparing.values()].flatMap(entry => entry.playback === null ? [] : [entry.actorObject]).sort(),
    preparationFailures: () => [...failures.values()],
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of preparing.values()) discardPreparingPlayback(entry);
      preparing.clear();
      failures.clear();
    },
  };
}
