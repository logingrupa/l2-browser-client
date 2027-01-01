import { describe, expect, it } from "vitest";
import { agentTriggerShotActionAttackRoute, spawnedActorCombatNamedGaps, spawnedActorCombatVerifiedSilentRoutes } from "../../src/audio/spawnedActorCombatRoutes";
import type { SpawnedActorCombatSoundRecord, SpawnedActorCombatSoundsInspection } from "../../src/audio/spawnedActorCombatSounds";
import { describeCombatSounds } from "../../src/runtime/combatSoundVariables";

const record = (role: SpawnedActorCombatSoundRecord["role"], outcome: SpawnedActorCombatSoundRecord["outcome"], detail: string,
  gain: number | null = null, distanceUnits: number | null = null): SpawnedActorCombatSoundRecord => ({ sequence: 1, attackerId: "local-player",
  targetId: "npc-20001-1", notify: "Fighter.AnimNotify_AttackShot145", role, pawnId: role === "attackItem" ? "local-player" : "npc-20001-1", outcome, detail,
  object: null, playSoundVolume: gain === null ? null : 0.9803921580314636, gain, radiusUnits: gain === null ? null : 30, distanceUnits });

describe("combat sound developer sheet variables", () => {
  it("shows the latest record per role with its PlaySound volume, radius, listener distance and output gain, and every named gap", () => {
    let recent: SpawnedActorCombatSoundRecord[] = [];
    const inspection = (): SpawnedActorCombatSoundsInspection => ({ policy: "spawned-actor-combat-sounds", played: 0, dropped: 0, pendingAttackers: [],
      recent, namedGaps: spawnedActorCombatNamedGaps,
      verifiedSilentRoutes: spawnedActorCombatVerifiedSilentRoutes, triggerShotActionAttackRoute: agentTriggerShotActionAttackRoute, randomSource: "session stream" });
    const rows = describeCombatSounds({ combatInspection: inspection });
    const value = (name: string) => rows.find(row => row.name === name)!.value();
    expect(value("combat.attackItem")).toBe("none yet");
    recent = [record("attackItem", "played", "chargrp.attack_sound[2/3] ItemSound.fist_2", 0.19607843458652496),
      record("shield", "listed", "shield-defense-fallback"), record("damage", "played", "npcgrp.damage_sound[1/1]", 0.1, 120)];
    expect(value("combat.attackItem")).toBe("attackItem played on local-player: chargrp.attack_sound[2/3] ItemSound.fist_2 · "
      + "PlaySound volume 0.9804, radius 30, no listener, gain 0.1961");
    expect(value("combat.hitSound")).toBe("shield listed on npc-20001-1: shield-defense-fallback");
    expect(value("combat.damage")).toBe("damage played on npc-20001-1: npcgrp.damage_sound[1/1] · PlaySound volume 0.9804, radius 30, distance 120, gain 0.1000");
    expect(value("combat.namedGaps").split(", ")).toEqual(spawnedActorCombatNamedGaps.map(gap => gap.name));
    expect(value("combat.verifiedSilent")).toBe("attack-miss-no-impact-sound, skill-shot-plays-no-hit-sound, targeted-skill-cast-stops-pending-attack, "
      + "attack-shot-outside-sword-action, attack-item-outside-sword-or-bow-action");
  });

  it("labels the verified notify, hit and damage rows native, cites the verified npcgrp column binding, names the NPC attackItem step and keeps the open gaps row unverified", () => {
    const rows = describeCombatSounds({ combatInspection: () => ({ policy: "spawned-actor-combat-sounds", played: 0, dropped: 0, pendingAttackers: [],
      recent: [], namedGaps: spawnedActorCombatNamedGaps,
      verifiedSilentRoutes: spawnedActorCombatVerifiedSilentRoutes, triggerShotActionAttackRoute: agentTriggerShotActionAttackRoute, randomSource: "session stream" }) });
    expect(Object.fromEntries(rows.map(row => [row.name, row.status]))).toEqual({ "combat.attackItem": "native", "combat.attackVoice": "native",
      "combat.hitSound": "native", "combat.damage": "native", "combat.verifiedSilent": "native", "combat.namedGaps": "unverified" });
    expect(rows.find(row => row.name === "combat.hitSound")!.source).toContain("a miss (0x80) returns before any impact sound and draws no appRand (SS-1 q4)");
    expect(rows.find(row => row.name === "combat.verifiedSilent")!.source).toContain("SS-1 q3 (rea-in 20261204-skill-sound-ss1 q3.json 7183f91d");
    for (const name of ["combat.attackItem", "combat.hitSound", "combat.damage"]) {
      expect(rows.find(row => row.name === name)!.source).toContain("npcgrp +0xd0 vol and +0xcc radius (column binding verified-ca3 :9-10) for an NPC pawn");
    }
    expect(rows.find(row => row.name === "combat.attackItem")!.source).toContain("verified-ca3 :7-8): the weapon step first");
    expect(rows.find(row => row.name === "combat.attackItem")!.source).toContain("npc-attack-item-list-empty, npc-attack-item-name-none");
    expect(rows.find(row => row.name === "combat.attackVoice")!.source).toContain("the notify times are those of the clip SwordAttackProcess 0x10631f3b "
      + "selects from Atk01 to Atk03AnimName[g]");
    expect(rows.map(row => row.source).join(" ")).not.toMatch(
      /attack-notify-volume-route-unverified|defense-item-sound-settings-unverified|npc-attack-item-branch-unverified|npcgrp-sound-radius-column-binding|capture-only/);
  });
});
