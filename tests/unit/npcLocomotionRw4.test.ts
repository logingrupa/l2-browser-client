import { describe, expect, it } from "vitest";
import { idleMeleeAttackAction } from "../../src/animation/meleeAttackAction";
import {
  createPawnLocomotionAnimation, type NpcPawnInputs, type NpcSpeedInput, type PawnLocomotionAnimation, type PawnMovementTick,
} from "../../src/animation/pawnLocomotionAnimation";
import { ordinaryGroundWaitTweenSeconds, pawnStateChangeTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import type { PawnSameAnimChannel } from "../../src/animation/pawnSameAnimCheck";
import type { NativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import type { NpcSpeedRead } from "../../src/assets/native/npcgrpNpcSpeed";
import type { WeaponAnimTypeRead } from "../../src/assets/native/skillAnimationSelection";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { foldAsciiCase } from "../../src/shared/foldAsciiCase";
import {
  autoAttackClipsRw4, gremlinMeshClipNames, gremlinNpcId, gremlinSlotsRw4, npcFamiliesKeyAbsentRw4, npcSpeedRw4, rw2NpcLiveMovementClips, traderNpcId,
  traderPlayRatesRw4, traderSlotsRw4, type NpcFamilySlotNames,
} from "../fixtures/npcLocomotionRw4Fixture";
import {
  everyRateRowAbsentAnimationRates, noneSlotName, syntheticNpcFamilyClips, type ExportedClipNameOfReference,
} from "./support/syntheticNpcAnimationFamilies";

const traderFamilies = syntheticNpcFamilyClips(traderSlotsRw4, npcFamiliesKeyAbsentRw4);
const gremlinFamilies = syntheticNpcFamilyClips(gremlinSlotsRw4, npcFamiliesKeyAbsentRw4);
const traderWithTurnFamilies = syntheticNpcFamilyClips({ ...traderSlotsRw4, TurnAnimName: ["walk_hand", "walk_hand", "walk_hand"] }, ["DeathStandAnimName"]);
const servedMoveMultiplier = 1;
const yawOverOneUnitPerMillisecond = 2 * .1 * 1000 * Math.PI / 32768;
const deathWaitPastFrameZero: PawnSameAnimChannel = { clip: "deathwait_Hand", position: .5, channelRate: 1, frameCount: 2, animating: true };

interface NpcLocomotionHarness {
  readonly locomotion: PawnLocomotionAnimation;
  setWeaponType(weaponType: number): void;
}

function npcLocomotion(families: NativeAnimationFamilyClips, npcSpeed: NpcSpeedInput, npcPawn = true): NpcLocomotionHarness {
  let weaponType: WeaponAnimTypeRead = { status: "resolved", weaponType: 0 };
  const npcPawnInputs: NpcPawnInputs = { npcSpeed: () => npcSpeed };
  const locomotion = createPawnLocomotionAnimation({ families: () => families, weaponType: () => weaponType, runStart: () => npcRunsFromFirstTick,
    animationRates: everyRateRowAbsentAnimationRates, ...(npcPawn ? { npcPawn: npcPawnInputs } : {}) });
  locomotion.setServedMoveMultiplier(servedMoveMultiplier);
  return { locomotion, setWeaponType(next) { weaponType = { status: "resolved", weaponType: next }; } };
}

const servedNpcSpeedOf = (npcId: number): NpcSpeedRead => ({ status: "factor", npcSpeed: npcSpeedRw4[npcId]! });

function tickOn(clip: string | null, overrides: Partial<PawnMovementTick> & { readonly completed?: boolean } = {}): PawnMovementTick {
  const { completed = false, ...tick } = overrides;
  return { deltaSeconds: .1, yawRadians: 0, channel: { clip, rate: 1, completed, isLoadedClip: () => true }, ...tick };
}

const loop = (clip: string, rate: number, tweenSeconds: number) => ({ kind: "play", clip, pacing: { rate, tweenSeconds } });

function servedShapeFamiliesWithUppercaseReferences(liveSlots: NpcFamilySlotNames, exportedClipNames: readonly string[]): NativeAnimationFamilyClips {
  const references = Object.fromEntries(Object.entries(liveSlots).map(([family, names]) => [family, names.map(name => name === noneSlotName ? name
    : name.toUpperCase())]));
  const exportedClipOf: ExportedClipNameOfReference = reference => {
    const exported = exportedClipNames.find(name => foldAsciiCase(name) === foldAsciiCase(reference));
    if (exported === undefined) throw new Error(`${reference} matches no exported clip`);
    return exported;
  };
  return syntheticNpcFamilyClips(references, npcFamiliesKeyAbsentRw4, exportedClipOf);
}

const servedShapeFamiliesOfNpc = {
  [gremlinNpcId]: servedShapeFamiliesWithUppercaseReferences(gremlinSlotsRw4, gremlinMeshClipNames.clips),
  [traderNpcId]: servedShapeFamiliesWithUppercaseReferences(traderSlotsRw4, [...new Set(Object.values(traderSlotsRw4).flat())]
    .filter(name => name !== noneSlotName)),
};

describe("served-shape NPC families against the live rw2-npc run and walk arrays (rw2-npc.jsonl ba8c14ef rows 3 and 9)", () => {
  it.each([gremlinNpcId, traderNpcId] as const)("binds %s case-only and plays the live run and walk name of every weapon type, keeping the clip on None", npcId => {
    const live = rw2NpcLiveMovementClips[npcId];
    for (const [gait, liveNames, family] of [["run", live.run, "RunAnimName"], ["walk", live.walk, "WalkAnimName"]] as const) {
      liveNames.forEach((liveName, weaponType) => {
        const npc = npcLocomotion(servedShapeFamiliesOfNpc[npcId], servedNpcSpeedOf(npcId));
        npc.setWeaponType(weaponType);
        npc.locomotion.tickMoving({ ...tickOn(null), gait });
        const key = `${family}[${weaponType}]`;
        expect(npc.locomotion.inspection()[gait]).toEqual(liveName === noneSlotName ? { status: "keep-current", key, cause: "none-name" }
          : { status: "play", key, clip: liveName });
      });
    }
  });

  it("binds the gremlin's RUN reference to its exported run clip and the trader's slot 2 to Run_1HS", () => {
    expect(servedShapeFamiliesOfNpc[gremlinNpcId].clipOfKey("RunAnimName[0]")).toEqual({ status: "bound", clip: "run" });
    expect(servedShapeFamiliesOfNpc[traderNpcId].clipOfKey("RunAnimName[2]")).toEqual({ status: "bound", clip: "Run_1HS" });
  });
});

describe("NPC UpdateMovementAnimation after a weapon type resend, RW-4 q1 (q1.json dd3e7e79, live 30001 and 20001)", () => {
  it("re-selects the trader's wait on the next tick at tween 0.2 and its run while running at tween 0.1 and rate npc_speed", () => {
    const trader = npcLocomotion(traderFamilies, servedNpcSpeedOf(traderNpcId));
    expect(trader.locomotion.tickStationary(tickOn(null))).toEqual(loop("Wait_Hand", 1, ordinaryGroundWaitTweenSeconds));
    trader.setWeaponType(1);
    const { standingWaitSwitch, runStart, runningSwitch } = traderPlayRatesRw4;
    expect(trader.locomotion.tickStationary(tickOn("Wait_Hand"))).toEqual(loop(standingWaitSwitch.clip, standingWaitSwitch.rate, Math.fround(standingWaitSwitch.tweenSeconds)));
    trader.setWeaponType(0);
    const running = trader.locomotion.tickMoving({ ...tickOn("Wait_Hand"), gait: "run" });
    expect(running).toEqual(loop(runStart.clip, Math.fround(runStart.rate), Math.fround(runStart.tweenSeconds)));
    trader.setWeaponType(1);
    expect(trader.locomotion.tickMoving({ ...tickOn("Run_Hand"), gait: "run" }))
      .toEqual(loop(runningSwitch.clip, Math.fround(runningSwitch.rate), pawnStateChangeTweenSeconds));
    expect(pawnStateChangeTweenSeconds).toBe(Math.fround(runningSwitch.tweenSeconds));
  });

  it("keeps the clip on the same name (1HS to 2HS), on a None slot (pole) and for the gremlin, whose families serve type 0 only", () => {
    const trader = npcLocomotion(traderFamilies, servedNpcSpeedOf(traderNpcId));
    trader.setWeaponType(2);
    expect(trader.locomotion.tickStationary(tickOn("wait_1HS"))).toEqual({ kind: "keep" });
    expect(trader.locomotion.inspection().standingWait).toEqual({ status: "play", key: "WaitAnimName[2]", clip: "wait_1HS" });
    trader.setWeaponType(4);
    expect(trader.locomotion.tickStationary(tickOn("wait_1HS"))).toEqual({ kind: "keep" });
    expect(trader.locomotion.tickMoving({ ...tickOn("Wait_Hand"), gait: "run" })).toEqual({ kind: "set-rate", rate: Math.fround(1.2) });
    expect(trader.locomotion.inspection().run).toEqual({ status: "keep-current", key: "RunAnimName[4]", cause: "none-name" });
    const gremlin = npcLocomotion(gremlinFamilies, servedNpcSpeedOf(gremlinNpcId));
    gremlin.setWeaponType(1);
    expect(gremlin.locomotion.tickStationary(tickOn("Wait"))).toEqual({ kind: "keep" });
    expect(gremlin.locomotion.tickMoving({ ...tickOn("run"), gait: "walk" })).toEqual({ kind: "keep" });
  });

  it("keeps a Death clip that sets bUpdateMovementAnim, and the new type counts once it ends", () => {
    const trader = npcLocomotion(traderFamilies, servedNpcSpeedOf(traderNpcId));
    trader.locomotion.tickStationary(tickOn(null));
    trader.locomotion.die();
    expect(trader.locomotion.tickStationary(tickOn("Wait_Hand"))).toMatchObject({ kind: "play-once", clip: "Death_Hand" });
    trader.setWeaponType(1);
    expect(trader.locomotion.tickStationary(tickOn("Death_Hand"))).toEqual({ kind: "keep" });
    expect(trader.locomotion.tickStationary(tickOn("Death_Hand", { completed: true }))).toMatchObject({ kind: "play-waiting", clip: "deathwait_Hand" });
    expect(trader.locomotion.inspection().playWaiting).toEqual({ status: "play", key: "DeathWaitAnimName[1]", clip: "deathwait_Hand" });
  });
});

describe("NPC run and walk rates, npc_speed on run and walk only (RW-4 q4 d05dedde, q6 b4cd98d7; RW-2 q3)", () => {
  it("multiplies the trader's npc_speed 1.2 into run and walk and leaves wait, turn and pose transitions at +0x6b4", () => {
    const { rates } = npcLocomotion(traderFamilies, servedNpcSpeedOf(traderNpcId)).locomotion.inspection();
    expect(rates).toEqual({ run: { status: "served", rate: Math.fround(1.2) }, walk: { status: "served", rate: Math.fround(1.2) },
      wait: { status: "served", rate: 1 }, turn: { status: "served", rate: 1 }, poseTransition: { status: "served", rate: 1 } });
  });

  it.each([
    ["no npcgrp row", { status: "no-factor", cause: "npcgrp-row-absent" } as const],
    ["npc_speed 0", { status: "no-factor", cause: "npc-speed-zero" } as const],
  ])("plays no factor for %s and names no npc_speed gap", (_label, read) => {
    const { rates, namedGaps } = npcLocomotion(traderFamilies, read).locomotion.inspection();
    expect([rates.run, rates.walk]).toEqual([{ status: "served", rate: 1 }, { status: "served", rate: 1 }]);
    expect(namedGaps.map(gap => gap.name)).not.toContain("pawn-npc-speed-unserved");
  });

  it("names pawn-npc-speed-unserved only for an unserved npcgrp table, a missing npcId by its own gap, and plays the source rate", () => {
    const { rates, namedGaps } = npcLocomotion(traderFamilies, { status: "unserved", reason: "npcgrp-not-in-catalog" }).locomotion.inspection();
    expect(rates.run).toEqual({ status: "unserved", missingInputs: ["pawn-npc-speed-unserved"] });
    expect(rates.wait).toEqual({ status: "served", rate: 1 });
    expect(namedGaps.map(gap => gap.name)).toContain("pawn-npc-speed-unserved");
    const unread = npcLocomotion(traderFamilies, { status: "unread" }).locomotion.inspection();
    expect(unread.rates.run).toEqual({ status: "unserved", missingInputs: ["pawn-npc-speed-unread"] });
    expect(unread.namedGaps.map(gap => gap.name)).not.toContain("pawn-npc-speed-unserved");
    const withoutNpcId = npcLocomotion(traderFamilies, { status: "npc-id-absent" }).locomotion.inspection();
    expect([withoutNpcId.rates.run, withoutNpcId.rates.walk]).toEqual([{ status: "unserved", missingInputs: ["pawn-npc-speed-npc-id-absent"] },
      { status: "unserved", missingInputs: ["pawn-npc-speed-npc-id-absent"] }]);
    expect(withoutNpcId.namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["pawn-npc-speed-npc-id-absent"]));
    expect(withoutNpcId.namedGaps.map(gap => gap.name)).not.toContain("pawn-npc-speed-unserved");
  });

  it("stays source-paced under move-multiplier-unserved with npc_speed served, and a player pawn carries no npc_speed factor", () => {
    const families = () => traderFamilies;
    const unservedMultiplier = createPawnLocomotionAnimation({ families, weaponType: () => ({ status: "resolved", weaponType: 0 }),
      runStart: () => npcRunsFromFirstTick, animationRates: everyRateRowAbsentAnimationRates, npcPawn: { npcSpeed: () => servedNpcSpeedOf(traderNpcId) } });
    expect(unservedMultiplier.inspection().rates.run).toEqual({ status: "unserved", missingInputs: ["move-multiplier-unserved"] });
    expect(unservedMultiplier.tickMoving({ ...tickOn("Wait_Hand"), gait: "run" })).toEqual(loop("Run_Hand", 1, pawnStateChangeTweenSeconds));
    expect(npcLocomotion(traderFamilies, servedNpcSpeedOf(traderNpcId), false).locomotion.inspection().rates.run).toEqual({ status: "served", rate: 1 });
  });
});

describe("NPC AutoAttackStart and AutoAttackStop only set and clear the stance, RW-4 q6 (q6.json b4cd98d7)", () => {
  it.each([[gremlinNpcId, gremlinFamilies], [traderNpcId, traderFamilies]] as const)("plays the live clips of %s standing, moving and dead", (npcId, families) => {
    const clips = autoAttackClipsRw4[npcId];
    const npc = npcLocomotion(families, servedNpcSpeedOf(npcId));
    const standingWait = npc.locomotion.tickStationary(tickOn(null));
    npc.locomotion.setCombatStance(true);
    expect(npc.locomotion.tickStationary(tickOn(standingWait.kind === "play" ? standingWait.clip : null)))
      .toEqual(loop(clips.start[0], 1, ordinaryGroundWaitTweenSeconds));
    npc.locomotion.setCombatStance(false);
    expect(npc.locomotion.tickStationary(tickOn(clips.start[0]))).toEqual(loop(clips.stop[0], 1, ordinaryGroundWaitTweenSeconds));
    const moving = npc.locomotion.tickMoving({ ...tickOn(clips.stop[0]), gait: "run" });
    npc.locomotion.setCombatStance(true);
    const runClip = moving.kind === "play" ? moving.clip : null;
    expect(runClip).toBe(clips.startWhileMoving[0]);
    expect(npc.locomotion.tickMoving({ ...tickOn(runClip), gait: "run" }).kind).not.toBe("play");
    expect(npc.locomotion.tickStationary(tickOn(runClip))).toMatchObject({ kind: "play", clip: clips.startWhileMoving[1] });
    npc.locomotion.die(); npc.locomotion.setCombatStance(true);
    npc.locomotion.tickStationary(tickOn(clips.startWhileMoving[1]));
    expect(npc.locomotion.tickStationary(tickOn("death", { completed: true }))).toMatchObject({ kind: "play-waiting", clip: clips.startWhenDead[0] });
  });

  it("plays AtkWait_1HS for the trader with a sword during auto attack", () => {
    const trader = npcLocomotion(traderFamilies, servedNpcSpeedOf(traderNpcId));
    trader.setWeaponType(1); trader.locomotion.setCombatStance(true);
    expect(trader.locomotion.tickStationary(tickOn("AtkWait_Hand"))).toMatchObject({ kind: "play", clip: autoAttackClipsRw4[traderNpcId].swordDuring[0] });
  });
});

describe("a dead NPC's stationary path, which CheckSameAnim 0x1062a250 does not stop (RW-3 q3, RW-4 q2 b33b6a21)", () => {
  it("plays a served turn clip while dead, as the live dead 30001 with a written turn clip did, where a dead player holds DeathWait", () => {
    const deadOnDeathWait = (npcPawn: boolean) => {
      const pawn = npcLocomotion(traderWithTurnFamilies, servedNpcSpeedOf(traderNpcId), npcPawn);
      pawn.locomotion.die();
      pawn.locomotion.tickStationary(tickOn("Wait_Hand"));
      pawn.locomotion.tickStationary(tickOn("Death_Hand", { completed: true }));
      pawn.locomotion.checkSameAnim(deathWaitPastFrameZero, idleMeleeAttackAction);
      pawn.locomotion.tickStationary(tickOn("deathwait_Hand"));
      pawn.locomotion.checkSameAnim(deathWaitPastFrameZero, idleMeleeAttackAction);
      return pawn.locomotion.tickStationary(tickOn("deathwait_Hand", { yawRadians: yawOverOneUnitPerMillisecond }));
    };
    expect(deadOnDeathWait(true)).toEqual(loop("walk_hand", 1, pawnStateChangeTweenSeconds));
    expect(deadOnDeathWait(false)).toEqual({ kind: "keep" });
  });

  it("holds DeathWait on a turn for an NPC whose TurnAnimName is key-absent and names the family", () => {
    const trader = npcLocomotion(traderFamilies, servedNpcSpeedOf(traderNpcId));
    trader.locomotion.die();
    trader.locomotion.tickStationary(tickOn("Wait_Hand"));
    trader.locomotion.tickStationary(tickOn("Death_Hand", { completed: true }));
    trader.locomotion.tickStationary(tickOn("deathwait_Hand"));
    expect(trader.locomotion.tickStationary(tickOn("deathwait_Hand", { yawRadians: yawOverOneUnitPerMillisecond }))).toEqual({ kind: "keep" });
    expect(trader.locomotion.inspection().turn).toEqual({ status: "gap", reason: "turn-anim-clip-unresolved:TurnAnimName[0]:animation-family-key-absent" });
  });
});
