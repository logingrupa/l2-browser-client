import { describe, expect, it } from "vitest";
import { NativeSliceAdapter, isNativeSliceAdapterWithSourcedSpeed } from "../../src/world/NativeSliceAdapter";
import { ACIS_HUMAN_FIGHTER_SPEED, nativeSliceSpeedProfile, type NativeSliceSpeedProfile } from "../../src/world/nativeSliceSpeedProfile";
import type { WorldEvent } from "../../src/world/worldTypes";
import { createMovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import { boxVolumeWorld, committedMoveTypes, floorSlab, pawnRules, standingPawnValidateLocationGate } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";

const origin = { x: 0, y: 0, z: 0 };
const player = (adapter: NativeSliceAdapter) => adapter.getInitialState().find(entity => entity.id === "local-player")!;
const native = nativeSliceSpeedProfile("LineageWarrior.MFighter", 100);
function adapter(walkSupported = true, speed: NativeSliceSpeedProfile = native) {
  return new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported, speed, collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes });
}

describe("native slice walk/run speed (aCis server data)", () => {
  it("converts walk 80 / run 115 source units per second with sourceUnitsPerMetre 100 and labels the source", () => {
    expect(native).toMatchObject({ walkMetresPerSecond: .8, runMetresPerSecond: 1.15 });
    expect(native).not.toHaveProperty("runStartSeconds");
    expect(native.source).toContain("aCis server data");
    expect(ACIS_HUMAN_FIGHTER_SPEED).toMatchObject({ walkUnitsPerSecond: 80, runUnitsPerSecond: 115, swimUnitsPerSecond: 50 });
    expect(native).toMatchObject({ swimSourceUnitsPerSecond: 50 });
    expect(native.source).toContain("swimSpd 50");
    expect(native.source).toContain("GroundSpeed +0x1550 = GetCurSpeed(0) × +0x6b4 + +0x6d4 at 0x105d40a2");
    expect(native.source).toContain("manifest 5011f8c7, q1.json 6f2ed4ec");
    expect(nativeSliceSpeedProfile("LineageWarrior.MFighter", 50)).toMatchObject({ walkMetresPerSecond: 1.6 });
    expect(() => nativeSliceSpeedProfile("LineageWarrior.MFighter", 0)).toThrow("units");
    expect(new NativeSliceAdapter(origin, servedCharacterZeroPresentation).speedProfile).toEqual({ isSourced: false, playerClass: "no-speed-profile",
      source: "speed unresolved: the adapter was given no player speed profile" });
    if (!native.isSourced) throw new Error("The human fighter speed must be sourced.");
    expect(() => new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: false,
      speed: { ...native, runMetresPerSecond: Number.NaN } })).toThrow("speed profile");
  });

  it("applies the class 0 server speed to both served human fighter classes and leaves other served classes visibly unresolved", () => {
    expect(nativeSliceSpeedProfile("LineageWarrior.FFighter", 100)).toEqual(native);
    for (const playerClass of ["LineageWarrior.MMagic", "LineageWarrior.FMagic", "character-0", "human-male-fighter"]) {
      const unresolved = nativeSliceSpeedProfile(playerClass, 100);
      expect(unresolved).toEqual({ isSourced: false, playerClass,
        source: `speed unresolved for ${playerClass}: no sourced server speed is recorded for this class` });
      expect(Object.values(unresolved).some(value => typeof value === "number")).toBe(false);
    }
    expect(native.isSourced).toBe(true);
  });

  it("sends walk 80, run 115, swim 50 and the served move multiplier in every move record, with the committed walk and run move types", () => {
    const value = adapter(), events: WorldEvent[] = [];
    value.subscribe(event => events.push(event));
    value.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    value.dispatch({ type: "set-locomotion", mode: "walk" });
    value.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    const moves = events.flatMap(event => event.type === "move" ? [[event.moveType, event.speeds]] : []);
    const sourcedSpeeds = { walk: 80, run: 115, swimWalk: 50, swimRun: 50, nonAttackSpeedRate: Math.fround(1.1) };
    expect(moves).toEqual([[pawnRules.pawn.runMoveType, sourcedSpeeds], [pawnRules.pawn.walkMoveType, sourcedSpeeds]]);
    expect(player(value).position).toEqual(origin);
  });

  it("refuses move-local with speed-unresolved for a profile without a sourced server speed and sends no move record", () => {
    const value = adapter(true, nativeSliceSpeedProfile("LineageWarrior.MMagic", 100)), events: WorldEvent[] = [];
    value.subscribe(event => events.push(event));
    value.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    value.dispatch({ type: "set-locomotion", mode: "walk" });
    value.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    expect(events.filter(event => event.type === "move")).toEqual([]);
    expect(events.filter(event => event.type === "command-rejected")).toEqual([
      { type: "command-rejected", commandType: "move-local", reason: "speed-unresolved:LineageWarrior.MMagic" },
      { type: "command-rejected", commandType: "move-local", reason: "speed-unresolved:LineageWarrior.MMagic" }]);
    expect(value.locomotionMode).toBe("walk");
    expect(isNativeSliceAdapterWithSourcedSpeed(value)).toBe(false);
    expect(isNativeSliceAdapterWithSourcedSpeed(adapter())).toBe(true);
  });

  it("refuses move-local from an adapter given no speed profile", () => {
    const value = new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes });
    const events: WorldEvent[] = [];
    value.subscribe(event => events.push(event));
    value.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    expect(events).toEqual([{ type: "command-rejected", commandType: "move-local", reason: "speed-unresolved:no-speed-profile" }]);
  });

  it("has its run move record presented at run speed times the served move multiplier by the movement presenter reading the same rules", () => {
    const value = adapter();
    const presenter = createMovementPresenter({
      collisionWorld: boxVolumeWorld([floorSlab(0)]), rules: pawnRules, reportIntent: () => undefined,
      validateLocationGateOf: standingPawnValidateLocationGate, pawnTraits: () => ({ isLocalPlayer: false, runStart: npcRunsFromFirstTick, flies: false }),
    });
    value.subscribe(event => presenter.applyEvent(event));
    value.dispatch({ type: "move-local", origin: { x: 0, y: .03, z: 0 }, position: { x: 0, y: .03, z: 10 } });
    const frameCount = 30, frameSeconds = 1 / 60;
    for (let frame = 0; frame < frameCount; frame += 1) presenter.advance(frameSeconds);
    const travelled = presenter.inspection().pawns[0]!.feetPosition.y;
    expect(travelled).toBeCloseTo(Math.fround(115 * Math.fround(1.1)) * frameCount * frameSeconds, 0);
  });
});
