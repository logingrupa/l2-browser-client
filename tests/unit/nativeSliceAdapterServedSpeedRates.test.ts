import { describe, expect, it } from "vitest";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { ACIS_HUMAN_FIGHTER_SPEED, castSpeedRateOfCastingSpeed, itemStatSpeedUnmodelledGap, nativeSliceSpeedProfile } from "../../src/world/nativeSliceSpeedProfile";
import { acisAttackSpeedDerivation, acisMagicAttackSpeedDerivation, sourcedNpcAttackSpeedRate } from "../../src/world/acisAttackSpeedRates";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { committedMoveTypes } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const origin = { x: 0, y: 0, z: 0 };
const acisHumanFighterLevelOneCastingSpeed = 213;
const servedSpeedRates = { attackSpeedRate: Math.fround(1.21), moveMultiplier: Math.fround(1.1),
  castSpeedRate: castSpeedRateOfCastingSpeed(acisHumanFighterLevelOneCastingSpeed) };
const rw7CastSpeedRateFixture = { player: { user23c: 333, pawn6b8: 1 }, npc: { npc: 18013, user23c: 253, pawn6b8: 0.759759783744812 } };

function sandboxAdapter(playerClass = "LineageWarrior.MFighter"): NativeSliceAdapter {
  return new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, speed: nativeSliceSpeedProfile(playerClass, 100),
    collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes });
}

function localPlayerOf(adapter: NativeSliceAdapter): WorldEntity {
  return adapter.getInitialState().find(entity => entity.id === "local-player")!;
}

function recordedEvents(adapter: NativeSliceAdapter): WorldEvent[] {
  const events: WorldEvent[] = [];
  adapter.subscribe(event => events.push(event));
  return events;
}

function updatedEntities(events: readonly WorldEvent[]): WorldEntity[] {
  return events.flatMap(event => event.type === "update" ? [event.entity] : []);
}

describe("served attack speed rate, move multiplier and cast speed rate (AR-1 q2, q5; RW-7 q1)", () => {
  it("divides the served casting speed int by 333.0 into the float32 B, as RW-7 q1.json claims[0].fixture.outputs records", () => {
    expect(castSpeedRateOfCastingSpeed(rw7CastSpeedRateFixture.player.user23c)).toBe(rw7CastSpeedRateFixture.player.pawn6b8);
    expect(castSpeedRateOfCastingSpeed(rw7CastSpeedRateFixture.npc.user23c)).toBe(rw7CastSpeedRateFixture.npc.pawn6b8);
  });

  it("derives the aCis mAtkSpd from WIT_BONUS[wit] on the base 333, so wit 11 gives 213 and wit 20 keeps 333", () => {
    expect(acisMagicAttackSpeedDerivation(11)).toEqual({ witBonus: 0.64, magicAttackSpeed: acisHumanFighterLevelOneCastingSpeed });
    expect(acisMagicAttackSpeedDerivation(20)).toEqual({ witBonus: 1, magicAttackSpeed: 333 });
  });

  it("records the aCis human fighter level 1 casting speed 213 with the formulas and file hashes it comes from", () => {
    expect(ACIS_HUMAN_FIGHTER_SPEED.castSpeedRate).toBe(Math.fround(acisHumanFighterLevelOneCastingSpeed / 333));
    for (const citation of ["UserInfo.java line 133", "PlayerStatus.java lines 1002-1014, sha256 1fb8082dc5602928", "Creature.java line 202 adds FuncMAtkSpeed",
      "FuncMAtkSpeed.java line 24, sha256 d8d693ba969dd736", "Formulas.java lines 66-70 and 103", "wit 11 on humanFighter.xml line 5",
      "WIT_BONUS[11] = floor(1.05^-9 × 100 + 0.5) / 100 = 0.64", "mAtkSpd (int)(333 × 0.64) = 213",
      "q1.json claim RW7-1: \"Pawn +0x6b8 is User +0x23c divided by the f64 at 0x1088ae20, which is 333.0. User +0x23c is the integer casting speed"]) {
      expect(ACIS_HUMAN_FIGHTER_SPEED.source).toContain(citation);
    }
  });

  it("records the aCis human fighter pair as float32 values with the formulas and file hashes they come from", () => {
    expect(ACIS_HUMAN_FIGHTER_SPEED).toMatchObject(servedSpeedRates);
    expect(ACIS_HUMAN_FIGHTER_SPEED.source).toContain("getMovementSpeedMultiplier and getAttackSpeedMultiplier");
    expect(ACIS_HUMAN_FIGHTER_SPEED.source).toContain("DEX_BONUS[dex]");
    expect(ACIS_HUMAN_FIGHTER_SPEED.source).toContain("CreatureStatus.java lines 784-801, sha256 0dd90961f1822528");
    expect(nativeSliceSpeedProfile("LineageWarrior.FFighter", 100)).toMatchObject(servedSpeedRates);
  });

  it("serves the three rates on the unequipped local player in the initial state and its spawn event", () => {
    const adapter = sandboxAdapter();
    expect(localPlayerOf(adapter)).toMatchObject(servedSpeedRates);
    expect(adapter.initialSpawnEvents()[0]!.entity).toMatchObject(servedSpeedRates);
  });

  it("carries the current rates on every later local player update, as each UserInfo rewrites them", () => {
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    const gremlin = adapter.getInitialState().find(entity => entity.npcId === 20001)!;
    adapter.dispatch({ type: "set-locomotion", mode: "walk" });
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: false });
    adapter.dispatch({ type: "set-health", entityId: "local-player", health: 50 });
    const updates = updatedEntities(events);
    expect(updates).toHaveLength(3);
    for (const update of updates) expect(update).toMatchObject(servedSpeedRates);
  });

  it("keeps all three while an item is equipped and names item-stat-speed-unmodelled until the last item is removed", () => {
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    expect(adapter.localPlayerSpeedRateGaps).toEqual([]);
    adapter.dispatch({ type: "equip-item", slot: "body-part:7", itemId: 7826 });
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 1101 });
    expect(adapter.localPlayerSpeedRateGaps).toEqual([itemStatSpeedUnmodelledGap]);
    adapter.dispatch({ type: "equip-item", slot: "body-part:7", itemId: null });
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: null });
    const updates = updatedEntities(events);
    for (const update of updates) expect(update).toMatchObject(servedSpeedRates);
    expect(updates[3]).toMatchObject({ equipment: {} });
    expect(adapter.localPlayerSpeedRateGaps).toEqual([]);
    expect(sandboxAdapter("LineageWarrior.MMagic").localPlayerSpeedRateGaps).toEqual([]);
  });

  it("sends the served move multiplier as nonAttackSpeedRate in every move record, equipped or not", () => {
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    adapter.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    adapter.dispatch({ type: "equip-item", slot: "body-part:7", itemId: 7826 });
    adapter.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    const moveSpeeds = events.flatMap(event => event.type === "move" ? [event.speeds] : []);
    expect(moveSpeeds).toEqual([{ walk: 80, run: 115, swimWalk: 50, swimRun: 50, nonAttackSpeedRate: servedSpeedRates.moveMultiplier },
      { walk: 80, run: 115, swimWalk: 50, swimRun: 50, nonAttackSpeedRate: servedSpeedRates.moveMultiplier }]);
  });

  it("serves none for a class without a sourced server speed, for a spawned character or for a spawned NPC", () => {
    for (const field of ["attackSpeedRate", "moveMultiplier", "castSpeedRate"]) expect(localPlayerOf(sandboxAdapter("LineageWarrior.MMagic"))).not.toHaveProperty(field);
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 0 });
    adapter.dispatch({ type: "spawn-npc", npcId: 20432 });
    const spawned = events.flatMap(event => event.type === "spawn" ? [event.entity] : []);
    expect(spawned).toHaveLength(2);
    for (const entity of spawned) {
      expect(entity).not.toHaveProperty("attackSpeedRate");
      expect(entity).not.toHaveProperty("moveMultiplier");
      expect(entity).not.toHaveProperty("castSpeedRate");
    }
  });
});

describe("served NPC attack speed rate from the cited aCis npc rows", () => {
  const citedNpcRows = [[20001, "npcs/20000-20999.xml lines 3-81, sha256 5f893ed8430ca15c"],
    [21622, "npcs/21000-21999.xml lines 60881-60999, sha256 f6a4d41f39b1e60c"],
    [30001, "npcs/30000-30999.xml lines 3-52, sha256 b63dca181e4db1ed"]] as const;

  function float32Bits(value: number): number {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value, true);
    return view.getUint32(0, true);
  }

  it("records float32 0x3F9AC9AE for each cited row with the formula, its file hashes and the row lines", () => {
    for (const [npcId, rowCitation] of citedNpcRows) {
      const sourced = sourcedNpcAttackSpeedRate(npcId)!;
      expect(sourced.attackSpeedRate).toBe(1.2092797756195068);
      expect(float32Bits(sourced.attackSpeedRate)).toBe(0x3F9AC9AE);
      expect(sourced.source).toContain(rowCitation);
      expect(sourced.source).toContain("CreatureStatus.java lines 795-801, sha256 0dd90961f1822528");
      expect(sourced.source).toContain("AbstractNpcInfo.java lines 157-158, sha256 0006ee164764a00c");
      expect(sourced.source).toContain("(float)(1.1 × 272 / 247.42) = 1.2092797756195068");
    }
  });

  it("derives each rate from the row's atkSpd and dex, so other inputs give their own rate and source", () => {
    expect(acisAttackSpeedDerivation(247.42, 30)).toEqual({ dexterityBonus: 1.1, physicalAttackSpeed: 272, attackSpeedRate: 1.2092797756195068 });
    expect(acisAttackSpeedDerivation(300, 30)).toEqual({ dexterityBonus: 1.1, physicalAttackSpeed: 330, attackSpeedRate: Math.fround(1.21) });
    expect(ACIS_HUMAN_FIGHTER_SPEED.attackSpeedRate).toBe(acisAttackSpeedDerivation(300, 30).attackSpeedRate);
    expect(acisAttackSpeedDerivation(300, 19)).toEqual({ dexterityBonus: 1, physicalAttackSpeed: 300, attackSpeedRate: Math.fround(1.1) });
    expect(sourcedNpcAttackSpeedRate(20001)!.source).toContain("DEX_BONUS[30] = 1.1, pAtkSpd (int)(247.42 × 1.1) = 272");
  });

  it("serves the rate on a spawned cited NPC and keeps it on the NPC's attack update", () => {
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 21622 });
    const musveren = adapter.getInitialState().find(entity => entity.npcId === 21622)!;
    expect(musveren.attackSpeedRate).toBe(1.2092797756195068);
    expect(musveren).not.toHaveProperty("moveMultiplier");
    adapter.dispatch({ type: "attack", attackerId: musveren.id, targetId: "local-player", flags: 0, soulshot: false });
    expect(updatedEntities(events).find(entity => entity.id === musveren.id)?.attackSpeedRate).toBe(1.2092797756195068);
  });

  it("serves no rate for an npc id without a cited row", () => {
    expect(sourcedNpcAttackSpeedRate(20432)).toBeNull();
    const adapter = sandboxAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 20432 });
    expect(adapter.getInitialState().find(entity => entity.npcId === 20432)).not.toHaveProperty("attackSpeedRate");
  });
});
