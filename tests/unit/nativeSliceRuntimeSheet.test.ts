import { baseRuntimeSettings, emptyNativeCatalog, runtimeBoundaryMocks, useNativeSliceRuntimeHarness } from "../support/nativeSliceRuntimeHarness";
import { describe, expect, it } from "vitest";
import { formerlyEditorAuthoredStatusLabel } from "../../src/scene/presentationConfiguration";
import { nativeSandboxConfiguration } from "../../src/runtime/nativeSandboxConfiguration";
import { footstepBaseLabel } from "../../src/audio/nativeFootstepNotifyRule";
import { defaultPhysicsVolume } from "../../src/runtime/footstepNotifyContext";
import { weaponAttachSelectorRule } from "../../src/assets/native/nativeWeaponAttachSlot";
import { armorPartRawBoneIndexRule } from "../../src/assets/native/NativeActor";

describe("native slice runtime developer sheet", () => {
  const harness = useNativeSliceRuntimeHarness();
  const { stops, startRuntime } = harness;

  it("lists the received sandbox settings and the scene presentation on the sheet with their provenance label", async () => {
    stops.push(await startRuntime({ ...baseRuntimeSettings, materialEntityId: "Received actor" }, new AbortController().signal));
    const sandboxVariables = runtimeBoundaryMocks.sheetGroups.get("sandbox-settings")!.variables!();
    expect(sandboxVariables.find(variable => variable.name === "sandbox.materialEntityId")!.value()).toBe("Received actor");
    expect(sandboxVariables.some(variable => variable.name.startsWith("sandbox.fighter"))).toBe(false);
    const presentationVariables = runtimeBoundaryMocks.sheetGroups.get("scene-presentation")!.variables!();
    expect(presentationVariables.some(variable => variable.name === "presentation.clearColor")).toBe(true);
    expect(presentationVariables.some(variable => variable.name.startsWith("presentation.fog."))).toBe(false);
    const [playerProfileIdVariable, ...presentationSandboxVariables] = sandboxVariables;
    expect(playerProfileIdVariable).toMatchObject({ name: "sandbox.playerProfileId", status: "presentation", source: nativeSandboxConfiguration.source.playerProfileIdChoice });
    for (const variable of [...presentationSandboxVariables, ...presentationVariables]) expect(variable.source?.endsWith(formerlyEditorAuthoredStatusLabel)).toBe(true);
  });

  it("starts the sandbox and reports a catalog index failure on the Sandbox tab instead of failing startup", async () => {
    runtimeBoundaryMocks.readCatalog.mockResolvedValue({ ...emptyNativeCatalog, models: [{ id: "musveren:0" }, { id: "musveren:0" }] });
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    expect(runtimeBoundaryMocks.registries).toHaveLength(1);
    expect(runtimeBoundaryMocks.sheetGroups.has("catalog-index")).toBe(true);
  });

  it("mounts the sandbox pickers and one native window layer, and releases the layer once with the runtime", async () => {
    const stop = await startRuntime(baseRuntimeSettings, new AbortController().signal);
    for (const pickerGroupId of ["tile", "spawn", "equip", "cast", "attack", "window", "clips"]) expect(runtimeBoundaryMocks.sheetGroups.has(pickerGroupId)).toBe(true);
    expect(runtimeBoundaryMocks.sandboxWindowLayer).toHaveBeenCalledOnce();
    expect(runtimeBoundaryMocks.releaseSandboxWindowLayer).not.toHaveBeenCalled();
    stop();
    stop();
    expect(runtimeBoundaryMocks.releaseSandboxWindowLayer).toHaveBeenCalledOnce();
  });

  it("reads the local pawn floor and physics volumes on the ground readout before any move type is served, and labels the gait not served", async () => {
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    expect(runtimeBoundaryMocks.uis[0]!.adapter.getInitialState().find(entity => entity.id === "local-player")!.locomotion).toBeUndefined();
    const groundReadout = runtimeBoundaryMocks.sheetReadouts.get("native-ground-readout")!;
    expect(groundReadout.value()).toBe(footstepBaseLabel({ kind: "none" }));
    const groundValues = new Map(groundReadout.variables!().map(variable => [variable.name, variable.value()]));
    expect(groundValues.get("ground.base")).toBe(footstepBaseLabel({ kind: "none" }));
    expect(groundValues.get("ground.footVolume")).toContain(defaultPhysicsVolume.name);
    expect(groundValues.get("ground.bodyVolume")).toContain(defaultPhysicsVolume.name);
    expect(groundValues.get("ground.servedGait")).toBe("not served");
  });

  it("lists one weapon attach line per render slot 10..13 with the drawn slot, the slot gap or empty", async () => {
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    const readout = runtimeBoundaryMocks.sheetReadouts.get("native-weapon-attach")!;
    expect(readout.value()).toBe("slot 10 · empty | slot 11 · empty | slot 12 · empty | slot 13 · empty");
    const [registry] = runtimeBoundaryMocks.registries;
    registry!.attachmentSnapshot.mockReturnValue([{ id: "render-slot:10", weaponAttach: { slot: 10, boneName: "NativeBone", boneProperty: "RightHandBone",
      itemId: 7826, meshElement: 0, scale: { value: 1, collisionRadius: 9, collisionHeight: 23 }, namedGaps: ["weapon-hide-right-hand-throw-unported"], matrix: null } }]);
    registry!.missingAssetDiagnostic.mockReturnValue("item:1103 gap: equipment-slot-meaning-undecoded:11; slot 13 item:20 gap: actor-default-unresolved:LeftArmBone");
    expect(readout.value()).toBe("slot 10 · NativeBone · scale 1 · RightHandBone · item 7826 · element 0 | slot 11 · empty | slot 12 · empty"
      + " | slot 13 · item:20 gap: actor-default-unresolved:LeftArmBone");
    const variables = new Map(readout.variables!().map(variable => [variable.name, variable]));
    expect([...variables.keys()].filter(name => name.startsWith("weapon.slot"))).toEqual(["weapon.slot10", "weapon.slot11", "weapon.slot12", "weapon.slot13"]);
    expect(variables.get("weapon.slot11")!.source).toBe(weaponAttachSelectorRule("object-id", 11));
    expect(variables.get("weapon.namedGaps")!.value()).toBe("weapon-hide-right-hand-throw-unported");
  });

  it("lists one armor line per render slot 0..3 with the bound armor, an empty cell or the default, and each slot's primary texture load kind", async () => {
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    const readout = runtimeBoundaryMocks.sheetReadouts.get("native-armor-slots")!;
    expect(readout.value()).toBe("no armor render slots");
    const slot = (renderSlot: number, fields: Record<string, unknown>) => ({ slot: renderSlot, status: "default", itemId: null, defaultSourceObject: null,
      catalogId: null, element: null, armorSourceObject: null, primaryTexture: null, primaryTextureLoad: null, materialZeroObject: null, gap: null, namedGaps: [],
      ...fields });
    const [registry] = runtimeBoundaryMocks.registries;
    registry!.armorRenderSlots.mockReturnValue([
      slot(0, { status: "bound", itemId: 1124, defaultSourceObject: "Fighter.MFighter_m001_b", catalogId: "interlude:item:1124:body-part:12:armor:0", element: 0,
        armorSourceObject: "Fighter.MFighter_m003_b", primaryTexture: "MFighter.MFighter_m003_t40_b", primaryTextureLoad: "survey-single-export",
        materialZeroObject: "MFighter.Boots.MFighter_m003_t40_b" }),
      slot(1, { status: "empty", itemId: 34, defaultSourceObject: "Fighter.MFighter_m001_l" }),
      slot(2, { status: "bound", itemId: 22, defaultSourceObject: "Fighter.MFighter_m001_u", catalogId: "interlude:item:22:body-part:10:armor:0",
        armorSourceObject: "Fighter.MFighter_m001_u", materialZeroObject: "MFighter.UpBody.MFighter_m001_t04_u" }),
      slot(3, { defaultSourceObject: "Fighter.MFighter_m001_g" })]);
    const item1124BootsLine = "slot 0 · Fighter.MFighter_m003_b · MFighter.Boots.MFighter_m003_t40_b · item 1124 · interlude:item:1124:body-part:12:armor:0"
      + " · texture load survey-single-export";
    expect(readout.value()).toBe(item1124BootsLine
      + " | slot 1 · empty cell · item 34 · Fighter.MFighter_m001_l hidden · no texture load"
      + " | slot 2 · Fighter.MFighter_m001_u · MFighter.UpBody.MFighter_m001_t04_u · item 22 · interlude:item:22:body-part:10:armor:0 · no texture load"
      + " | slot 3 · default Fighter.MFighter_m001_g · no texture load");
    const variables = new Map(readout.variables!().map(variable => [variable.name, variable]));
    expect([...variables.keys()]).toEqual(["armor.slot0", "armor.slot1", "armor.slot2", "armor.slot3", "armor.binding"]);
    expect(variables.get("armor.slot0")!.value()).toBe(item1124BootsLine);
    expect(variables.get("armor.binding")!.value()).toBe("2");
    expect(variables.get("armor.binding")!.source).toBe(armorPartRawBoneIndexRule);
  });

  it("adds no catalog index note when the index builds", async () => {
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    expect(runtimeBoundaryMocks.sheetGroups.has("catalog-index")).toBe(false);
  });
});
