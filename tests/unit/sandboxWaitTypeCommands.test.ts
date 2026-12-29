import { describe, expect, it } from "vitest";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { lifeStateEntityUnknownReason, waitTypeEntityUnknownReason, waitTypeNotKnownReason } from "../../src/world/sandboxCommands";
import { worldPositionToSource } from "../../src/world/sourceFrame";
import type { PawnWaitType, WorldCommand, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const localPlayerStart = { x: 3, y: 1, z: -2 };
const allWaitTypes: readonly PawnWaitType[] = ["sit", "stand", "fake-death", "fake-death-end"];

function createRecordingAdapter() {
  const adapter = new NativeSliceAdapter(localPlayerStart, servedCharacterZeroPresentation);
  const receivedEvents: WorldEvent[] = [];
  adapter.subscribe(event => receivedEvents.push(event));
  return { adapter, receivedEvents };
}

function entityById(adapter: NativeSliceAdapter, entityId: string): WorldEntity {
  const entity = adapter.getInitialState().find(candidate => candidate.id === entityId);
  if (!entity) throw new Error(`No entity ${entityId}.`);
  return entity;
}

describe("sandbox wait type, die and revive commands on NativeSliceAdapter", () => {
  it("emits ChangeWaitType with each wait type and the entity's source location, and changes no entity state", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    const before = entityById(adapter, "local-player");
    for (const waitType of allWaitTypes) adapter.dispatch({ type: "set-wait-type", entityId: "local-player", waitType });
    expect(receivedEvents).toEqual(allWaitTypes.map(waitType => ({
      type: "change-wait-type", entityId: "local-player", waitType, position: worldPositionToSource(localPlayerStart) })));
    expect(entityById(adapter, "local-player")).toEqual(before);
    adapter.dispose();
  });

  it("emits Die and Revive for the local player and a spawned NPC and leaves health alone", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const npc = adapter.getInitialState().find(entity => entity.kind === "monster");
    if (!npc) throw new Error("The spawned NPC is missing.");
    receivedEvents.length = 0;
    adapter.dispatch({ type: "die", entityId: "local-player" });
    adapter.dispatch({ type: "die", entityId: npc.id });
    adapter.dispatch({ type: "revive", entityId: npc.id });
    adapter.dispatch({ type: "revive", entityId: "local-player" });
    expect(receivedEvents).toEqual([{ type: "die", entityId: "local-player" }, { type: "die", entityId: npc.id },
      { type: "revive", entityId: npc.id }, { type: "revive", entityId: "local-player" }]);
    expect(entityById(adapter, "local-player").health).toBe(entityById(adapter, "local-player").maximumHealth);
    expect(entityById(adapter, npc.id).health).toBe(npc.health);
    adapter.dispose();
  });

  it("refuses an unknown wait type and an unknown entity with named reasons", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "set-wait-type", entityId: "local-player", waitType: "chair" } as unknown as WorldCommand);
    adapter.dispatch({ type: "set-wait-type", entityId: "nobody", waitType: "sit" });
    adapter.dispatch({ type: "die", entityId: "nobody" });
    adapter.dispatch({ type: "revive", entityId: "nobody" });
    expect(receivedEvents).toEqual([
      { type: "command-rejected", commandType: "set-wait-type", reason: waitTypeNotKnownReason },
      { type: "command-rejected", commandType: "set-wait-type", reason: waitTypeEntityUnknownReason },
      { type: "command-rejected", commandType: "die", reason: lifeStateEntityUnknownReason },
      { type: "command-rejected", commandType: "revive", reason: lifeStateEntityUnknownReason },
    ]);
    adapter.dispose();
  });

  it("emits nothing after dispose", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispose();
    adapter.dispatch({ type: "set-wait-type", entityId: "local-player", waitType: "sit" });
    adapter.dispatch({ type: "die", entityId: "local-player" });
    expect(receivedEvents).toEqual([]);
  });
});
