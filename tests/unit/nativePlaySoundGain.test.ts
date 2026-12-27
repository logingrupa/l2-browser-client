import { describe, expect, it } from "vitest";
import { nativeAudioSubsystemSoundVolume } from "../../src/audio/nativeAudioSubsystemSoundVolume";
import {
  detachedNativePlaySoundGain, nativePlaySoundAttenuation, nativePlaySoundBase, nativePlaySoundGain, playSoundVolumeArgument,
} from "../../src/audio/nativePlaySoundGain";
import { servedPowerStrikeRadiusUnits, servedPowerStrikeVolumeByte } from "./support/servedPowerStrikeSkillSoundRowFixture";
import { fs3Fixture } from "../fixtures/audio/footstepNotifyFs3Fixture";
import { servedFootstepVolume } from "../fixtures/footstepNotifyFixture";
import { liveCaptureCitation, liveCaptureManifestPrefix, liveCaptures } from "../fixtures/liveCaptures20261227Fixture";

const optionIniSoundVolume = Math.fround(0.2);
const powerStrikeBase = servedPowerStrikeVolumeByte / 255 * optionIniSoundVolume;
const pc3OpenAlPinDigits = 7;
const reaQ7GainCurve = [
  { distance: 0, relative: 1.0 },
  { distance: 40, relative: 0.98 },
  { distance: 100, relative: 0.5428571428571428 },
  { distance: 400, relative: 0.14545454545454548 },
  { distance: 1000, relative: 0.038461538461538464 },
  { distance: 1999, relative: 1.961745953898754e-05 },
  { distance: 2000, relative: 0.0 },
] as const;

describe("native PlaySound gain", () => {
  it("uses the Option.ini SoundVolume 0.2 the audio subsystem reads at Init", () => {
    expect(nativeAudioSubsystemSoundVolume.value).toBe(optionIniSoundVolume);
    expect(nativePlaySoundBase(servedPowerStrikeVolumeByte)).toBeCloseTo(powerStrikeBase, 12);
  });

  it.each(reaQ7GainCurve)("matches the REA Q7 gainCurve fixture for volume 250 and radius 40 at $distance UU", ({ distance, relative }) => {
    const gain = nativePlaySoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, distance);
    expect(gain.linear * gain.inverse).toBeCloseTo(relative, pc3OpenAlPinDigits);
    expect(gain.gain).toBeCloseTo(relative * powerStrikeBase, pc3OpenAlPinDigits);
  });

  it("pins the PC-3 OpenAL check values for radius 40: 0.5428571 at 100 UU and 0 at 2000 UU", () => {
    const at100Units = nativePlaySoundGain(255, servedPowerStrikeRadiusUnits, 100);
    expect(at100Units.linear * at100Units.inverse).toBeCloseTo(0.5428571, pc3OpenAlPinDigits);
    expect(nativePlaySoundGain(255, servedPowerStrikeRadiusUnits, 2000).gain).toBe(0);
  });

  it("takes the OpenAL reference as f32(max(r, 1) x 0.03999999910593033) and the listener distance as dUU x 0.04", () => {
    const radius40 = nativePlaySoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, 400);
    expect(radius40.referenceDistanceOpenAlUnits).toBe(Math.fround(40 * 0.03999999910593033));
    expect(radius40.inverse).toBe(radius40.referenceDistanceOpenAlUnits / (radius40.referenceDistanceOpenAlUnits + .5 * (400 * .04 - radius40.referenceDistanceOpenAlUnits)));
    expect(nativePlaySoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, 39).inverse).toBe(1);
  });

  it("takes the reference distance as at least 1 and clamps the volume term to 1", () => {
    expect(nativePlaySoundGain(255 * 10, 0.5, 0)).toMatchObject({ referenceDistanceOpenAlUnits: Math.fround(0.03999999910593033), base: 1, linear: 1, inverse: 1 });
  });

  it("uses 10 UU for the linear term of a radius 0 sound and the minimum OpenAL reference", () => {
    const zeroRadius = nativePlaySoundGain(servedPowerStrikeVolumeByte, 0, 100);
    expect(zeroRadius).toMatchObject({ outerRadiusUnits: 500, linear: 400 / 500, referenceDistanceOpenAlUnits: Math.fround(0.03999999910593033) });
    expect(nativePlaySoundGain(servedPowerStrikeVolumeByte, 0, 500).gain).toBe(0);
  });

  it("follows the ambient radius multiplier and is silent beyond it", () => {
    expect(nativePlaySoundGain(250, 120, 1250, 50).gain).toBeCloseTo(powerStrikeBase * (4750 / 6000) * (120 / (120 + .5 * 1130)), pc3OpenAlPinDigits);
    expect(nativePlaySoundGain(250, 120, 6001, 50).gain).toBe(0);
  });

  it("keeps the volume term without a listener and refuses unusable inputs", () => {
    expect(nativePlaySoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, null)).toMatchObject({ distanceUnits: null, linear: 1, inverse: 1 });
    expect(() => nativePlaySoundGain(250, -1, 0)).toThrow(RangeError);
    expect(() => nativePlaySoundGain(250, Number.NaN, 0)).toThrow(RangeError);
    expect(() => nativePlaySoundGain(250, 40, Number.NaN)).toThrow(RangeError);
    expect(() => nativePlaySoundGain(250, 40, 0, 0)).toThrow(RangeError);
  });

  it("keeps the linear term of a detached voice and follows only the inverse term", () => {
    const attached = nativePlaySoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, 100);
    const detached = detachedNativePlaySoundGain(attached, 400);
    expect(detached).toMatchObject({ linear: attached.linear, distanceUnits: 400 });
    expect(detached.inverse).toBeCloseTo(40 / (40 + .5 * 360), pc3OpenAlPinDigits);
    expect(detached.gain).toBeCloseTo(powerStrikeBase * attached.linear * detached.inverse, 12);
  });

  describe("FS-3 q8 rows from verified code, confirmed live in the offline viewer (fs3-q8)", () => {
    const pinned = fs3Fixture.playSoundAttenuation;

    it("pins the ALAudio, DefOpenAL32 and FS-3 answer hashes and the model constants", () => {
      for (const pin of [pinned.alAudioSha256.slice(0, 8), pinned.defOpenAl32Sha256.slice(0, 8), pinned.startGain, pinned.updateGain, pinned.openAlDistanceModel,
        fs3Fixture.answers[pinned.answer]!.slice(0, 8)]) {
        expect(nativePlaySoundAttenuation.source).toContain(pin);
      }
      expect(nativePlaySoundAttenuation).toMatchObject({ openAlUnitsPerUnrealUnitAtReference: pinned.openAlUnitsPerUnrealUnit.value,
        outerRadiusMultiplier: pinned.radiusMultiplier.value, rolloff: pinned.rolloff, maximumDistanceOpenAlUnits: pinned.maximumDistance.value });
      const gain = nativePlaySoundGain(servedFootstepVolume, pinned.radius, 0);
      expect(gain.outerRadiusUnits).toBe(pinned.linearCutoffUnits);
      expect(gain.referenceDistanceOpenAlUnits).toBeCloseTo(pinned.referenceDistanceOpenAlUnits, 6);
    });

    it.each(pinned.calculated)("reproduces $distanceUU UU: direct AL gain $directALGain, inverse $inverseFactor, combined $combinedRelative", row => {
      const gain = nativePlaySoundGain(servedFootstepVolume, pinned.radius, row.distanceUU);
      expect(gain.linear).toBeCloseTo(row.directALGain, 12);
      expect(gain.inverse).toBeCloseTo(row.inverseFactor, pc3OpenAlPinDigits);
      expect(gain.gain / gain.base).toBeCloseTo(row.combinedRelative, pc3OpenAlPinDigits);
    });

    it.each(liveCaptures.playSoundGain.rows)("gives the live start gain at $playerDistance UU from the player and the live update gain at $cameraDistance UU from the camera",
      row => {
        const live = liveCaptures.playSoundGain;
        const atPlayer = nativePlaySoundGain(live.volumeByte, live.radius, row.playerDistance);
        const atCamera = nativePlaySoundGain(live.volumeByte, live.radius, row.cameraDistance);
        expect(Math.abs(atPlayer.base * atPlayer.linear - row.startGain)).toBeLessThan(live.maxError * 10);
        expect(Math.abs(atCamera.base * atCamera.linear - row.updateGain)).toBeLessThan(live.maxError * 10);
        expect(atPlayer.outerRadiusUnits).toBe(live.silentAtUnits);
        expect(atPlayer.referenceDistanceOpenAlUnits).toBeCloseTo(live.referenceDistanceOpenAlUnits, 6);
        expect(nativePlaySoundAttenuation.rolloff).toBe(live.rolloff);
      });

    it("cites the live fs3-q8 capture in the attenuation source", () => {
      for (const pin of [liveCaptureCitation(liveCaptures.playSoundGain), liveCaptureManifestPrefix, liveCaptures.limit]) {
        expect(nativePlaySoundAttenuation.source).toContain(pin);
      }
    });

    it("clamps the OpenAL distance at AL_MAX_DISTANCE 1000000", () => {
      const pastMaximum = pinned.maximumDistance.value / nativePlaySoundAttenuation.openAlUnitsPerUnrealUnit * 2;
      const gain = nativePlaySoundGain(servedFootstepVolume, pinned.radius, pastMaximum, pastMaximum);
      const reference = gain.referenceDistanceOpenAlUnits;
      expect(gain.inverse).toBe(reference / (reference + pinned.rolloff * (pinned.maximumDistance.value - reference)));
    });
  });

  it("passes the PlaySound volume argument as the float32 Volume/255", () => {
    expect(playSoundVolumeArgument(servedPowerStrikeVolumeByte)).toBe(Math.fround(servedPowerStrikeVolumeByte / 255));
    expect(playSoundVolumeArgument(250)).toBe(Math.fround(0.98039216));
  });
});
