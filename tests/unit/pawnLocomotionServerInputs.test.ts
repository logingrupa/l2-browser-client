import { describe, expect, it, vi } from "vitest";
import { followPawnLocomotionServerInputs } from "../../src/runtime/pawnLocomotionServerInputs";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";

const localPlayer: WorldEntity = { id: "local-player", kind: "local-player", displayName: "Fixture player", health: 100, maximumHealth: 100,
  position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const monster: WorldEntity = { ...localPlayer, id: "monster-1", kind: "monster" };

function fakeAdapter() {
  const listeners = new Set<(event: WorldEvent) => void>();
  return {
    subscribe(listener: (event: WorldEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    emit(event: WorldEvent) { for (const listener of listeners) listener(event); },
  };
}

describe("pawn locomotion server inputs of the local player", () => {
  it("sets combat stance on AutoAttackStart and an accepted attack by the local player, clears it on AutoAttackStop, and ignores other pawns", () => {
    const adapter = fakeAdapter(), locomotion = { setCombatStance: vi.fn(), setServedMoveMultiplier: vi.fn() };
    const stop = followPawnLocomotionServerInputs(adapter, [], localPlayer.id, locomotion);
    adapter.emit({ type: "attack", attackerId: monster.id, targetId: localPlayer.id, flags: 0, soulshot: false });
    adapter.emit({ type: "auto-attack-start", entityId: monster.id });
    expect(locomotion.setCombatStance).not.toHaveBeenCalled();
    adapter.emit({ type: "attack", attackerId: localPlayer.id, targetId: monster.id, flags: 0, soulshot: false });
    adapter.emit({ type: "auto-attack-stop", entityId: localPlayer.id });
    adapter.emit({ type: "auto-attack-start", entityId: localPlayer.id });
    expect(locomotion.setCombatStance.mock.calls).toEqual([[true], [false], [true]]);
    stop();
    adapter.emit({ type: "auto-attack-stop", entityId: localPlayer.id });
    expect(locomotion.setCombatStance).toHaveBeenCalledTimes(3);
  });

  it("passes the local player's served moveMultiplier from the initial spawn and each update, and nothing from another pawn", () => {
    const adapter = fakeAdapter(), locomotion = { setCombatStance: vi.fn(), setServedMoveMultiplier: vi.fn() };
    followPawnLocomotionServerInputs(adapter, [{ type: "spawn", entity: localPlayer, collision: null }], localPlayer.id, locomotion);
    adapter.emit({ type: "update", entity: { ...monster, moveMultiplier: 2 } });
    adapter.emit({ type: "update", entity: { ...localPlayer, moveMultiplier: 1.25 } });
    expect(locomotion.setServedMoveMultiplier.mock.calls).toEqual([[undefined], [1.25]]);
  });
});
