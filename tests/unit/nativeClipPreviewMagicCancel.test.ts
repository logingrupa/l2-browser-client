import { describe, expect, it, vi } from "vitest";
import { followMagicCancelsOnPawns } from "../../src/assets/native/nativeClipPreview";
import type { WorldEvent } from "../../src/world/worldTypes";

describe("skill-cast-canceled on the pawn hub", () => {
  it("runs MagicCancel on the named pawn for every caster, the local player, another player or an NPC, and ignores other events", () => {
    const listeners: ((event: WorldEvent) => void)[] = [];
    const magicCancel = vi.fn((_entityId: string) => undefined), unsubscribe = vi.fn();
    const stopFollowing = followMagicCancelsOnPawns({ subscribe: listener => { listeners.push(listener); return unsubscribe; } }, { magicCancel });
    for (const casterId of ["local-player", "character-1", "npc-18013-1"]) for (const listener of listeners) listener({ type: "skill-cast-canceled", casterId });
    for (const listener of listeners) listener({ type: "die", entityId: "npc-18013-1" });
    expect(magicCancel.mock.calls).toEqual([["local-player"], ["character-1"], ["npc-18013-1"]]);
    stopFollowing();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
