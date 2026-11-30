import { describe, expect, it } from "vitest";
import { newestSpawnedNpcEntityIdAmong } from "../browser/support/newestSpawnedNpcEntityId";

describe("newest spawned npc entity id", () => {
  it("picks the sandbox spawn after a startup target took the first shared spawn ordinal", () => {
    const entityIds = ["local-player", "npc-21622-1", "npc-20001-2"];
    expect(newestSpawnedNpcEntityIdAmong(entityIds, 20001)).toBe("npc-20001-2");
  });

  it("picks the picker spawn of the target npc over the startup target by spawn sequence, not by list order", () => {
    const entityIds = ["npc-21622-10", "local-player", "npc-21622-1", "npc-12345-2", "npc-21622-3"];
    expect(newestSpawnedNpcEntityIdAmong(entityIds, 21622)).toBe("npc-21622-10");
  });

  it("matches the whole npc id and returns null when the npc was never spawned", () => {
    const entityIds = ["local-player", "npc-200011-1", "character-20001-1", "npc-2000-1"];
    expect(newestSpawnedNpcEntityIdAmong(entityIds, 20001)).toBeNull();
  });
});
