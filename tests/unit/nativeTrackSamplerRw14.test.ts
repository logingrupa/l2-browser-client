import { describe, expect, it } from "vitest";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { blendNativeRotationToRef, nativeOrderRotationDot, nativeTrackSamplerSource, nativeWrapRotationTarget } from "../../src/assets/package/nativeRotationBlend";
import { rw14CaseTracks as caseTracks, withCaseTrack, type CaseTrack } from "./support/rw14CaseTrackPlayback";

const tolerance = caseTracks.source.tolerance;

function largestComponentError(actual: readonly number[], expected: readonly number[]): number {
  return Math.max(...actual.map((value, index) => Math.abs(value - expected[index]!)));
}

const quaternionOf = ([x, y, z, w]: readonly number[]) => new Quaternion(x, y, z, w);
const vectorOf = ([x, y, z]: readonly number[]) => new Vector3(x, y, z);

function wrapStepSampleAtTrackTime(track: CaseTrack): { rotation: number[]; translation: number[] } {
  const lastRotation = quaternionOf(track.rotations.at(-1)!), firstRotation = quaternionOf(track.rotations[0]!);
  const rotation = blendNativeRotationToRef(lastRotation, nativeWrapRotationTarget(lastRotation, firstRotation), 1, new Quaternion());
  const lastTranslation = vectorOf(track.translations.at(-1)!), translation = Vector3.Lerp(lastTranslation, vectorOf(track.translations[0]!), 1);
  return { rotation: rotation.asArray(), translation: translation.asArray() };
}

describe(`native track sampler (${nativeTrackSamplerSource})`, () => {
  it("replays the 48 client sampler results below TrackTime through the playback, and checks the 6 TrackTime rows against the wrap-step blend Blend(last key, wrap target of key 0, 1), which the playback never samples because a loop wraps to 0 at 1.0, all within the RW-14 tolerance with the rotation sign", () => {
    expect(caseTracks.cases).toHaveLength(54);
    const tracks = new Map(caseTracks.tracks.map(track => [track.key, track]));
    const failures: string[] = [];
    for (const samplerCase of caseTracks.cases) {
      const track = tracks.get(samplerCase.track)!;
      if (samplerCase.time === track.trackTime) {
        const sample = wrapStepSampleAtTrackTime(track);
        const rotationError = largestComponentError(sample.rotation, samplerCase.rotation), translationError = largestComponentError(sample.translation, samplerCase.translation);
        if (rotationError > tolerance || translationError > tolerance) failures.push(`${samplerCase.track} at TrackTime ${samplerCase.time}: ${rotationError}, ${translationError}`);
        continue;
      }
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
    expect(nativeOrderRotationDot(from!, to!)).toBe(Math.fround(0.99999988079071));
    const blended = blendNativeRotationToRef(from!, to!, .5, new Quaternion());
    expect(blended.equalsWithEpsilon(from!, 1e-9)).toBe(false);
    const client = caseTracks.cases.find(row => row.track === track.key && row.time === 50.5)!;
    expect(largestComponentError(blended.asArray(), client.rotation)).toBeLessThanOrEqual(tolerance);
  });

  it("holds key i when the float32 dot is above the hold threshold, as at Solina_brother Wait track 0 time 0.25", () => {
    const track = caseTracks.tracks.find(row => row.key === "LineageMonsters3.Solina_brother_anim / Wait / 0")!;
    const [from, to] = [track.rotations[0]!, track.rotations[1]!].map(([x, y, z, w]) => new Quaternion(x, y, z, w));
    expect(nativeOrderRotationDot(from!, to!)).toBeGreaterThan(Math.fround(0.99999988079071));
    expect(blendNativeRotationToRef(from!, to!, .25, new Quaternion()).asArray()).toEqual(from!.asArray());
  });

  it("ends a one-shot clip at position 1 - 1/numFrames, the last key, and completes there, counting from the tween 0 start at F(0.001) (RW-17b q3)", () => {
    const track = caseTracks.tracks.find(row => row.key === "improved_model_npc_01.a_traderB_MHuman_anim / death / 3")!;
    withCaseTrack(track, "once", (playback, target) => {
      const durationSeconds = track.numFrames / track.rate, startSeconds = Math.fround(.001) * durationSeconds;
      playback.play(); playback.advance((track.numFrames - 1) / track.rate - startSeconds - .5 / track.rate);
      expect(playback.completed).toBe(false);
      playback.advance(1);
      expect(playback.completed).toBe(true);
      expect(playback.elapsedSeconds).toBe(Math.fround(1 - 1 / track.numFrames) * durationSeconds);
      expect(target.rotationQuaternion.asArray()).toEqual(track.rotations.at(-1));
      expect(target.position.asArray()).toEqual(track.translations.at(-1));
    });
  });

  it("ends a one-shot clip exactly on its last key on the served glTF float32 seconds grid, where 55 frames at rate 12 put (N - 1) / N of the duration below the last key in double", () => {
    const deathTrack = caseTracks.tracks.find(row => row.key === "improved_model_npc_01.a_traderB_MHuman_anim / death / 3")!;
    const heldLastPairKeyCount = 55, firstKept = deathTrack.rotations.length - heldLastPairKeyCount;
    const track: CaseTrack = { ...deathTrack, numFrames: heldLastPairKeyCount, rate: 12, keyTimes: Array.from({ length: heldLastPairKeyCount }, (_, index) => index),
      rotations: deathTrack.rotations.slice(firstKept), translations: deathTrack.translations.slice(firstKept) };
    const [beforeLast, last] = track.rotations.slice(-2).map(([x, y, z, w]) => new Quaternion(x, y, z, w));
    expect(nativeOrderRotationDot(beforeLast!, last!)).toBeGreaterThan(Math.fround(0.99999988079071));
    expect(track.numFrames / track.rate * (track.numFrames - 1) / track.numFrames * 60).toBeLessThan(Math.fround((track.numFrames - 1) / track.rate) * 60);
    withCaseTrack(track, "once", (playback, target) => {
      playback.play(); playback.advance(track.numFrames / track.rate);
      expect(playback.completed).toBe(true);
      expect(target.rotationQuaternion.asArray()).toEqual(track.rotations.at(-1));
      expect(target.position.asArray()).toEqual(track.translations.at(-1));
    }, true);
  });
});
