import { describe, expect, it } from "vitest";
import { nativeAudioSubsystemSoundVolume } from "../../src/audio/nativeAudioSubsystemSoundVolume";
import { detachedNativePlaySoundGain, nativePlaySoundBase, nativePlaySoundGain } from "../../src/audio/nativePlaySoundGain";
import { servedPowerStrikeRadiusUnits, servedPowerStrikeVolumeByte } from "./support/servedPowerStrikeSkillSoundRowFixture";

const optionIniSoundVolume = Math.fround(0.2);
const powerStrikeBase = servedPowerStrikeVolumeByte / 255 * optionIniSoundVolume;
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
    expect(gain.linear * gain.inverse).toBeCloseTo(relative, 12);
    expect(gain.gain).toBeCloseTo(relative * powerStrikeBase, 12);
  });

  it("takes the reference distance as at least 1 and clamps the volume term to 1", () => {
    expect(nativePlaySoundGain(255 * 10, 0.5, 0)).toMatchObject({ referenceDistance: 1, base: 1, linear: 1, inverse: 1 });
  });

  it("follows the ambient radius multiplier and is silent beyond it", () => {
    expect(nativePlaySoundGain(250, 120, 1250, 50).gain).toBeCloseTo(powerStrikeBase * (4750 / 6000) * (120 / (120 + .5 * 1130)), 12);
    expect(nativePlaySoundGain(250, 120, 6001, 50).gain).toBe(0);
  });

  it("keeps the volume term without a listener and refuses unusable inputs", () => {
    expect(nativePlaySoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, null)).toMatchObject({ distanceUnits: null, linear: 1, inverse: 1 });
    expect(() => nativePlaySoundGain(250, 0, 0)).toThrow(RangeError);
    expect(() => nativePlaySoundGain(250, 40, Number.NaN)).toThrow(RangeError);
    expect(() => nativePlaySoundGain(250, 40, 0, 0)).toThrow(RangeError);
  });

  it("keeps the linear term of a detached voice and follows only the inverse term", () => {
    const attached = nativePlaySoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, 100);
    const detached = detachedNativePlaySoundGain(attached, 400);
    expect(detached).toMatchObject({ linear: attached.linear, distanceUnits: 400 });
    expect(detached.inverse).toBeCloseTo(40 / (40 + .5 * 360), 12);
    expect(detached.gain).toBeCloseTo(powerStrikeBase * attached.linear * detached.inverse, 12);
  });
});
