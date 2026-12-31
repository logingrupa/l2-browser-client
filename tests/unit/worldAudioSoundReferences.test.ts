import { describe, expect, it } from "vitest";
import { WorldAudioMixer } from "../../src/audio/WorldAudioMixer";
import { SoundKeyNotHeldError } from "../../src/audio/worldAudioSoundRegistry";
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

  it("reads the decoded length of a held key and none before its decode or after its last release", async () => {
    const { mixer } = await runningMixer();
    mixer.register(sharedKey, sharedBytes);
    expect(mixer.decodedDurationSeconds(sharedKey)).toBeNull();
    expect(await mixer.prepare(sharedKey)).toBe(true);
    expect(mixer.decodedDurationSeconds(sharedKey)).toBe(2);
    mixer.release(sharedKey);
    expect(mixer.decodedDurationSeconds(sharedKey)).toBeNull();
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

  it("ends voices on dispose after the mixer reports disposed and ignores registrations from their callbacks", async () => {
    const { mixer } = await runningMixer();
    await registerForOwners(mixer, 1);
    const seenInsideCallback: { reason: string; state: string; registered: boolean }[] = [];
    mixer.startVoice(sharedKey, { bus: "ambience", owner: "world-ambience:zone", loop: true, onEnded: reason => {
      mixer.register("native-combat:late-sound", sharedBytes);
      seenInsideCallback.push({ reason, state: mixer.contextState(), registered: mixer.isRegistered("native-combat:late-sound") });
    } });
    mixer.dispose();
    expect(seenInsideCallback).toEqual([{ reason: "stopped", state: "disposed", registered: false }]);
  });

  it("frees a released key before the stopped callback of its last voice runs", async () => {
    const { mixer } = await runningMixer();
    await registerForOwners(mixer, 1);
    const seenInsideCallback: { reason: string; decoded: boolean }[] = [];
    mixer.startVoice(sharedKey, { bus: "effects", owner: "spawned-actor-sounds:1:npc",
      onEnded: reason => { seenInsideCallback.push({ reason, decoded: mixer.isDecoded(sharedKey) }); } });
    mixer.release(sharedKey);
    expect(mixer.isDecoded(sharedKey)).toBe(true);
    mixer.stopOwner("spawned-actor-sounds:1:npc");
    expect(seenInsideCallback).toEqual([{ reason: "stopped", decoded: false }]);
  });

  it("stops a voice that a stopped callback starts for the same owner during stopOwner", async () => {
    const { mixer } = await runningMixer();
    await registerForOwners(mixer, 1);
    const owner = "spawned-actor-sounds:1:npc";
    const endReasons: string[] = [];
    mixer.startVoice(sharedKey, { bus: "effects", owner, onEnded: reason => {
      endReasons.push(reason);
      mixer.startVoice(sharedKey, { bus: "effects", owner, onEnded: restartReason => { endReasons.push(restartReason); } });
    } });
    mixer.stopOwner(owner);
    expect(endReasons).toEqual(["stopped", "stopped"]);
    expect(mixer.inspection().active).toBe(0);
  });
});
