import { describe, expect, it, vi } from "vitest";
import { wireSkillCastAnimation, type SkillCastAnimationContext } from "../../src/animation/skillCastAnimationWiring";
import { readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import type { WeaponHandnessRead } from "../../src/assets/native/weapongrpHandness";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";

const localPlayerId = "local-player";
const servedItem7826Handness: WeaponHandnessRead = { status: "listed", record: { tag: 0, handness: 1 } };
const powerStrikeCast: WorldEvent = { type: "skill-cast", casterId: localPlayerId, skillId: 3, level: 1, hitTimeMilliseconds: 1080, targetId: "native-musveren" };

async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

function wireWith(equipment: WorldEntity["equipment"], token = "S", patch: Partial<SkillCastAnimationContext> = {}) {
  const listeners: ((event: WorldEvent) => void)[] = [];
  const playClip = vi.fn((_entityId: string, _clip: string): string | null => null);
  const wiring = wireSkillCastAnimation({
    adapter: { subscribe: listener => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } },
    casterId: localPlayerId,
    readCasterFamilies: () => readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument())),
    casterEquipment: () => equipment,
    animationTokenOfSkill: () => Promise.resolve({ status: "resolved", value: token }),
    handnessOfItem: () => Promise.resolve(servedItem7826Handness),
    playClip,
    ...patch,
  });
  const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
  return { wiring, playClip, emit, listeners };
}

describe("skill cast animation wiring", () => {
  it("plays the selected SpAtk01 clip once on the local caster for a Power Strike cast with a handness 1 weapon", async () => {
    const { wiring, playClip, emit } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    expect(playClip).toHaveBeenCalledOnce();
    expect(playClip).toHaveBeenCalledWith(localPlayerId, "SpAtk01_1HS_MFighter");
    expect(wiring.inspection()).toEqual({ casts: 1, played: 1, skill: "3:1", token: "S",
      selection: { status: "selected", clip: "SpAtk01_1HS_MFighter", key: "SpAtk01AnimName[1]", weaponType: "WT_1HS", sliceCount: 1 } });
  });

  it("plays nothing bare-handed and records the WT_HAND gap", async () => {
    const { wiring, playClip, emit } = wireWith(undefined);
    emit(powerStrikeCast);
    await settle();
    expect(playClip).not.toHaveBeenCalled();
    expect(wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-family-value-none:SpAtk01AnimName[0]" });
  });

  it("plays nothing for an undecoded token and ignores casts by another caster", async () => {
    const { wiring, playClip, emit } = wireWith({ "body-part:7": 7826 }, "f");
    emit({ ...powerStrikeCast, casterId: "native-musveren" } as WorldEvent);
    emit(powerStrikeCast);
    await settle();
    expect(playClip).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, token: "f", selection: { status: "gap", reason: "skill-anim-token-undecoded:f" } });
  });

  it("records a play refusal and a families read failure as named gaps", async () => {
    const refused = wireWith({ "body-part:7": 7826 }, "S", { playClip: () => "The native model has not loaded yet." });
    refused.emit(powerStrikeCast);
    await settle();
    expect(refused.wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-play-refused:The native model has not loaded yet." });
    const unreadable = wireWith({ "body-part:7": 7826 }, "S", { readCasterFamilies: () => { throw new Error("no families"); } });
    unreadable.emit(powerStrikeCast);
    await settle();
    expect(unreadable.playClip).not.toHaveBeenCalled();
    expect(unreadable.wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-families-unavailable:no families" });
  });

  it("stops listening on release", async () => {
    const { wiring, playClip, emit, listeners } = wireWith({ "body-part:7": 7826 });
    wiring.release();
    emit(powerStrikeCast);
    await settle();
    expect(listeners).toHaveLength(0);
    expect(playClip).not.toHaveBeenCalled();
  });
});
