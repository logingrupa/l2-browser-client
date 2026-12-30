import { describe, expect, it } from "vitest";
import { boundAliasStatuses } from "../../src/assets/native/nativeAnimationAliases";
import { pickNpcWithDistinctMeleeAttackClips, type MeleeAttackPickProfile } from "../browser/support/distinctMeleeAttackNpc";
import type { ServedClipReference } from "../browser/support/servedNpcFamilyKeys";

const boundStatuses: ReadonlySet<string> = new Set(boundAliasStatuses);
const bound = (key: string, name: string): ServedClipReference => ({ key, status: "exact", matchingExportedClips: [{ name }] });
const servedProfile = (npcId: number, references: readonly ServedClipReference[]): MeleeAttackPickProfile =>
  ({ npcId, animationFamilyClips: { clipResolution: { references } } });
const swordSlots = (weaponType: number, clips: readonly [string, string, string]) =>
  clips.map((clip, slot) => bound(`Atk0${slot + 1}AnimName[${weaponType}]`, clip));

describe("NPC pick rule of the picker attack step", () => {
  it("skips an NPC whose three served attack clips are one clip and picks the 20301-like row with atk01, atk02, atk01", () => {
    const sameClip = servedProfile(20001, swordSlots(0, ["atk01", "atk01", "atk01"]));
    const unbound = servedProfile(20100, [...swordSlots(0, ["atk01", "atk02", "atk03"]).slice(0, 2),
      { key: "Atk03AnimName[0]", status: "missing-clip", matchingExportedClips: [] }]);
    const withoutFamilies: MeleeAttackPickProfile = { npcId: 20200 };
    const distinct = servedProfile(20301, [...swordSlots(0, ["atk01", "atk01", "atk01"]), ...swordSlots(1, ["atk01", "atk02", "atk01"])]);
    const picked = pickNpcWithDistinctMeleeAttackClips([sameClip, unbound, withoutFamilies, distinct], [0, 1], boundStatuses);
    expect(picked).toEqual({ profile: distinct, weaponType: 1, drawnClips: ["atk01", "atk02", "atk01"] });
  });

  it("finds no NPC when every served row repeats one clip or leaves a slot unbound", () => {
    expect(pickNpcWithDistinctMeleeAttackClips([servedProfile(30001, swordSlots(0, ["atk01_Hand", "atk01_Hand", "atk01_Hand"]))], [0, 1], boundStatuses))
      .toBeNull();
  });
});
