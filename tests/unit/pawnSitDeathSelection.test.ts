import { describe, expect, it } from "vitest";
import type { NativeAnimationFamilyClips, NativeFamilyClipRead } from "../../src/assets/native/nativeAnimationFamilyClips";
import { animationFamilyKeyAbsentReason, animationFamilySectionMissingReason } from "../../src/assets/native/npcAnimationFamilyGapNames";
import {
  deathAnimationFieldAtWaitType, fakeDeathWaitType, selectCurrentWaitAnimation, sittingWaitType, standingWaitType,
} from "../../src/assets/native/pawnLocomotionAnimationSelection";

const rw3SitDeathCitation = "rea-deliveries/20261229-sit-death-rw3 q1.json f388d0c2 RW3-1";
const handWeaponType = { status: "resolved", weaponType: 0 } as const;

function familiesReading(sitDeathRead: NativeFamilyClipRead): NativeAnimationFamilyClips {
  const reads: Readonly<Record<string, NativeFamilyClipRead>> = {
    "DeathAnimName[0]": { status: "bound", clip: "death" }, "DeathWaitAnimName[0]": { status: "bound", clip: "deathwait" },
    "SitDeathAnimName[0]": sitDeathRead,
    "SitDeathWaitAnimName[0]": sitDeathRead.status === "bound" ? { status: "bound", clip: "deathotherwait" } : sitDeathRead,
  };
  return { weaponTypes: () => [0], weaponTypeName: () => "WT_HAND", clipOfKey: key => reads[key] ?? { status: "none" },
    servesFamily: () => false };
}

const deadWaitAt = (families: NativeAnimationFamilyClips, waitType: typeof sittingWaitType | typeof standingWaitType | typeof fakeDeathWaitType) =>
  selectCurrentWaitAnimation(handWeaponType, families, { combatStance: false, waitType, dead: waitType !== fakeDeathWaitType });

describe(`GetDeathAnimName and GetDeathWaitAnimName at WaitType 0 (${rw3SitDeathCitation})`, () => {
  it("dies and waits on the sit death rows of a pawn that names them, only at WaitType 0", () => {
    const rangeGolem = familiesReading({ status: "bound", clip: "deathother" });
    expect(deathAnimationFieldAtWaitType(rangeGolem, 0, sittingWaitType)).toBe("SitDeathAnimName");
    expect(deathAnimationFieldAtWaitType(rangeGolem, 0, standingWaitType)).toBe("DeathAnimName");
    expect(deadWaitAt(rangeGolem, sittingWaitType)).toEqual({ status: "play", key: "SitDeathWaitAnimName[0]", clip: "deathotherwait" });
    expect(deadWaitAt(rangeGolem, standingWaitType)).toEqual({ status: "play", key: "DeathWaitAnimName[0]", clip: "deathwait" });
    expect(deadWaitAt(rangeGolem, fakeDeathWaitType)).toEqual({ status: "play", key: "DeathWaitAnimName[0]", clip: "deathwait" });
  });

  it("dies sitting on Death[w] when the NPC class serves no sit death row, as every class but range_golem reads None", () => {
    for (const familyGapReason of [animationFamilyKeyAbsentReason, animationFamilySectionMissingReason]) {
      const npcWithoutSitDeathRow = familiesReading({ status: "unbound", referenceStatus: familyGapReason });
      expect(deathAnimationFieldAtWaitType(npcWithoutSitDeathRow, 0, sittingWaitType)).toBe("DeathAnimName");
      expect(deadWaitAt(npcWithoutSitDeathRow, sittingWaitType)).toEqual({ status: "play", key: "DeathWaitAnimName[0]", clip: "deathwait" });
    }
    expect(deathAnimationFieldAtWaitType(familiesReading({ status: "none" }), 0, sittingWaitType)).toBe("DeathAnimName");
  });

  it("keeps a named sit death row whose clip is missing, so its play fails as PlayAnim does on an unloaded name", () => {
    const namedWithoutClip = familiesReading({ status: "unbound", referenceStatus: "missing-clip" });
    expect(deathAnimationFieldAtWaitType(namedWithoutClip, 0, sittingWaitType)).toBe("SitDeathAnimName");
    expect(deadWaitAt(namedWithoutClip, sittingWaitType)).toEqual({ status: "gap", reason: "wait-anim-clip-unresolved:SitDeathWaitAnimName[0]:missing-clip" });
  });
});
