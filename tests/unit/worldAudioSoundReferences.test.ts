import { describe, expect, it } from "vitest";
import { SoundKeyNotHeldError, WorldAudioMixer } from "../../src/audio/WorldAudioMixer";
import { fakeMixerContext, flush } from "./fakeWebAudio";

const sharedKey = "native-combat:shared-sound", sharedBytes = new Uint8Array([7, 8, 9]);

async function runningMixer() {
  const { context, makeContext } = fakeMixerContext();
  const mixer = new WorldAudioMixer({ makeContext });
  await mixer.unlock(); await flush();
  return { context, mixer };
}

async function registerForOwners(mixer: WorldAudioMixer, owners: number) {
  for (let owner = 0; owner < owners; owner += 1) mixer.register(sharedKey, sharedBytes);
  expect(await mixer.prepare(sharedKey)).toBe(true);
}

describe("shared sound key references", () => {
  it("keeps a key two owners share playable after one owner releases it", async () => {
    const { mixer } = await runningMixer();
    await registerForOwners(mixer, 2);
    mixer.release(sharedKey);
    expect(mixer.isRegistered(sharedKey)).toBe(true);
    expect(mixer.play(sharedKey, "skill-sound-stages:caster")).not.toBeNull();
    expect(mixer.startVoice(sharedKey, { bus: "effects", owner: "spawned-actor-sounds:1:npc" })).not.toBeNull();
  });

  it("frees the key once both owners release it", async () => {
    const { mixer } = await runningMixer();
    await registerForOwners(mixer, 2);
    mixer.release(sharedKey);
    mixer.release(sharedKey);
    expect(mixer.isRegistered(sharedKey)).toBe(false);
    expect(mixer.isDecoded(sharedKey)).toBe(false);
    expect(mixer.inspection().registered).toBe(0);
    expect(mixer.play(sharedKey, "skill-sound-stages:caster")).toBeNull();
    expect(mixer.inspection().lastDropReason).toBe("unregistered");
  });

  it("keeps the buffer of a released key while a voice still plays it and frees it when that voice ends", async () => {
    const { context, mixer } = await runningMixer();
    await registerForOwners(mixer, 1);
    expect(mixer.play(sharedKey, "spawned-actor-sounds:1:npc")).not.toBeNull();
    mixer.release(sharedKey);
    expect(mixer.isRegistered(sharedKey)).toBe(false);
    expect(mixer.isDecoded(sharedKey)).toBe(true);
    expect(mixer.inspection()).toMatchObject({ registered: 0, decoded: 1 });
    expect(mixer.play(sharedKey, "spawned-actor-sounds:2:npc")).toBeNull();
    context.sources[0]!.end();
    expect(mixer.isDecoded(sharedKey)).toBe(false);
    expect(mixer.inspection().registered).toBe(0);
  });

  it("keeps a key registered again before its last voice ends", async () => {
    const { context, mixer } = await runningMixer();
    await registerForOwners(mixer, 1);
    mixer.play(sharedKey, "spawned-actor-sounds:1:npc");
    mixer.release(sharedKey);
    mixer.register(sharedKey, sharedBytes);
    context.sources[0]!.end();
    expect(mixer.isRegistered(sharedKey)).toBe(true);
    expect(mixer.play(sharedKey, "spawned-actor-sounds:2:npc")).not.toBeNull();
  });

  it("refuses a release beyond the registrations with a named error", async () => {
    const { mixer } = await runningMixer();
    await registerForOwners(mixer, 1);
    mixer.release(sharedKey);
    expect(() => mixer.release(sharedKey)).toThrow(SoundKeyNotHeldError);
    expect(() => mixer.release("native-combat:never-registered")).toThrow(expect.objectContaining({ name: "SoundKeyNotHeldError" }));
  });
});
