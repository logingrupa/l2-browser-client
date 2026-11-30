import { describe, expect, it } from "vitest";
import type { EffectBundle } from "../../src/effects/nativeEffectComponents";
import type { EmitterActorPlayback } from "../../src/effects/particles/render/emitterActorPlayback";
import { createPreparedSkillEffectPlaybacks, type SkillEffectPlaybackLoader } from "../../src/effects/preparedSkillEffectPlaybacks";

const initActorObject = "lineageeffect.s_u002_a", shotActorObject = "lineageeffect.p_u004_a";
const bundle = { manifestSha256: "b".repeat(64) } as EffectBundle;
const otherBundle = { manifestSha256: "c".repeat(64) } as EffectBundle;

interface StubPlayback {
  readonly manifestSha256: string;
  readonly actorObject: string;
  compiled: boolean;
  disposed: boolean;
}

function flushLoads(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0); });
}

interface StubLoaderOptions {
  failingActor: string | null;
  compileGate: Promise<void> | null;
}

function stubLoader(options: StubLoaderOptions) {
  const playbacks: StubPlayback[] = [];
  const load: SkillEffectPlaybackLoader = async (loadedBundle, actorObject) => {
    if (actorObject === options.failingActor) throw new Error(`the stub playback ${actorObject} failed to load`);
    const stub: StubPlayback = { manifestSha256: loadedBundle.manifestSha256, actorObject, compiled: false, disposed: false };
    playbacks.push(stub);
    return { compileMaterials: async () => { await options.compileGate; stub.compiled = true; }, dispose: () => { stub.disposed = true; } } as unknown as EmitterActorPlayback;
  };
  return { load, playbacks };
}

function deferred() {
  let resolve = () => undefined as void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe("prepared skill effect playbacks", () => {
  it("lists an actor as prepared only after its particle materials compiled, and hands a pending one over as cold", async () => {
    const compile = deferred(), { load, playbacks } = stubLoader({ failingActor: null, compileGate: compile.promise });
    const prepared = createPreparedSkillEffectPlaybacks(load);
    prepared.prepare(bundle, [initActorObject, shotActorObject]);
    await flushLoads();
    expect(prepared.preparedActorObjects()).toEqual([]);
    expect(prepared.take(bundle, initActorObject, new AbortController().signal).status).toBe("cold");
    compile.resolve();
    await flushLoads();
    expect(prepared.preparedActorObjects()).toEqual([shotActorObject, initActorObject].sort());
    const taken = prepared.take(bundle, shotActorObject, new AbortController().signal);
    expect(taken.status).toBe("prepared");
    expect(playbacks.filter(stub => stub.actorObject === shotActorObject)[0]!.compiled).toBe(true);
    prepared.dispose();
  });

  it("lists a failed preparation with its reason until a later preparation of that actor succeeds", async () => {
    const loader: StubLoaderOptions = { failingActor: initActorObject, compileGate: null };
    const prepared = createPreparedSkillEffectPlaybacks((...args) => stubLoader(loader).load(...args));
    prepared.prepare(bundle, [initActorObject, shotActorObject]);
    await flushLoads();
    expect(prepared.preparedActorObjects()).toEqual([shotActorObject]);
    expect(prepared.preparationFailures()).toEqual([{ actorObject: initActorObject, failure: `the stub playback ${initActorObject} failed to load` }]);
    loader.failingActor = null;
    const cold = prepared.take(bundle, initActorObject, new AbortController().signal);
    expect(cold.status).toBe("cold");
    await flushLoads();
    expect(prepared.preparedActorObjects()).toEqual([shotActorObject, initActorObject].sort());
    expect(prepared.preparationFailures()).toEqual([]);
    prepared.dispose();
  });

  it("releases the prepared and failed playbacks of one bundle and keeps those of another bundle", async () => {
    const { load, playbacks } = stubLoader({ failingActor: shotActorObject, compileGate: null });
    const prepared = createPreparedSkillEffectPlaybacks(load);
    prepared.prepare(otherBundle, [initActorObject]);
    prepared.prepare(bundle, [initActorObject, shotActorObject]);
    await flushLoads();
    expect(prepared.preparationFailures()).toHaveLength(1);
    prepared.releaseBundlePlaybacks(bundle.manifestSha256);
    expect(playbacks.map(stub => [stub.manifestSha256, stub.disposed])).toEqual([[otherBundle.manifestSha256, false], [bundle.manifestSha256, true]]);
    expect(prepared.preparedActorObjects()).toEqual([initActorObject]);
    expect(prepared.preparationFailures()).toEqual([]);
    expect(prepared.take(bundle, initActorObject, new AbortController().signal).status).toBe("cold");
    prepared.dispose();
  });

  it("disposes a playback of a released bundle when it finishes compiling", async () => {
    const compile = deferred(), { load, playbacks } = stubLoader({ failingActor: null, compileGate: compile.promise });
    const prepared = createPreparedSkillEffectPlaybacks(load);
    prepared.prepare(bundle, [initActorObject]);
    await flushLoads();
    prepared.releaseBundlePlaybacks(bundle.manifestSha256);
    compile.resolve();
    await flushLoads();
    expect(playbacks.map(stub => stub.disposed)).toEqual([true]);
    expect(prepared.preparedActorObjects()).toEqual([]);
    prepared.dispose();
  });

  it("disposes every playback that finishes loading or compiling after the prepared playbacks were released", async () => {
    const compile = deferred(), { load, playbacks } = stubLoader({ failingActor: null, compileGate: compile.promise });
    const prepared = createPreparedSkillEffectPlaybacks(load);
    prepared.prepare(bundle, [initActorObject, shotActorObject]);
    prepared.dispose();
    compile.resolve();
    await flushLoads();
    expect(playbacks.map(stub => [stub.actorObject, stub.disposed])).toEqual([[initActorObject, true], [shotActorObject, true]]);
    expect(prepared.preparedActorObjects()).toEqual([]);
    expect(() => prepared.take(bundle, initActorObject, new AbortController().signal)).toThrow("the playbacks are disposed");
  });
});
