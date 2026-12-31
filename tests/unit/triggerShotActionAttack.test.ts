import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { triggerShotActionAttackOf, triggerShotActionAttackSource } from "../../src/audio/triggerShotActionAttack";
import type { SkillCastEvent } from "../../src/audio/spawnedActorCombatSounds";
import { combatScene } from "./support/spawnedActorCombatScene";
import { agentDispatchPath, initTransition, powerStrikeCast, settle, shotTransition, wireSounds } from "./support/skillSoundStagesHarness";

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

const castOf = (call: Pick<TriggerShotCall, "firstShortList" | "primaryTarget">): SkillCastEvent => ({ type: "skill-cast", casterId: "local-player", skillId: 1184,
  level: 1, hitTimeMilliseconds: 3100, magicSkillUseFirstShortList: call.firstShortList, ...call.primaryTarget === null ? {} : { targetId: "npc-20001-1" } });

describe(`TriggerShot Action_Attack (${triggerShotActionAttackSource})`, () => {
  const calls = triggerShotCalls();

  it("runs Action_Attack on exactly the TriggerShot calls of events.json whose first short list starts with 0, the primary target set", () => {
    expect(calls).toHaveLength(20);
    for (const call of calls) {
      const nativeRan = call.events.some(event => event.event === "Action_Attack" && event.value === "enter");
      expect(triggerShotActionAttackOf(castOf(call)).status === "runs", call.caseName).toBe(nativeRan);
    }
    expect(calls.filter(call => call.events.some(event => event.event === "Action_Attack" && event.value === "enter")).map(call => call.caseName))
      .toEqual(["Ice Bolt 1184, hit list [0]", "skill 100, hit list [0]", "trail, 1237, caster moves"]);
  });

  it("forces the critical branch, plays the critical then the damage sound on the primary, then the stage 2 sounds, and never the defense sound", () => {
    const iceBolt = calls.find(call => call.caseName === "Ice Bolt 1184, hit list [0]")!;
    expect(iceBolt.events.find(event => event.event === "Action_Attack" && event.value === "enter")).toMatchObject({ critical: 1 });
    const order = iceBolt.events.filter(event => event.event === "sound started" || event.event === "sound getter" || event.event === "PlaySkillSound")
      .map(event => event.event === "PlaySkillSound" ? `PlaySkillSound ${String(event.value)}` : `${event.event} on ${event.on}`);
    expect(order).toEqual(["sound started on primary", "sound getter on primary", "sound started on primary", "PlaySkillSound 2", "sound started on caster",
      "sound started on caster"]);
    expect(iceBolt.events.some(event => event.event === "sound getter" && event.value === "GetDefenseItemSound")).toBe(false);
  });

  it("names why a TriggerShot runs no Action_Attack", () => {
    expect(triggerShotActionAttackOf(castOf({ firstShortList: [], primaryTarget: "primary" }))).toEqual({ status: "skipped", reason: "trigger-shot-first-short-list-empty" });
    expect(triggerShotActionAttackOf(castOf({ firstShortList: [1], primaryTarget: "primary" }))).toEqual({ status: "skipped", reason: "trigger-shot-first-short-not-zero:1" });
    expect(triggerShotActionAttackOf(castOf({ firstShortList: [0], primaryTarget: null }))).toEqual({ status: "skipped", reason: "trigger-shot-primary-target-absent" });
  });

  it("lists the unbuilt critical sound and plays the target damage sound, with no defense record", () => {
    const scene = combatScene({ draws: [0, 0] });
    scene.combat.triggerShotActionAttack(castOf({ firstShortList: [0], primaryTarget: "primary" }));
    expect(scene.records().map(([role, outcome, detail]) => [role, outcome, role === "critical" ? detail : expect.any(String)])).toEqual([
      ["critical", "listed", "equipped-item-bundles-not-built:[EtcSound] CriticalSound"], ["damage", "played", expect.any(String)]]);
    expect(scene.combat.inspection().namedGaps.map(gap => gap.name)).not.toContain("agent-trigger-shot-action-attack-unported");
    const skipped = combatScene({ draws: [] });
    skipped.combat.triggerShotActionAttack(castOf({ firstShortList: [], primaryTarget: "primary" }));
    expect(skipped.records()).toEqual([["attack", "skipped", "trigger-shot-first-short-list-empty"]]);
    expect(skipped.voices).toEqual([]);
  });

  it("calls Action_Attack before the stage 2 sounds of each agent TriggerShot, and never on the SkillEffectShot path", async () => {
    const calledWith: { readonly cast: SkillCastEvent; readonly voicesBefore: number }[] = [];
    const agent = wireSounds({ effectDispatchPath: () => agentDispatchPath, triggerShotActionAttack: vi.fn(cast => { calledWith.push({ cast, voicesBefore: agent.voices.length }); }) });
    agent.cast();
    await settle();
    agent.stage(initTransition);
    const voicesAfterCasting = agent.voices.length;
    agent.stage(shotTransition);
    agent.stage(shotTransition);
    expect(calledWith).toEqual([{ cast: powerStrikeCast, voicesBefore: voicesAfterCasting }, { cast: powerStrikeCast, voicesBefore: expect.any(Number) }]);
    expect(agent.voices.length).toBeGreaterThan(voicesAfterCasting);
    const legacyHook = vi.fn();
    const legacy = wireSounds({ triggerShotActionAttack: legacyHook });
    legacy.cast();
    await settle();
    legacy.stage(initTransition);
    legacy.stage(shotTransition);
    expect(legacyHook).not.toHaveBeenCalled();
  });
});
