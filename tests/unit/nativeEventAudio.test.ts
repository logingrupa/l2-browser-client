import { describe, expect, it } from "vitest";
import { createNativeEventAudio } from "../../src/assets/package/nativeEventAudio";
import type { FiredClipNotify } from "../../src/assets/package/nativeUpdateAnimationRounds";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";

const runClip = "Run_Hand_MFighter";
const manifestEvents = [
  { clip: runClip, timeSeconds: .5, sound: "ChrSound.breath", resolvedFile: "audio/breath.wav" },
  { clip: runClip, timeSeconds: .5, sound: "ChrSound.step", resolvedFile: "audio/step.wav" },
  { clip: runClip, timeSeconds: .8, sound: "ChrSound.missing", resolvedFile: "missing.wav" },
];
const servedFiles = new Map([["audio/breath.wav", new Uint8Array([1, 2, 3])], ["audio/step.wav", new Uint8Array([1, 2, 3])]]);

function firedNotifyOfOrdinal(eventOrdinal: number, normalizedTime: number): FiredClipNotify {
  return { notifyIndex: eventOrdinal, eventOrdinal, normalizedTime, completedLoops: 0 };
}

function recordingAudioContext() {
  const startArguments: unknown[][] = [];
  const counts = { created: 0, stopped: 0, disconnected: 0, closed: 0, decoded: 0 };
  const createBufferSource = () => ({ buffer: null, onended: null, connect() {}, start(...values: unknown[]) { startArguments.push(values); },
    stop() { counts.stopped++; }, disconnect() { counts.disconnected++; } });
  const context = { state: "running", currentTime: 3, destination: {}, resume: async () => {}, close: async () => { counts.closed++; },
    decodeAudioData: async (bytes: ArrayBuffer) => { expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3])); counts.decoded++; return { duration: 2 }; },
    createBufferSource };
  return { startArguments, counts, makeContext: () => { counts.created++; return context as unknown as AudioContext; } };
}

const servedAsset = { manifest: { animationEvents: manifestEvents, files: [{ path: "audio/breath.wav", mime: "audio/wav" }, { path: "audio/step.wav", mime: "audio/wav" }] },
  files: servedFiles } as unknown as AssetPackage;

describe("native notification audio", () => {
  it("plays exactly the notifies UpdateAnimation fired, by manifest event ordinal, at the update with no catch-up offset", async () => {
    const context = recordingAudioContext();
    const audio = createNativeEventAudio(servedAsset, context.makeContext);
    expect(audio.inspection().available).toBe(2);
    await audio.setEnabled(true);
    audio.fire(runClip, [firedNotifyOfOrdinal(1, .5), firedNotifyOfOrdinal(0, .5)]);
    expect(audio.inspection().played).toBe(2);
    expect(context.startArguments).toEqual([[3], [3]]);
    audio.fire(runClip, []);
    audio.fire("Other", [firedNotifyOfOrdinal(0, .5)]);
    audio.fire(runClip, [firedNotifyOfOrdinal(2, .8)]);
    expect(audio.inspection().played).toBe(2);
  });
  it("plays a notify again whenever UpdateAnimation fires it again, because the client keeps no record of fired notifies", async () => {
    const audio = createNativeEventAudio(servedAsset, recordingAudioContext().makeContext);
    await audio.setEnabled(true);
    audio.fire(runClip, [firedNotifyOfOrdinal(0, .5)]);
    audio.fire(runClip, [firedNotifyOfOrdinal(0, .5)]);
    expect(audio.inspection().played).toBe(2);
  });
  it("opens audio only on enable, uses exact files, and releases active sound and context", async () => {
    const context = recordingAudioContext();
    const asset = { manifest: { animationEvents: [manifestEvents[0], { ...manifestEvents[1], resolvedFile: "missing.wav" }], files: [{ path: "audio/breath.wav", mime: "audio/wav" }] },
      files: new Map([["audio/breath.wav", new Uint8Array([1, 2, 3])]]) } as unknown as AssetPackage;
    const audio = createNativeEventAudio(asset, context.makeContext);
    expect(context.counts.created).toBe(0); expect(audio.inspection().available).toBe(1);
    await audio.setEnabled(true);
    expect(context.counts.created).toBe(1); expect(context.counts.decoded).toBe(1);
    audio.fire(runClip, [firedNotifyOfOrdinal(0, .5)]);
    expect(audio.inspection().played).toBe(1);
    await audio.setEnabled(false);
    expect(context.counts.stopped).toBe(1); expect(context.counts.disconnected).toBe(1);
    audio.dispose(); audio.dispose();
    expect(context.counts.closed).toBe(1);
  });
});
