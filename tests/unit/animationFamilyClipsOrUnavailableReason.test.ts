import { describe, expect, it } from "vitest";
import { animationFamilyClipsOrUnavailableReason, type NativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";

const readableFamilies: NativeAnimationFamilyClips = {
  weaponTypes: () => [],
  weaponTypeName: () => null,
  clipOfKey: () => ({ status: "none" }),
  servesFamily: () => false,
};

describe("animationFamilyClipsOrUnavailableReason", () => {
  it("names the families-unavailable reason under the caller's prefix when the families read failed", () => {
    expect(animationFamilyClipsOrUnavailableReason(() => "no file", "melee-attack")()).toBe("melee-attack-families-unavailable:no file");
    expect(animationFamilyClipsOrUnavailableReason(() => "no file", "skill-anim")()).toBe("skill-anim-families-unavailable:no file");
  });

  it("passes readable families through unchanged", () => {
    expect(animationFamilyClipsOrUnavailableReason(() => readableFamilies, "run-anim")()).toBe(readableFamilies);
  });
});
