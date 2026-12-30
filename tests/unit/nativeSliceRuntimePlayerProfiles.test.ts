import { baseRuntimeSettings, runtimeBoundaryMocks, useNativeSliceRuntimeHarness } from "../support/nativeSliceRuntimeHarness";
import { describe, expect, it } from "vitest";
import {
  servedCharacterEightModel, servedCharacterEightPlayerProfile, servedCharacterOneModel, servedCharacterOnePlayerProfile, servedCharacterZeroPlayerProfile,
} from "../support/nativeActorCatalogFixtures";
import { nativeSandboxConfiguration } from "../../src/runtime/nativeSandboxConfiguration";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";

async function selectServedProfile(profile: typeof servedCharacterZeroPlayerProfile, model: AssetPackage) {
  const catalog = await runtimeBoundaryMocks.load(); runtimeBoundaryMocks.load.mockClear();
  runtimeBoundaryMocks.load.mockResolvedValueOnce({ ...catalog, playerProfile: profile,
    playerProfiles: new Map([[servedCharacterZeroPlayerProfile.id, servedCharacterZeroPlayerProfile], [profile.id, profile]]),
    models: new Map([[profile.catalogId, model]]) });
}

describe("native slice runtime player profiles", () => {
  const harness = useNativeSliceRuntimeHarness();
  const { stops, startRuntime } = harness;

  it("defaults to the served character-0 profile and plays its sourced clips with no starting equipment", async () => {
    expect(nativeSandboxConfiguration.playerProfileId).toBe("character-0");
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    expect(runtimeBoundaryMocks.load.mock.calls[0]![1]).toBe("character-0");
    const profiles = runtimeBoundaryMocks.factory.mock.calls[0]![0];
    expect([...profiles.keys()]).toEqual(["native-player:character-0"]);
    const actor = profiles.get("native-player:character-0");
    expect(actor).not.toHaveProperty("clips");
    expect(actor.localPlayerAnimationOwners.meleeAttack).toEqual(expect.objectContaining({ runOnAttack: expect.any(Function) as unknown,
      tickNativeActionProcess: expect.any(Function) as unknown }));
    expect(window.__nativeSlice!.snapshot().meleeAttack).toMatchObject({ attacks: 0, last: null, lastPlayAnim: null });
    expect(actor.actorScale.asArray()).toEqual([...servedCharacterZeroPlayerProfile.actorScale]);
    expect(actor).not.toHaveProperty("upperItems");
    expect(actor.boneAnchorProfile).toBe(servedCharacterZeroPlayerProfile);
    expect(actor.armorProfile).toBe(servedCharacterZeroPlayerProfile);
    expect(actor.weaponAttach.collision).toEqual({ collisionRadius: servedCharacterZeroPlayerProfile.collisionRadius,
      collisionHeight: servedCharacterZeroPlayerProfile.collisionHeight });
    const player = runtimeBoundaryMocks.uis[0]!.adapter.getInitialState().find(entity => entity.id === "local-player")!;
    expect(player).toMatchObject({ appearanceId: "native-player:character-0", displayName: "LineageWarrior.MFighter" });
    expect(player.equipment).toBeUndefined();
    expect(runtimeBoundaryMocks.uis[0]!.adapter.speedProfile).toMatchObject({ isSourced: true, walkSourceUnitsPerSecond: 80, runSourceUnitsPerSecond: 115 });
  });

  it.each(["query", "settings"])("uses the selected served female fighter through %s without male clip substitution", async selection => {
    await selectServedProfile(servedCharacterOnePlayerProfile, servedCharacterOneModel);
    Object.assign(window, { location: { search: selection === "query" ? "?character=character-1" : "" } });
    stops.push(await startRuntime({ ...baseRuntimeSettings, playerProfileId: selection === "settings" ? servedCharacterOnePlayerProfile.id : servedCharacterZeroPlayerProfile.id },
      new AbortController().signal));
    expect(runtimeBoundaryMocks.load.mock.calls[0]![1]).toBe(servedCharacterOnePlayerProfile.id);
    const profiles = runtimeBoundaryMocks.factory.mock.calls[0]![0], actor = profiles.get("native-player:character-1");
    expect(actor).not.toHaveProperty("clips"); expect(actor.asset).toBe(servedCharacterOneModel);
    expect(profiles.has("native-player:character-0")).toBe(false);
    expect(window.__nativeSlice!.snapshot().playerProfile).toEqual(servedCharacterOnePlayerProfile);
    expect(window.__nativeSlice!.snapshot().servedPlayerProfiles).toContainEqual(servedCharacterOnePlayerProfile);
    expect(runtimeBoundaryMocks.uis[0]!.adapter.getInitialState().find(entity => entity.id === "local-player"))
      .toMatchObject({ appearanceId: "native-player:character-1", displayName: "LineageWarrior.FFighter" });
    expect(runtimeBoundaryMocks.uis[0]!.adapter.speedProfile.isSourced).toBe(true);
  });

  it("starts a served class without a sourced server speed as speed-unresolved, walking on its native walk alias", async () => {
    await selectServedProfile(servedCharacterEightPlayerProfile, servedCharacterEightModel);
    Object.assign(window, { location: { search: "?character=character-8" } });
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    const actor = runtimeBoundaryMocks.factory.mock.calls[0]![0].get("native-player:character-8");
    expect(actor).not.toHaveProperty("clips"); expect(actor.armorProfile).toBe(servedCharacterEightPlayerProfile);
    const adapter = runtimeBoundaryMocks.uis[0]!.adapter;
    expect(adapter.speedProfile).toEqual({ isSourced: false, playerClass: "LineageWarrior.MMagic",
      source: "speed unresolved for LineageWarrior.MMagic: no sourced server speed is recorded for this class" });
    adapter.dispatch({ type: "set-locomotion", mode: "walk" });
    expect(adapter.getInitialState().find(entity => entity.id === "local-player")!.locomotion).toBe("walk");
  });

  it("names no default material for the override, so enabling it without a source material refuses to start", async () => {
    await expect(startRuntime({ ...baseRuntimeSettings, materialOverrideEnabled: true, materialRoughness: .5 }, new AbortController().signal))
      .rejects.toThrow("The native material override is enabled without a source material; name one that the served character model retains.");
    stops.push(await startRuntime({ ...baseRuntimeSettings, materialOverrideEnabled: true, materialRoughness: .5,
      materialSource: "MFighter.UpBody.MFighter_m001_t02_u" }, new AbortController().signal));
    expect(window.__nativeSlice!.snapshot().materialOverride).toMatchObject({ enabled: true, sourceMaterial: "MFighter.UpBody.MFighter_m001_t02_u" });
  });
});
