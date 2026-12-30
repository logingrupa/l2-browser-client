import { describe, expect, it } from "vitest";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { moveTypeEntityUnknownReason, moveTypeNotKnownReason, moveTypeOfLocalPlayerReason, spawnHandItemIdNotIdentifierReason,
  spawnLocomotionNotKnownReason } from "../../src/world/sandboxSpawnedEntities";
import type { WorldCommand, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const swordItemId = 7826;
const shieldItemId = 18;

function createRecordingAdapter() {
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
  const receivedEvents: WorldEvent[] = [];
  adapter.subscribe(event => receivedEvents.push(event));
  return { adapter, receivedEvents };
}

function spawnedEntities(events: readonly WorldEvent[]): WorldEntity[] {
  return events.flatMap(event => event.type === "spawn" ? [event.entity] : []);
}

function entityById(adapter: NativeSliceAdapter, entityId: string): WorldEntity {
  const entity = adapter.getInitialState().find(candidate => candidate.id === entityId);
  if (!entity) throw new Error(`No entity ${entityId}.`);
  return entity;
}

describe("sandbox NpcInfo hands and MoveType at creation", () => {
  it("puts the NpcInfo right hand on body part 7 and the left hand on body part 8, and the gait only when it is sent", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 12345, rightHandItemId: swordItemId, leftHandItemId: shieldItemId, locomotion: "walk" });
    adapter.dispatch({ type: "spawn-npc", npcId: 12345, leftHandItemId: shieldItemId });
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const [armed, leftOnly, bare] = spawnedEntities(receivedEvents);
    expect(armed).toMatchObject({ equipment: { "body-part:7": swordItemId, "body-part:8": shieldItemId }, locomotion: "walk" });
    expect(Object.keys(armed!.equipment ?? {})).toEqual(["body-part:7", "body-part:8"]);
    expect(leftOnly!.equipment).toEqual({ "body-part:8": shieldItemId });
    expect(leftOnly).not.toHaveProperty("locomotion");
    expect(bare).not.toHaveProperty("equipment");
    expect(bare).not.toHaveProperty("locomotion");
    adapter.dispose();
  });

  it("carries the CharInfo gait at creation on a spawned character", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 0, locomotion: "run" });
    expect(spawnedEntities(receivedEvents)[0]).toMatchObject({ kind: "remote-player", locomotion: "run" });
    adapter.dispose();
  });

  it("refuses a hand item that is not a Lineage identifier and an unknown gait, and spawns nothing", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 12345, rightHandItemId: -1 });
    adapter.dispatch({ type: "spawn-npc", npcId: 12345, leftHandItemId: 1.5 });
    adapter.dispatch({ type: "spawn-npc", npcId: 12345, locomotion: "fly" } as unknown as WorldCommand);
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 0, locomotion: "swim" } as unknown as WorldCommand);
    expect(receivedEvents).toEqual([
      { type: "command-rejected", commandType: "spawn-npc", reason: spawnHandItemIdNotIdentifierReason },
      { type: "command-rejected", commandType: "spawn-npc", reason: spawnHandItemIdNotIdentifierReason },
      { type: "command-rejected", commandType: "spawn-npc", reason: spawnLocomotionNotKnownReason },
      { type: "command-rejected", commandType: "spawn-character", reason: spawnLocomotionNotKnownReason },
    ]);
    adapter.dispose();
  });

  it("keeps the creation gait when an NpcInfo resend changes the hands", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 12345, locomotion: "walk" });
    const npc = spawnedEntities(receivedEvents)[0]!;
    adapter.dispatch({ type: "equip-item", entityId: npc.id, slot: "body-part:7", itemId: swordItemId });
    expect(entityById(adapter, npc.id)).toMatchObject({ equipment: { "body-part:7": swordItemId }, locomotion: "walk" });
    adapter.dispose();
  });
});

describe("sandbox ChangeMoveType", () => {
  it("emits change-move-type for a spawned pawn and records the new gait without an update event", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 12345, locomotion: "run" });
    const npc = spawnedEntities(receivedEvents)[0]!;
    receivedEvents.length = 0;
    adapter.dispatch({ type: "set-move-type", entityId: npc.id, mode: "walk" });
    expect(receivedEvents).toEqual([{ type: "change-move-type", entityId: npc.id, mode: "walk" }]);
    expect(entityById(adapter, npc.id).locomotion).toBe("walk");
    adapter.dispose();
  });

  it("refuses an unknown mode, an unknown entity and the local player, whose gait set-locomotion owns", () => {
    const { adapter, receivedEvents } = createRecordingAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const npc = spawnedEntities(receivedEvents)[0]!;
    receivedEvents.length = 0;
    adapter.dispatch({ type: "set-move-type", entityId: npc.id, mode: "fly" } as unknown as WorldCommand);
    adapter.dispatch({ type: "set-move-type", entityId: "nobody", mode: "run" });
    adapter.dispatch({ type: "set-move-type", entityId: "local-player", mode: "walk" });
    expect(receivedEvents).toEqual([
      { type: "command-rejected", commandType: "set-move-type", reason: moveTypeNotKnownReason },
      { type: "command-rejected", commandType: "set-move-type", reason: moveTypeEntityUnknownReason },
      { type: "command-rejected", commandType: "set-move-type", reason: moveTypeOfLocalPlayerReason },
    ]);
    expect(entityById(adapter, npc.id)).not.toHaveProperty("locomotion");
    adapter.dispose();
  });
});
