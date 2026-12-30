import { describe, expect, it } from "vitest";
import {
  expectedSelectionOfKey, familyKey, servesAnimationFamilyClips, type ServedClipReference, type ServedNpcProfile,
} from "../browser/support/servedNpcFamilyKeys";

const profileWithReferences = (references: readonly ServedClipReference[], gaps: readonly { family: string; reason: string }[] = []): ServedNpcProfile =>
  ({ npcId: 21622, animationFamilies: { gaps }, animationFamilyClips: { clipResolution: { references } } });

describe("expected selection of a served NPC family key", () => {
  it("names the family key of a weapon type", () => {
    expect(familyKey("DeathAnimName", 1)).toBe("DeathAnimName[1]");
  });

  it("plays the first exported clip of a bound reference", () => {
    const profile = profileWithReferences([{ key: "DeathAnimName[0]", status: "exact", matchingExportedClips: [{ name: "death" }] },
      { key: "DeathWaitAnimName[0]", status: "case-only", matchingExportedClips: [{ name: "DeathWait" }] }]);
    expect(expectedSelectionOfKey(profile, "DeathAnimName[0]")).toEqual({ kind: "play", clip: "death" });
    expect(expectedSelectionOfKey(profile, "DeathWaitAnimName[0]")).toEqual({ kind: "play", clip: "DeathWait" });
  });

  it("expects the reference status gap of an unbound reference", () => {
    const profile = profileWithReferences([{ key: "DeathStandAnimName[0]", status: "missing-clip", matchingExportedClips: [] }]);
    expect(expectedSelectionOfKey(profile, "DeathStandAnimName[0]")).toEqual({ kind: "gap", reasonSuffix: "DeathStandAnimName[0]:missing-clip" });
  });

  it("expects the family gap of a key with no reference, and keeps the current clip when the family has no gap", () => {
    const profile = profileWithReferences([], [{ family: "DeathStandAnimName", reason: "animation-family-key-absent" }]);
    expect(expectedSelectionOfKey(profile, "DeathStandAnimName[1]")).toEqual({ kind: "gap", reasonSuffix: "DeathStandAnimName[1]:animation-family-key-absent" });
    expect(expectedSelectionOfKey(profile, "DeathAnimName[1]")).toEqual({ kind: "keep-current" });
  });

  it("refuses a bound reference with no exported clip", () => {
    const profile = profileWithReferences([{ key: "DeathAnimName[0]", status: "exact", matchingExportedClips: [] }]);
    expect(() => expectedSelectionOfKey(profile, "DeathAnimName[0]")).toThrow("npc:21622 binds DeathAnimName[0] to no exported clip.");
  });

  it("tells a profile that serves family clips from one that does not, and refuses a key selection without them", () => {
    const unserved: ServedNpcProfile = { npcId: 21622 };
    expect(servesAnimationFamilyClips(profileWithReferences([]))).toBe(true);
    expect(servesAnimationFamilyClips(unserved)).toBe(false);
    expect(() => expectedSelectionOfKey(unserved, "DeathAnimName[0]")).toThrow("npc:21622 serves no animation family clips");
  });
});
