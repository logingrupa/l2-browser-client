import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { followTriggerShotActionAttacks, triggerShotActionAttackOf, triggerShotActionAttackSource } from "../../src/audio/triggerShotActionAttack";
import type { SkillCastEvent } from "../../src/audio/spawnedActorCombatSounds";
import { combatScene } from "./support/spawnedActorCombatScene";
import { agentDispatchPath, initTransition, legacyDispatchPath, shotTransition } from "./support/skillSoundStagesHarness";
import type { SkillCastStageNotice } from "../../src/animation/skillCastAnimationWiring";
import type { SkillEffectDispatchPath } from "../../src/effects/castSkillIndex";

const rw11ManifestSha256 = "afdbb0c056869234";

interface ReaEvent {
  readonly event: string; readonly value?: unknown; readonly hits568?: readonly number[]; readonly primary520?: string | null; readonly critical?: number;
  readonly on?: string; readonly caller?: string;
}

function pinnedEvents(): Readonly<Record<string, readonly ReaEvent[]>> {
  const fixture = (fileName: string) => readFileSync(new URL(`../fixtures/skill-visuals-rw11/${fileName}`, import.meta.url));
  const manifestBytes = fixture("manifest.json"), bytes = fixture("events.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex").slice(0, rw11ManifestSha256.length)).toBe(rw11ManifestSha256);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe((JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files["events.json"]);
  return (JSON.parse(bytes.toString("utf8")) as { cases: Record<string, ReaEvent[]> }).cases;
}

interface TriggerShotCall {
  readonly caseName: string;
  readonly firstShortList: readonly number[];
  readonly primaryTarget: string | null;
  readonly events: readonly ReaEvent[];
}

function triggerShotCalls(): readonly TriggerShotCall[] {
  return Object.entries(pinnedEvents()).flatMap(([caseName, events]) => events.flatMap((enter, index) => {
    if (enter.event !== "enter" || enter.value !== "TriggerShot") return [];
    const leave = events.findIndex((candidate, after) => after > index && candidate.event === "leave" && candidate.value === "TriggerShot");
    return [{ caseName, firstShortList: enter.hits568 ?? [], primaryTarget: enter.primary520 ?? null, events: events.slice(index, leave) }];
  }));
}

const everyTargetPresent = () => true;

const castOf = (call: Pick<TriggerShotCall, "firstShortList" | "primaryTarget">): SkillCastEvent => ({ type: "skill-cast", casterId: "local-player", skillId: 1184,
  level: 1, hitTimeMilliseconds: 3100, magicSkillUseFirstShortList: call.firstShortList, ...call.primaryTarget === null ? {} : { targetId: "npc-20001-1" } });

describe(`TriggerShot Action_Attack (${triggerShotActionAttackSource})`, () => {
  const calls = triggerShotCalls();

  it("runs Action_Attack on exactly the TriggerShot calls of events.json whose first short list starts with 0, the primary target set", () => {
    expect(calls).toHaveLength(20);
    for (const call of calls) {
      const nativeRan = call.events.some(event => event.event === "Action_Attack" && event.value === "enter");
      expect(triggerShotActionAttackOf(castOf(call), everyTargetPresent).status === "runs", call.caseName).toBe(nativeRan);
    }
    expect(calls.filter(call => call.events.some(event => event.event === "Action_Attack" && event.value === "enter")).map(call => call.caseName))
      .toEqual(["Ice Bolt 1184, hit list [0]", "skill 100, hit list [0]", "trail, 1237, caster moves"]);
  });

  it("plays the forced critical then the damage sound on the primary target only, in the order and with the damage sound of the native Ice Bolt TriggerShot", () => {
    const iceBolt = calls.find(call => call.caseName === "Ice Bolt 1184, hit list [0]")!;
    expect(iceBolt.events.find(event => event.event === "Action_Attack" && event.value === "enter")).toMatchObject({ critical: 1, target: "primary" });
    const actionAttack = iceBolt.events.slice(iceBolt.events.findIndex(event => event.event === "Action_Attack" && event.value === "enter"),
      iceBolt.events.findIndex(event => event.event === "Action_Attack" && event.value === "leave"));
    const nativeSounds = actionAttack.filter(event => event.event === "sound started").map(event => ({ on: event.on, sound: String(event.value) }));
    expect(nativeSounds).toEqual([{ on: "primary", sound: "Sound SkillSound.critical_hit.critical_hit_02" }, { on: "primary", sound: "Sound MonSound.gremlin.gremlin_dmg_1" }]);
    expect(actionAttack.some(event => event.event === "sound getter" && event.value === "GetDefenseItemSound")).toBe(false);
    const scene = combatScene({ draws: [0, 0] });
    scene.combat.triggerShotActionAttack(castOf(iceBolt));
    const records = scene.combat.inspection().recent;
    expect(records.map(record => [record.role, record.pawnId, record.notify])).toEqual([["critical", scene.target.id, "TriggerShot"], ["damage", scene.target.id, "TriggerShot"]]);
    expect(scene.voices.map(voice => voice.key)).toEqual(["key:MonSound.gremlin_dmg_1"]);
  });

  it("names why a TriggerShot runs no Action_Attack", () => {
    expect(triggerShotActionAttackOf(castOf({ firstShortList: [], primaryTarget: "primary" }), everyTargetPresent)).toEqual({ status: "skipped", reason: "trigger-shot-first-short-list-empty" });
    expect(triggerShotActionAttackOf(castOf({ firstShortList: [1], primaryTarget: "primary" }), everyTargetPresent)).toEqual({ status: "skipped", reason: "trigger-shot-first-short-not-zero:1" });
    expect(triggerShotActionAttackOf(castOf({ firstShortList: [0], primaryTarget: null }), everyTargetPresent)).toEqual({ status: "skipped", reason: "trigger-shot-primary-target-absent" });
  });

  it("lists the unbuilt critical sound and plays the target damage sound, with no defense record, and records why a skipped TriggerShot plays nothing, a gone primary included", () => {
    const scene = combatScene({ draws: [0, 0] });
    scene.combat.triggerShotActionAttack(castOf({ firstShortList: [0], primaryTarget: "primary" }));
    expect(scene.records()).toEqual([["critical", "listed", "equipped-item-bundles-not-built:[EtcSound] CriticalSound"],
      ["damage", "played", expect.stringContaining("npcgrp.damage_sound")]]);
    expect(scene.combat.inspection().triggerShotActionAttackRoute).toEqual({ name: "agent-trigger-shot-action-attack-on-first-short-zero", detail: triggerShotActionAttackSource });
    expect(scene.combat.inspection().namedGaps.map(gap => gap.name)).not.toContain("agent-trigger-shot-action-attack-unported");
    const skipped = combatScene({ draws: [] });
    skipped.combat.triggerShotActionAttack(castOf({ firstShortList: [], primaryTarget: "primary" }));
    expect(skipped.records()).toEqual([["attack", "skipped", "trigger-shot-first-short-list-empty"]]);
    expect(skipped.voices).toEqual([]);
    const gone = combatScene({ draws: [] });
    gone.combat.triggerShotActionAttack({ ...castOf({ firstShortList: [0], primaryTarget: "primary" }), targetId: "npc-despawned" });
    expect(gone.records()).toEqual([["attack", "skipped", "trigger-shot-primary-target-gone:npc-despawned"]]);
  });

  it("runs Action_Attack on every shot stage of an agent-path cast and on no init stage, no legacy-path shot and no unavailable stages", () => {
    const listeners: ((notice: SkillCastStageNotice) => void)[] = [];
    const stages = { subscribeStages: (listener: (notice: SkillCastStageNotice) => void) => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } };
    const paths = new Map<number, SkillEffectDispatchPath>([[1184, agentDispatchPath], [3, legacyDispatchPath]]);
    const ran: SkillCastEvent[] = [];
    const unfollow = followTriggerShotActionAttacks(stages, skill => paths.get(skill.skillId)!, cast => { ran.push(cast); });
    const iceBolt = castOf({ firstShortList: [0], primaryTarget: "primary" }), powerStrike = { ...iceBolt, skillId: 3 };
    const notify = (notice: SkillCastStageNotice) => { for (const listener of [...listeners]) listener(notice); };
    notify({ event: iceBolt, transition: initTransition });
    notify({ event: iceBolt, transition: shotTransition });
    notify({ event: iceBolt, transition: shotTransition });
    notify({ event: powerStrike, transition: shotTransition });
    notify({ event: iceBolt, stagesUnavailable: "skill-anim-token-undecoded:D" });
    expect(ran).toEqual([iceBolt, iceBolt]);
    unfollow();
    notify({ event: iceBolt, transition: shotTransition });
    expect(ran).toHaveLength(2);
  });
});
