import { describe, expect, it } from "vitest";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { recordSuppliedAttacks } from "../../src/world/suppliedAttackRecords";
import type { WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

function createAdapterWithSpawnedGremlin() {
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
  const events: WorldEvent[] = [];
  const stopListening = adapter.subscribe(event => events.push(event));
  adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
  const spawn = events.find(event => event.type === "spawn");
  stopListening();
  if (spawn?.type !== "spawn") throw new Error("The Gremlin spawn record is missing.");
  return { adapter, gremlin: spawn.entity };
}

describe("supplied attack records", () => {
  it("keeps the latest attack record per attacker with the attacker's animation sequence from the update before it", () => {
    const { adapter, gremlin } = createAdapterWithSpawnedGremlin();
    const records = recordSuppliedAttacks(adapter);
    expect(records.latestForAttacker("local-player")).toBeNull();
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0x80, soulshot: false });
    expect(records.latestForAttacker("local-player")).toEqual({ attackerAnimationSequence: 1,
      attack: { type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0x80, soulshot: false } });
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: true });
    expect(records.latestForAttacker("local-player")).toEqual({ attackerAnimationSequence: 2,
      attack: { type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0, soulshot: true } });
    records.dispose();
    expect(records.latestForAttacker("local-player")).toBeNull();
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: false });
    expect(records.latestForAttacker("local-player")).toBeNull();
    adapter.dispose();
  });
});
