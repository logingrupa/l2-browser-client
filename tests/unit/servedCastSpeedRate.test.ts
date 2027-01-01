import { describe, expect, it } from "vitest";
import { skillCastSpeedRateUnservedGap } from "../../src/animation/skillCastSchedule";
import { followServedCastSpeedRate } from "../../src/runtime/servedSpeedRateServerInputs";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { localPlayerId, powerStrikeCast, settle, wireWith } from "./support/skillCastAnimationWiringHarness";

const swordInRightHand: WorldEntity["equipment"] = { "body-part:7": 7826 };
const rw7CastSpeedRates = { playerPawn6b8: 1, npc18013Pawn6b8: 0.759759783744812 };
const localPlayer: WorldEntity = { id: localPlayerId, kind: "local-player", displayName: "Fixture", position: { x: 0, y: 0, z: 0 },
  orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle", castSpeedRate: rw7CastSpeedRates.playerPawn6b8 };
const eventsBetweenInfoRecords: readonly WorldEvent[] = [
  { type: "skill-cast", casterId: localPlayerId, skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [] },
  { type: "attack", attackerId: localPlayerId, targetId: "npc-1", flags: 0, soulshot: false },
  { type: "auto-attack-start", entityId: localPlayerId },
  { type: "stop", entityId: localPlayerId, position: { x: 0, y: 0, z: 0 }, heading: 0 },
];

function recordingAdapter() {
  const listeners: ((event: WorldEvent) => void)[] = [];
  return { listeners, emit: (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); },
    subscribe(listener: (event: WorldEvent) => void) { listeners.push(listener); return () => { listeners.length = 0; }; } };
}

describe("served cast speed rate B (RW-7 q1)", () => {
  it("follows the pawn's own castSpeedRate from its spawn and each info record, and nothing from another pawn or a non-info event", () => {
    const adapter = recordingAdapter(), served: unknown[] = [];
    const release = followServedCastSpeedRate(adapter, [{ type: "spawn", entity: localPlayer, collision: null }], localPlayerId,
      { setServedCastSpeedRate: value => { served.push(value); } });
    for (const event of eventsBetweenInfoRecords) adapter.emit(event);
    adapter.emit({ type: "update", entity: { ...localPlayer, id: "npc-1", kind: "monster", castSpeedRate: 2 } });
    adapter.emit({ type: "update", entity: { ...localPlayer, castSpeedRate: rw7CastSpeedRates.npc18013Pawn6b8 } });
    const { castSpeedRate: _unserved, ...withoutRate } = localPlayer;
    adapter.emit({ type: "update", entity: withoutRate });
    expect(served).toEqual([rw7CastSpeedRates.playerPawn6b8, rw7CastSpeedRates.npc18013Pawn6b8, undefined]);
    release();
    expect(adapter.listeners).toHaveLength(0);
  });

  it("keeps B on the skill cast animation until the next info record, as OnMagicCastingSpeed changes only User +0x23c", () => {
    const { wiring } = wireWith(swordInRightHand), adapter = recordingAdapter();
    followServedCastSpeedRate(adapter, [{ type: "spawn", entity: localPlayer, collision: null }], localPlayerId, wiring);
    expect(wiring.inspection().castSpeedRate).toBe(rw7CastSpeedRates.playerPawn6b8);
    for (const event of eventsBetweenInfoRecords) adapter.emit(event);
    expect(wiring.inspection().castSpeedRate).toBe(rw7CastSpeedRates.playerPawn6b8);
    adapter.emit({ type: "update", entity: { ...localPlayer, castSpeedRate: rw7CastSpeedRates.npc18013Pawn6b8 } });
    expect(wiring.inspection().castSpeedRate).toBe(rw7CastSpeedRates.npc18013Pawn6b8);
  });

  it("names skill-cast-speed-rate-unserved on a cast played without a served B and not on one played with it", async () => {
    const unserved = wireWith(swordInRightHand);
    expect(unserved.wiring.inspection().castSpeedRate).toBeNull();
    unserved.emit(powerStrikeCast);
    await settle();
    const unservedSchedule = unserved.wiring.inspection().schedule;
    expect(unservedSchedule?.status === "scheduled" && unservedSchedule.gaps).toContain(skillCastSpeedRateUnservedGap);
    const served = wireWith(swordInRightHand);
    served.wiring.setServedCastSpeedRate(rw7CastSpeedRates.playerPawn6b8);
    served.emit(powerStrikeCast);
    await settle();
    const servedSchedule = served.wiring.inspection().schedule;
    expect(servedSchedule?.status).toBe("scheduled");
    expect(servedSchedule?.status === "scheduled" && servedSchedule.gaps).not.toContain(skillCastSpeedRateUnservedGap);
    served.wiring.setServedCastSpeedRate(undefined);
    expect(served.wiring.inspection().castSpeedRate).toBeNull();
  });

  it("refuses a served cast speed rate that is not a finite non-negative number and keeps B = 0, which casting speed 0 gives (q1, q3)", () => {
    const { wiring } = wireWith(swordInRightHand);
    for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, "1"]) expect(() => wiring.setServedCastSpeedRate(value)).toThrow(RangeError);
    wiring.setServedCastSpeedRate(0);
    expect(wiring.inspection().castSpeedRate).toBe(0);
  });
});
