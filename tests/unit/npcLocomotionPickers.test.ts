import { describe, expect, it } from "vitest";
import { npcHandItemPresetLabel, npcHandItemPresets } from "../../src/ui/devSheet/npcHandItemPresets";
import type { SandboxSpawnedNpcs } from "../../src/ui/devSheet/sandboxPickerHost";
import { fire } from "./support/miniDom";
import { createPickerHarness, type MountedPicker } from "./support/sandboxPickerHarness";

const harness = createPickerHarness();
const rw2NpcCaseOfRow = (row: number) => npcHandItemPresets.find(preset => preset.rw2NpcRow === row)!;

function chooseSelectOption(picker: MountedPicker, testId: string, value: string): void {
  const select = picker.byTestId(testId)!.querySelector("select")!;
  select.value = value;
  fire(select, "change");
}

function spawnedNpcsOf(entityIds: () => readonly string[]): SandboxSpawnedNpcs {
  return { entityIds, variables: entityId => [{ name: `${entityId}.gait`, value: () => "walk (OnChangeMoveType)", status: "native" }] };
}

describe("NPC spawn picker move type and hand items", () => {
  it("lists the thirteen live rw2-npc hand cases of npc 30001 by row, with their item ids and live CurWeaponType", () => {
    const picker = harness.mountPicker("spawn");
    expect(picker.optionTexts("sandbox-spawn-npc-hand-preset")).toEqual(["Typed item ids", ...npcHandItemPresets.map(npcHandItemPresetLabel)]);
    expect(npcHandItemPresets.map(preset => preset.rw2NpcRow)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    expect(npcHandItemPresetLabel(rw2NpcCaseOfRow(14))).toBe("rw2-npc row 14: right bow (R 13, L 0, live CurWeaponType 5)");
  });

  it("spawns with the chosen move type and sends only the hand items that are not 0", async () => {
    const picker = harness.mountPicker("spawn");
    await picker.submit("sandbox-spawn-npc", { npcId: "30001" });
    picker.byTestId("sandbox-spawn-npc-move-type-option-walk")!.click();
    chooseSelectOption(picker, "sandbox-spawn-npc-hand-preset", "20");
    expect([picker.byTestId("sandbox-spawn-npc-rightHandItemId")!.value, picker.byTestId("sandbox-spawn-npc-leftHandItemId")!.value]).toEqual(["1", "18"]);
    await picker.submit("sandbox-spawn-npc", { npcId: "30001" });
    chooseSelectOption(picker, "sandbox-spawn-npc-hand-preset", "15");
    await picker.submit("sandbox-spawn-npc", { npcId: "30001" });
    await picker.submit("sandbox-spawn-npc", { npcId: "30001", rightHandItemId: "7826", leftHandItemId: "0" });
    expect(picker.fakeHost.dispatched).toEqual([
      { type: "spawn-npc", npcId: 30001, locomotion: "run" },
      { type: "spawn-npc", npcId: 30001, locomotion: "walk", rightHandItemId: 1, leftHandItemId: 18 },
      { type: "spawn-npc", npcId: 30001, locomotion: "walk", leftHandItemId: 13 },
      { type: "spawn-npc", npcId: 30001, locomotion: "walk", rightHandItemId: 7826 },
    ]);
    const variables = picker.variables("sandbox-spawn-npc-hand-preset");
    expect(variables.find(variable => variable.name === "sandbox.spawn.moveType")?.value()).toBe("walk");
    expect(variables.find(variable => variable.name === "sandbox.spawn.handPreset")?.source).toContain("rw2-npc.jsonl ba8c14ef");
  });

  it("refuses a hand item id that is not a whole number", async () => {
    const picker = harness.mountPicker("spawn");
    await picker.submit("sandbox-spawn-npc", { npcId: "30001", rightHandItemId: "-1" });
    expect(picker.message("sandbox-spawn-npc").textContent).toBe("Right hand item ID must be a whole number of at most 9 digits.");
    expect(picker.fakeHost.dispatched).toEqual([]);
  });
});

describe("NPC locomotion picker", () => {
  it("dispatches set-move-type, run in place, stand in place, die and revive for the newest spawned NPC", () => {
    const picker = harness.mountPicker("npc-locomotion", { spawnedNpcs: spawnedNpcsOf(() => ["npc-30001-1", "npc-30001-2"]) });
    expect(picker.optionTexts("sandbox-npc-locomotion-npc")).toEqual(["npc-30001-1", "npc-30001-2"]);
    picker.byTestId("sandbox-npc-locomotion-change-move-type")!.click();
    picker.byTestId("sandbox-npc-locomotion-move-type-option-run")!.click();
    picker.byTestId("sandbox-npc-locomotion-change-move-type")!.click();
    expect(picker.note("sandbox-npc-locomotion-note")).toBe("set-move-type run sent for npc-30001-2");
    for (const suffix of ["run-in-place", "stand-in-place", "die", "revive"]) picker.byTestId(`sandbox-npc-locomotion-${suffix}`)!.click();
    expect(picker.fakeHost.dispatched).toEqual([
      { type: "set-move-type", entityId: "npc-30001-2", mode: "walk" }, { type: "set-move-type", entityId: "npc-30001-2", mode: "run" },
      { type: "set-animation", animation: "run", entityId: "npc-30001-2" }, { type: "set-animation", animation: "idle", entityId: "npc-30001-2" },
      { type: "die", entityId: "npc-30001-2" }, { type: "revive", entityId: "npc-30001-2" },
    ]);
  });

  it("attacks the selected entity with the chosen NPC as attacker, the entered flags byte and the soulshot switch, deriving no outcome", async () => {
    const picker = harness.mountPicker("npc-locomotion", { spawnedNpcs: spawnedNpcsOf(() => ["npc-30001-1", "npc-30001-2"]), selectedEntityId: "local-player" });
    expect(picker.byTestId("sandbox-npc-locomotion-attack-flags")!.value).toBe("0");
    await picker.submit("sandbox-npc-locomotion-attack", {});
    fire(picker.byTestId("sandbox-npc-locomotion-attack-soulshot")!.querySelector('[role="switch"]')!, "click");
    await picker.submit("sandbox-npc-locomotion-attack", { flags: "160" });
    expect(picker.fakeHost.dispatched).toEqual([
      { type: "attack", attackerId: "npc-30001-2", targetId: "local-player", flags: 0, soulshot: false },
      { type: "attack", attackerId: "npc-30001-2", targetId: "local-player", flags: 160, soulshot: true }]);
    expect(picker.note("sandbox-npc-locomotion-note")).toBe("attack sent from npc-30001-2 to local-player with flags 160, soulshot on");
    expect(picker.variables("sandbox-npc-locomotion-attack").map(variable => [variable.name, variable.value()])).toEqual([
      ["npcLocomotion.attack.target", "local-player"], ["npcLocomotion.attack.flags", "160"], ["npcLocomotion.attack.soulshot", "true"],
      ["npc-30001-2.gait", "walk (OnChangeMoveType)"]]);
  });

  it("names a missing NPC or a missing selected target on attack and dispatches nothing", async () => {
    let entityIds: readonly string[] = [];
    const picker = harness.mountPicker("npc-locomotion", { spawnedNpcs: spawnedNpcsOf(() => entityIds) });
    await picker.submit("sandbox-npc-locomotion-attack", {});
    expect(picker.note("sandbox-npc-locomotion-note")).toBe("No NPC is spawned.");
    entityIds = ["npc-20001-1"];
    picker.byTestId("sandbox-npc-locomotion-reread")!.click();
    await picker.submit("sandbox-npc-locomotion-attack", {});
    expect(picker.note("sandbox-npc-locomotion-note")).toBe("No selected target: tap or click an entity first.");
    expect(picker.fakeHost.dispatched).toEqual([]);
  });

  it("names the handler on each hover card and reads the chosen NPC's live locomotion rows", () => {
    const picker = harness.mountPicker("npc-locomotion", { spawnedNpcs: spawnedNpcsOf(() => ["npc-30001-1"]) });
    const variablesOf = (suffix: string) => picker.variables(`sandbox-npc-locomotion-${suffix}`);
    expect(variablesOf("change-move-type").map(variable => [variable.name, variable.value()])).toEqual([
      ["npcLocomotion.event", "set-move-type emits change-move-type with the chosen move type"], ["npcLocomotion.handler", "OnChangeMoveType 0x10489080"],
      ["npc-30001-1.gait", "walk (OnChangeMoveType)"]]);
    expect(variablesOf("die").find(variable => variable.name === "npcLocomotion.handler")?.value()).toBe("OnDie 0x10490b50");
    expect(variablesOf("run-in-place").find(variable => variable.name === "npcLocomotion.handler")?.value()).toBe("UpdateMovementAnimation 0x10624cc0 moving path");
  });

  it("disables every button and names the missing NPC until one spawns, then keeps the chosen NPC on a reread", () => {
    let entityIds: readonly string[] = [];
    const picker = harness.mountPicker("npc-locomotion", { spawnedNpcs: spawnedNpcsOf(() => entityIds) });
    expect(picker.byTestId("sandbox-npc-locomotion-die")!.disabled).toBe(true);
    expect(picker.note("sandbox-npc-locomotion-note")).toBe("No NPC is spawned.");
    entityIds = ["npc-20001-1", "npc-30001-2"];
    picker.byTestId("sandbox-npc-locomotion-reread")!.click();
    chooseSelectOption(picker, "sandbox-npc-locomotion-npc", "npc-20001-1");
    entityIds = ["npc-20001-1", "npc-30001-2", "npc-30001-3"];
    picker.byTestId("sandbox-npc-locomotion-reread")!.click();
    picker.byTestId("sandbox-npc-locomotion-die")!.click();
    expect(picker.fakeHost.dispatched).toEqual([{ type: "die", entityId: "npc-20001-1" }]);
  });
});
