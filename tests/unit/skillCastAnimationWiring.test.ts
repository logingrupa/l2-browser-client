import { describe, expect, it, vi } from "vitest";
import type { ActorClipListing, ActorClipPlayRequest } from "../../src/animation/actorClipPlayback";
import { wireSkillCastAnimation, type SkillCastAnimationContext, type SkillCastStageEvent } from "../../src/animation/skillCastAnimationWiring";
import type { SkillCastClipClock } from "../../src/animation/skillCastSchedule";
import type { SkillAnimationTokenRead } from "../../src/assets/native/skillgrpCastColumns";
import type { WeaponHandnessRead } from "../../src/assets/native/weapongrpHandness";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterPackageId } from "./support/nativeAnimationFamiliesFixture";
import { servedAttackShot167Record, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";

const localPlayerId = "local-player";
const servedItem7826Handness: WeaponHandnessRead = { status: "listed", record: { tag: 0, handness: 1 } };
const powerStrikeCast: WorldEvent = { type: "skill-cast", casterId: localPlayerId, skillId: 3, level: 1, hitTimeMilliseconds: 1080, targetId: "native-musveren" };
const casterListing: ActorClipListing = { clips: [servedSpecialAttackClip(), { name: "Wait_1HS_MFighter", durationSeconds: 1, events: [] }], eventsWithoutClip: [] };
const liveCapturePlayAnimRate = 1.0492424965;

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
  const play = vi.fn((_entityId: string, _clip: string, _request?: ActorClipPlayRequest): string | null => null);
  let clock: SkillCastClipClock | null = null;
  const wiring = wireSkillCastAnimation({
    adapter: { subscribe: listener => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } },
    casterId: localPlayerId,
    casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()),
    casterEquipment: () => equipment,
    casterClock: () => clock,
    tables: { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token }), handnessOfItem: () => Promise.resolve(servedItem7826Handness) },
    clips: { play, actorClipListing: () => casterListing },
    ...patch,
  });
  const stages: SkillCastStageEvent[] = [];
  wiring.subscribeStages(stage => stages.push(stage));
  const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
  const showClip = (elapsedSeconds: number, completed = false) => { clock = { clip: "SpAtk01_1HS_MFighter", elapsedSeconds, completed }; wiring.update(); };
  return { wiring, play, emit, listeners, stages, showClip };
}

describe("skill cast animation wiring", () => {
  it("plays SpAtk01_1HS_MFighter at MagicSpeed after the 0.2 s first-slice tween, followed by the looped wait_1HS_MFighter at tween 0.2", async () => {
    const { wiring, play, emit, stages } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    expect(play).toHaveBeenCalledOnce();
    const [casterId, clip, request] = play.mock.calls[0]!;
    expect([casterId, clip]).toEqual([localPlayerId, "SpAtk01_1HS_MFighter"]);
    expect(Math.fround(request!.rate)).toBe(Math.fround(liveCapturePlayAnimRate));
    expect(request).toMatchObject({ tweenSeconds: Math.fround(.2), followedBy: { clip: "Wait_1HS_MFighter", rate: 1, tweenSeconds: Math.fround(.2) } });
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 1, skill: "3:1", token: "S",
      selection: { status: "selected", clip: "SpAtk01_1HS_MFighter", postWait: { status: "selected", clip: "Wait_1HS_MFighter" } },
      schedule: { status: "scheduled", channel: 0, loop: false, transitions: [{ kind: "init", atSeconds: 0 }] } });
    expect(wiring.inspection().selection).not.toHaveProperty("playbackRateGap");
    expect(stages.map(stage => [stage.cast, stage.transition.kind])).toEqual([[1, "init"]]);
  });

  it("emits the shot stage on the update in which the caster clip crosses the AttackShot, then ends at AniDues", async () => {
    const { wiring, emit, stages, showClip } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds - .01);
    expect(stages.map(stage => stage.transition.kind)).toEqual(["init"]);
    showClip(servedAttackShot167Record.timeSeconds);
    expect(stages.map(stage => stage.transition.kind)).toEqual(["init", "shot"]);
    expect(stages[1]!.transition).toMatchObject({ trigger: "attack-shot-notify", pending: 2 });
    showClip(47 / 30, true);
    expect(stages.map(stage => stage.transition.kind)).toEqual(["init", "shot", "ended"]);
    expect(wiring.inspection().schedule).toMatchObject({ transitions: [{ kind: "init" }, { kind: "shot" }, { kind: "ended", reason: "slice-end" }] });
  });

  it("supersedes the running cast on a new cast so only the latest cast fires its shot once", async () => {
    const { emit, stages, showClip } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    showClip(.5);
    emit({ ...powerStrikeCast, level: 2 } as WorldEvent);
    await settle();
    showClip(0);
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(servedAttackShot167Record.timeSeconds + .1);
    expect(stages.map(stage => [stage.cast, stage.transition.kind])).toEqual([[1, "init"], [1, "ended"], [2, "init"], [2, "shot"]]);
    expect(stages[1]!.transition).toEqual({ kind: "ended", atSeconds: null, reason: "superseded" });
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

  it("names an unloaded caster, a play refusal and a caster package without animation families as gaps", async () => {
    const unloaded = wireWith({ "body-part:7": 7826 }, "S", { clips: { play: () => null, actorClipListing: () => null } });
    unloaded.emit(powerStrikeCast);
    await settle();
    expect(unloaded.wiring.inspection()).toMatchObject({ played: 0, schedule: { status: "gap", reason: "skill-anim-caster-clips-unlisted" } });
    const refused = wireWith({ "body-part:7": 7826 }, "S", { clips: { play: () => "The native model was replaced.", actorClipListing: () => casterListing } });
    refused.emit(powerStrikeCast);
    await settle();
    expect(refused.wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-play-refused:The native model was replaced." });
    expect(refused.stages).toEqual([]);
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
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, selection: null, schedule: null });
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
