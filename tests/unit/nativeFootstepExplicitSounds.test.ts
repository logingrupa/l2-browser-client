import { describe, expect, it, vi } from "vitest";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { registerNativeFootstepExplicitSounds } from "../../src/audio/nativeFootstepExplicitSounds";
import type { NativeFootstepDefinition } from "../../src/audio/nativeFootstepPreview";
import { syntheticFootstepNotifyRow } from "../fixtures/footstepNotifyFixture";
import { fs3Fixture } from "../fixtures/audio/footstepNotifyFs3Fixture";

const pinned = fs3Fixture.explicitSoundNotify;
const waveBytes = new Uint8Array(pinned.servedWave.bytes);

function fighterAsset(outputSha256: string = pinned.servedWave.sha256, encodedAudioUnchanged = true): AssetPackage {
  const provenance = { metadata: { eventAudio: { [pinned.sound]: { file: pinned.servedWave.file, audio: { outputSha256, encodedAudioUnchanged } } } } };
  return {
    manifest: { id: "interlude:assembly:character-0", files: [{ path: pinned.servedWave.file, sha256: pinned.servedWave.sha256, bytes: pinned.servedWave.bytes, mime: "audio/wav" }] },
    files: new Map([[pinned.servedWave.file, waveBytes], ["provenance.json", new TextEncoder().encode(JSON.stringify(provenance))]]),
  } as unknown as AssetPackage;
}

function runDefinition(asset: AssetPackage): NativeFootstepDefinition {
  const notifyRow = (sound: string | null) => syntheticFootstepNotifyRow(undefined, { random: sound === null ? null : pinned.random, sound });
  return { asset, clip: pinned.clip, durationSeconds: 13 / 15, gait: "run", events: [
    { ordinal: 2, notify: pinned.notify, timeSeconds: .13333333830038707, notifyRow: notifyRow(pinned.sound) },
    { ordinal: 3, notify: "Fighter.AnimNotify_Sound740", timeSeconds: .13333333830038707, notifyRow: notifyRow(null) },
  ] };
}

const mixer = () => ({ register: vi.fn<(key: string, bytes: Uint8Array) => void>(), release: vi.fn<(key: string) => void>() });

describe("explicit Sound WAVs from the served fighter archive", () => {
  it("registers the eventAudio WAV of each explicit Sound once under its SHA-256 and releases it", () => {
    const output = mixer(), asset = fighterAsset();
    const sounds = registerNativeFootstepExplicitSounds([runDefinition(asset), { ...runDefinition(asset), clip: "Run_1HS_MFighter" }], output);
    const key = `native-footstep-explicit:${pinned.servedWave.sha256}`;
    expect(output.register.mock.calls).toEqual([[key, waveBytes]]);
    expect(sounds.registeredKeyOf(pinned.sound.toUpperCase())).toBe(key);
    expect(sounds.registeredKeyOf("Fighter.AnimNotify_Sound740")).toBeNull();
    sounds.release();
    expect(output.release.mock.calls).toEqual([[key]]);
    expect(sounds.registeredKeyOf(pinned.sound)).toBeNull();
  });

  it("serves no key when the eventAudio hash disagrees with the archive inventory or the audio was re-encoded", () => {
    for (const asset of [fighterAsset("0".repeat(64)), fighterAsset(pinned.servedWave.sha256, false)]) {
      const output = mixer(), sounds = registerNativeFootstepExplicitSounds([runDefinition(asset)], output);
      expect(output.register).not.toHaveBeenCalled();
      expect(sounds.registeredKeyOf(pinned.sound)).toBeNull();
    }
  });
});
