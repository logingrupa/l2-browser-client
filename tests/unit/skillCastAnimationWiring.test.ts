import { describe, expect, it, vi } from "vitest";
import { wireSkillCastAnimation, type SkillCastAnimationContext } from "../../src/animation/skillCastAnimationWiring";
import type { SkillAnimationTokenRead } from "../../src/assets/native/skillgrpCastColumns";
import type { WeaponHandnessRead } from "../../src/assets/native/weapongrpHandness";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterPackageId } from "./support/nativeAnimationFamiliesFixture";

const localPlayerId = "local-player";
const servedItem7826Handness: WeaponHandnessRead = { status: "listed", record: { tag: 0, handness: 1 } };
const powerStrikeCast: WorldEvent = { type: "skill-cast", casterId: localPlayerId, skillId: 3, level: 1, hitTimeMilliseconds: 1080, targetId: "native-musveren" };
const servedPowerStrikeSelection = { status: "selected", clip: "SpAtk01_1HS_MFighter", key: "SpAtk01AnimName[1]", weaponTypeName: "WT_1HS",
  playbackRateGap: "skill-anim-rate-unported:MagicSpeed" };

async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

function deferredToken() {
  let resolve: (read: SkillAnimationTokenRead) => void = () => undefined;
  const promise = new Promise<SkillAnimationTokenRead>(settleToken => { resolve = settleToken; });
  return { promise, resolve };
}

function wireWith(equipment: WorldEntity["equipment"], token = "S", patch: Partial<SkillCastAnimationContext> = {}) {
  const listeners: ((event: WorldEvent) => void)[] = [];
  const play = vi.fn((_entityId: string, _clip: string): string | null => null);
  const wiring = wireSkillCastAnimation({
    adapter: { subscribe: listener => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } },
    casterId: localPlayerId,
    casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()),
    casterEquipment: () => equipment,
    tables: { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token }), handnessOfItem: () => Promise.resolve(servedItem7826Handness) },
    clips: { play },
    ...patch,
  });
  const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
  return { wiring, play, emit, listeners };
}

describe("skill cast animation wiring", () => {
  it("plays the selected SpAtk01 clip once on the local caster for a Power Strike cast with a handness 1 weapon", async () => {
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    expect(play).toHaveBeenCalledOnce();
    expect(play).toHaveBeenCalledWith(localPlayerId, "SpAtk01_1HS_MFighter");
    expect(wiring.inspection()).toEqual({ casts: 1, played: 1, skill: "3:1", token: "S", selection: servedPowerStrikeSelection });
  });

  it("plays nothing bare-handed and records the WT_HAND gap", async () => {
    const { wiring, play, emit } = wireWith(undefined);
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-family-value-none:SpAtk01AnimName[0]" });
  });

  it("plays nothing for an undecoded token and ignores casts by another caster", async () => {
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 }, "f");
    emit({ ...powerStrikeCast, casterId: "native-musveren" } as WorldEvent);
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, token: "f", selection: { status: "gap", reason: "skill-anim-token-undecoded:f" } });
  });

  it("records a play refusal and a caster package without animation families as named gaps", async () => {
    const refused = wireWith({ "body-part:7": 7826 }, "S", { clips: { play: () => "The native model has not loaded yet." } });
    refused.emit(powerStrikeCast);
    await settle();
    expect(refused.wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-play-refused:The native model has not loaded yet." });
    const packageWithoutFamilies: AssetPackage = { manifest: { id: servedMFighterPackageId } as AssetPackage["manifest"], files: new Map() };
    const unreadable = wireWith({ "body-part:7": 7826 }, "S", { casterPackage: packageWithoutFamilies });
    unreadable.emit(powerStrikeCast);
    await settle();
    expect(unreadable.play).not.toHaveBeenCalled();
    expect(unreadable.wiring.inspection().selection).toEqual({ status: "gap",
      reason: `skill-anim-families-unavailable:Native package ${servedMFighterPackageId} has no animation-families.json.` });
  });

  it("names a rejected table read as a read failure without playing", async () => {
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 }, "S", { tables: {
      animationTokenOfSkill: () => Promise.reject(new Error("skillgrp fetch failed")), handnessOfItem: () => Promise.resolve(servedItem7826Handness) } });
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, token: null, selection: { status: "gap", reason: "skill-anim-read-failed:skillgrp fetch failed" } });
  });

  it("plays only the latest cast when an earlier selection settles after it", async () => {
    const tokens = [deferredToken(), deferredToken()];
    let tokenReads = 0;
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 }, "S", { tables: {
      animationTokenOfSkill: () => tokens[tokenReads++]!.promise, handnessOfItem: () => Promise.resolve(servedItem7826Handness) } });
    emit(powerStrikeCast);
    emit({ ...powerStrikeCast, level: 2 } as WorldEvent);
    tokens[1]!.resolve({ status: "resolved", token: "S" });
    await settle();
    tokens[0]!.resolve({ status: "resolved", token: "S" });
    await settle();
    expect(play).toHaveBeenCalledOnce();
    expect(wiring.inspection()).toMatchObject({ casts: 2, played: 1, skill: "3:2" });
  });

  it("plays nothing when released while a selection is pending", async () => {
    const token = deferredToken();
    const { play, emit, wiring } = wireWith({ "body-part:7": 7826 }, "S", { tables: {
      animationTokenOfSkill: () => token.promise, handnessOfItem: () => Promise.resolve(servedItem7826Handness) } });
    emit(powerStrikeCast);
    wiring.release();
    token.resolve({ status: "resolved", token: "S" });
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, selection: null });
  });

  it("stops listening on release", async () => {
    const { wiring, play, emit, listeners } = wireWith({ "body-part:7": 7826 });
    wiring.release();
    emit(powerStrikeCast);
    await settle();
    expect(listeners).toHaveLength(0);
    expect(play).not.toHaveBeenCalled();
  });
});
