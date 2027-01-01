import { describe, expect, it } from "vitest";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { exPlayAnimationClipReaderBufferLength } from "../../src/world/sandboxCommands";
import type { WorldCommand, WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { recordAdapterEvents } from "../support/sandboxAdapterEvents";

function adapterWithSpawnedNpc() {
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
  const receivedEvents = recordAdapterEvents(adapter);
  adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
  const spawned = receivedEvents.find(event => event.type === "spawn");
  if (spawned?.type !== "spawn") throw new Error("The spawn-npc command emitted no spawn.");
  receivedEvents.length = 0;
  return { adapter, receivedEvents, npcId: spawned.entity.id };
}

const rejected = (reason: string): WorldEvent => ({ type: "command-rejected", commandType: "play-animation", reason });

describe("sandbox play-animation command (RW16-4 ExPlayAnimation 0xfe sub 0x59)", () => {
  it("RW16-4: emits play-animation with the kind as sent and the clip unchanged for a known pawn, the empty None clip included", () => {
    const { adapter, receivedEvents, npcId } = adapterWithSpawnedNpc();
    adapter.dispatch({ type: "play-animation", entityId: npcId, wireKind: 0, clip: "Social_bow_MFighter" });
    adapter.dispatch({ type: "play-animation", entityId: "local-player", wireKind: 1, clip: "" });
    adapter.dispatch({ type: "play-animation", entityId: npcId, wireKind: 2, clip: "Social_bow_MFighter" });
    expect(receivedEvents).toEqual([
      { type: "play-animation", entityId: npcId, kind: 0, clip: "Social_bow_MFighter" },
      { type: "play-animation", entityId: "local-player", kind: 1, clip: "" },
      { type: "play-animation", entityId: npcId, kind: 2, clip: "Social_bow_MFighter" },
    ]);
    adapter.dispose();
  });

  it("RW16-4: keeps only the low byte of the wire kind, as OnPlayAnimation 0x1048db00 reads only that byte of the dword the reader passes", () => {
    const { adapter, receivedEvents, npcId } = adapterWithSpawnedNpc();
    for (const wireKind of [0x100, 0x101, -1, 0x7fffff00, -0x80000000]) adapter.dispatch({ type: "play-animation", entityId: npcId, wireKind, clip: "" });
    expect(receivedEvents.map(event => event.type === "play-animation" ? event.kind : event.type)).toEqual([0, 1, 0xff, 0, 0]);
    adapter.dispose();
  });

  it("rejects an unknown entity, a wire kind that is not a 32-bit integer and a clip that is not a string, emitting nothing else", () => {
    const { adapter, receivedEvents, npcId } = adapterWithSpawnedNpc();
    const invalidCommands = [
      { type: "play-animation", entityId: "no-such-entity", wireKind: 0, clip: "Social_bow_MFighter" },
      { type: "play-animation", entityId: npcId, wireKind: 0.5, clip: "Social_bow_MFighter" },
      { type: "play-animation", entityId: npcId, wireKind: 0x80000000, clip: "Social_bow_MFighter" },
      { type: "play-animation", entityId: npcId, wireKind: -0x80000001, clip: "Social_bow_MFighter" },
      { type: "play-animation", entityId: npcId, wireKind: Number.NaN, clip: "Social_bow_MFighter" },
      { type: "play-animation", entityId: npcId, wireKind: "0", clip: "Social_bow_MFighter" },
      { type: "play-animation", entityId: npcId, wireKind: 0, clip: null },
      { type: "play-animation", entityId: npcId, wireKind: 0, clip: 7 },
    ] as unknown as readonly WorldCommand[];
    for (const command of invalidCommands) adapter.dispatch(command);
    expect(receivedEvents).toEqual([
      rejected("play-animation-entity-unknown"),
      ...Array.from({ length: 5 }, () => rejected("play-animation-wire-kind-not-int32")),
      rejected("play-animation-clip-not-string"),
      rejected("play-animation-clip-not-string"),
    ]);
    adapter.dispose();
  });

  it("RW16-4: accepts a clip that fills the 0x80 reader buffer and rejects a longer one, which no ExPlayAnimation reader could deliver", () => {
    const { adapter, receivedEvents, npcId } = adapterWithSpawnedNpc();
    const fullBufferClip = "a".repeat(exPlayAnimationClipReaderBufferLength);
    for (const clip of [fullBufferClip, `${fullBufferClip}a`, "a".repeat(500)]) adapter.dispatch({ type: "play-animation", entityId: npcId, wireKind: 0, clip });
    expect(receivedEvents).toEqual([
      { type: "play-animation", entityId: npcId, kind: 0, clip: fullBufferClip },
      rejected("play-animation-clip-over-reader-buffer"),
      rejected("play-animation-clip-over-reader-buffer"),
    ]);
    adapter.dispose();
  });

  it("changes no entity state, so the play-animation event is the only record of the request", () => {
    const { adapter, npcId } = adapterWithSpawnedNpc();
    const stateBefore = adapter.getInitialState();
    adapter.dispatch({ type: "play-animation", entityId: npcId, wireKind: 0, clip: "Social_bow_MFighter" });
    expect(adapter.getInitialState()).toEqual(stateBefore);
    adapter.dispose();
  });
});
