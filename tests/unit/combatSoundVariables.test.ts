import { describe, expect, it } from "vitest";
import { spawnedActorCombatNamedGaps } from "../../src/audio/spawnedActorCombatRoutes";
import type { SpawnedActorCombatSoundRecord, SpawnedActorCombatSoundsInspection } from "../../src/audio/spawnedActorCombatSounds";
import { describeCombatSounds } from "../../src/runtime/combatSoundVariables";

const record = (role: SpawnedActorCombatSoundRecord["role"], outcome: SpawnedActorCombatSoundRecord["outcome"], detail: string,
  gain: number | null = null): SpawnedActorCombatSoundRecord => ({ sequence: 1, attackerId: "local-player", targetId: "npc-20001-1", notify: "Fighter.AnimNotify_AttackShot145",
  role, pawnId: role === "attackItem" ? "local-player" : "npc-20001-1", outcome, detail, object: null, gain, radiusUnits: gain === null ? null : 30 });

describe("combat sound developer sheet variables", () => {
  it("shows the latest record per role and every named gap of the combat sound inspection", () => {
    let recent: SpawnedActorCombatSoundRecord[] = [];
    const inspection = (): SpawnedActorCombatSoundsInspection => ({ policy: "spawned-actor-combat-sounds", played: 0, dropped: 0, pendingAttackers: [],
      recent, namedGaps: spawnedActorCombatNamedGaps, randomSource: "session stream" });
    const rows = describeCombatSounds({ combatInspection: inspection });
    const value = (name: string) => rows.find(row => row.name === name)!.value();
    expect(value("combat.attackItem")).toBe("none yet");
    recent = [record("attackItem", "played", "chargrp.attack_sound[2/3] ItemSound.fist_2", 0.9803921580314636),
      record("shield", "listed", "shield-defense-fallback"), record("damage", "skipped", "appRand() % 100 = 51 > Random 50")];
    expect(value("combat.attackItem")).toBe("attackItem played on local-player: chargrp.attack_sound[2/3] ItemSound.fist_2 · gain 0.9804, radius 30");
    expect(value("combat.hitSound")).toBe("shield listed on npc-20001-1: shield-defense-fallback");
    expect(value("combat.damage")).toBe("damage skipped on npc-20001-1: appRand() % 100 = 51 > Random 50");
    expect(value("combat.namedGaps").split(", ")).toEqual(spawnedActorCombatNamedGaps.map(gap => gap.name));
  });
});
