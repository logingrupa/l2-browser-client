import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, type NativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import { blendNativeRotationToRef, nativeOrderFloat32Dot, nativeTrackSamplerSource } from "../../src/assets/package/nativeRotationBlend";

interface CaseTrack {
  key: string; chunk: string; track: number; trackTime: number; numFrames: number; rate: number;
  keyTimes: number[]; rotations: number[][]; translations: number[][];
}
interface SamplerCase { track: string; time: number; rotation: number[]; translation: number[] }
interface CaseTrackDocument { source: { tolerance: number; manifestSha256: string }; tracks: CaseTrack[]; cases: SamplerCase[] }

const caseTracks = JSON.parse(readFileSync(new URL("../fixtures/track-sampler-rw14/case-tracks.json", import.meta.url), "utf8")) as CaseTrackDocument;
const tolerance = caseTracks.source.tolerance;

interface TrackTarget { position: Vector3; rotationQuaternion: Quaternion }

function keyFrames(track: CaseTrack, valueCount: number): number[] {
  return valueCount === 1 ? [0] : track.keyTimes;
}

function withCaseTrack(track: CaseTrack, mode: "loop" | "once", body: (playback: NativeClipPlayback, target: TrackTarget) => void): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(track.key, scene);
  try {
    const target: TrackTarget = { position: Vector3.Zero(), rotationQuaternion: Quaternion.Identity() };
    const rotation = new Animation("rotation", "rotationQuaternion", track.rate, Animation.ANIMATIONTYPE_QUATERNION);
    const rotationFrames = keyFrames(track, track.rotations.length);
    rotation.setKeys(track.rotations.map(([x, y, z, w], index) => ({ frame: rotationFrames[index]!, value: new Quaternion(x, y, z, w) })));
    const position = new Animation("position", "position", track.rate, Animation.ANIMATIONTYPE_VECTOR3);
    const positionFrames = keyFrames(track, track.translations.length);
    position.setKeys(track.translations.map(([x, y, z], index) => ({ frame: positionFrames[index]!, value: new Vector3(x, y, z) })));
    group.addTargetedAnimation(rotation, target); group.addTargetedAnimation(position, target);
    body(createNativeClipPlayback(group, { durationSeconds: track.numFrames / track.rate, frameCount: track.numFrames }, mode), target);
  } finally { scene.dispose(); engine.dispose(); }
}

function largestComponentError(actual: readonly number[], expected: readonly number[]): number {
  const same = Math.max(...actual.map((value, index) => Math.abs(value - expected[index]!)));
  const flipped = Math.max(...actual.map((value, index) => Math.abs(value + expected[index]!)));
  return Math.min(same, flipped);
}

describe(`native track sampler (${nativeTrackSamplerSource})`, () => {
  it("replays all 54 client sampler results within the RW-14 tolerance", () => {
    expect(caseTracks.cases).toHaveLength(54);
    const tracks = new Map(caseTracks.tracks.map(track => [track.key, track]));
    const failures: string[] = [];
    for (const samplerCase of caseTracks.cases) {
      const track = tracks.get(samplerCase.track)!;
      withCaseTrack(track, "loop", (playback, target) => {
        playback.seek(samplerCase.time / track.rate);
        const rotationError = largestComponentError(target.rotationQuaternion.asArray(), samplerCase.rotation);
        const translationError = largestComponentError(target.position.asArray(), samplerCase.translation);
        if (rotationError > tolerance || translationError > tolerance) failures.push(`${samplerCase.track} at ${samplerCase.time}: ${rotationError}, ${translationError}`);
      });
    }
    expect(failures).toEqual([]);
  });

  it("blends, not holds, at the float32 hold boundary of Solina_brother Wait track 0 keys 50 and 51", () => {
    const track = caseTracks.tracks.find(row => row.key === "LineageMonsters3.Solina_brother_anim / Wait / 0")!;
    const [from, to] = [track.rotations[50]!, track.rotations[51]!].map(([x, y, z, w]) => new Quaternion(x, y, z, w));
    expect(nativeOrderFloat32Dot(from!, to!)).toBe(Math.fround(0.99999988079071));
    const blended = blendNativeRotationToRef(from!, to!, .5, new Quaternion());
    expect(blended.equalsWithEpsilon(from!, 1e-9)).toBe(false);
    const client = caseTracks.cases.find(row => row.track === track.key && row.time === 50.5)!;
    expect(largestComponentError(blended.asArray(), client.rotation)).toBeLessThanOrEqual(tolerance);
  });

  it("holds key i when the float32 dot is above the hold threshold, as at Solina_brother Wait track 0 time 0.25", () => {
    const track = caseTracks.tracks.find(row => row.key === "LineageMonsters3.Solina_brother_anim / Wait / 0")!;
    const [from, to] = [track.rotations[0]!, track.rotations[1]!].map(([x, y, z, w]) => new Quaternion(x, y, z, w));
    expect(nativeOrderFloat32Dot(from!, to!)).toBeGreaterThan(Math.fround(0.99999988079071));
    expect(blendNativeRotationToRef(from!, to!, .25, new Quaternion()).asArray()).toEqual(from!.asArray());
  });

  it("ends a one-shot clip at position 1 - 1/numFrames, the last key, and completes there", () => {
    const track = caseTracks.tracks.find(row => row.key === "improved_model_npc_01.a_traderB_MHuman_anim / death / 3")!;
    withCaseTrack(track, "once", (playback, target) => {
      const endSeconds = (track.numFrames - 1) / track.rate;
      playback.play(); playback.advance(endSeconds - 1e-6);
      expect(playback.completed).toBe(false);
      playback.advance(1);
      expect(playback.completed).toBe(true);
      expect(playback.elapsedSeconds).toBeCloseTo(endSeconds, 12);
      expect(target.rotationQuaternion.asArray()).toEqual(track.rotations.at(-1));
      expect(target.position.asArray()).toEqual(track.translations.at(-1));
    });
  });
});
