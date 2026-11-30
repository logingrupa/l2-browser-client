import { baseRuntimeSettings, runtimeBoundaryMocks, useNativeSliceRuntimeHarness } from "../support/nativeSliceRuntimeHarness";
import { describe, expect, it } from "vitest";
import { servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import { nativeSandboxConfiguration } from "../../src/runtime/nativeSandboxConfiguration";

const servedFemaleFighterProfile = { ...servedCharacterZeroPlayerProfile, id: "character-1", name: "LineageWarrior.FFighter", catalogId: "character-model:1",
  assetId: "interlude:assembly:character-1", sourceObject: "Fighter.FFighter_m001_u", chargrpIndex: 1, collisionRadius: 8, collisionHeight: 23.5,
  clips: { idle: "Wait_Hand_FFighter", run: "Run_Hand_FFighter", attack: "Atk01_Hand_FFighter", death: "Death_FFighter" } };
const servedMysticProfile = { ...servedCharacterZeroPlayerProfile, id: "character-8", name: "LineageWarrior.MMagic", catalogId: "character-model:8",
  assetId: "interlude:assembly:character-8", chargrpIndex: 8, collisionRadius: 7.5, collisionHeight: 22.8,
  clips: { idle: "Wait_Hand_MMagic", walk: "Walk_Hand_MMagic", run: "Run_Hand_MMagic", attack: "Atk01_Hand_MMagic", death: "Death_MMagic" } };

async function selectServedProfile(profile: typeof servedCharacterZeroPlayerProfile) {
  const catalog = await runtimeBoundaryMocks.load(); runtimeBoundaryMocks.load.mockClear();
  const body = {};
  runtimeBoundaryMocks.load.mockResolvedValueOnce({ ...catalog, playerProfile: profile,
    playerProfiles: new Map([[servedCharacterZeroPlayerProfile.id, servedCharacterZeroPlayerProfile], [profile.id, profile]]),
    models: new Map([[profile.catalogId, body], ["musveren:0", catalog.models.get("musveren:0")]]) });
  return body;
}

describe("native slice runtime player profiles", () => {
  const harness = useNativeSliceRuntimeHarness();
  const { stops, startRuntime } = harness;

  it("defaults to the served character-0 profile and plays its sourced clips with no starting equipment", async () => {
    expect(nativeSandboxConfiguration.playerProfileId).toBe("character-0");
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    expect(runtimeBoundaryMocks.load.mock.calls[0]![1]).toBe("character-0");
    const profiles = runtimeBoundaryMocks.factory.mock.calls[0]![0];
    expect([...profiles.keys()]).toEqual(["native-player:character-0", "native-musveren"]);
    const actor = profiles.get("native-player:character-0");
    expect(actor.clips).toMatchObject(servedCharacterZeroPlayerProfile.clips);
    expect(actor.clips.idle).toBe("Wait_Hand_MFighter");
    expect(actor.actorScale.asArray()).toEqual([...servedCharacterZeroPlayerProfile.actorScale]);
    expect(actor.upperItems.size).toBe(0);
    expect(actor.generatedProfile).toBe(servedCharacterZeroPlayerProfile);
    const player = runtimeBoundaryMocks.uis[0]!.adapter.getInitialState().find(entity => entity.id === "local-player")!;
    expect(player).toMatchObject({ appearanceId: "native-player:character-0", displayName: "LineageWarrior.MFighter" });
    expect(player.equipment).toBeUndefined();
    expect(runtimeBoundaryMocks.uis[0]!.adapter.speedProfile).toMatchObject({ isSourced: true, walkSourceUnitsPerSecond: 80, runSourceUnitsPerSecond: 115 });
  });

  it.each(["query", "authored"])("uses the selected served female fighter through %s without male clip substitution", async selection => {
    const body = await selectServedProfile(servedFemaleFighterProfile);
    Object.assign(window, { location: { search: selection === "query" ? "?authored=1&character=character-1" : "" } });
    stops.push(await startRuntime({ ...baseRuntimeSettings, playerProfileId: selection === "authored" ? servedFemaleFighterProfile.id : servedCharacterZeroPlayerProfile.id },
      new AbortController().signal));
    expect(runtimeBoundaryMocks.load.mock.calls[0]![1]).toBe(servedFemaleFighterProfile.id);
    const profiles = runtimeBoundaryMocks.factory.mock.calls[0]![0], actor = profiles.get("native-player:character-1");
    expect(actor.clips).toEqual(servedFemaleFighterProfile.clips); expect(actor.asset).toBe(body);
    expect(profiles.has("native-player:character-0")).toBe(false);
    expect(window.__nativeSlice!.snapshot().playerProfile).toEqual(servedFemaleFighterProfile);
    expect(runtimeBoundaryMocks.uis[0]!.adapter.getInitialState().find(entity => entity.id === "local-player"))
      .toMatchObject({ appearanceId: "native-player:character-1", displayName: "LineageWarrior.FFighter" });
    expect(runtimeBoundaryMocks.uis[0]!.adapter.speedProfile.isSourced).toBe(true);
  });

  it("starts a served class without a sourced server speed as speed-unresolved, walking on its native walk alias", async () => {
    await selectServedProfile(servedMysticProfile);
    Object.assign(window, { location: { search: "?character=character-8" } });
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    const actor = runtimeBoundaryMocks.factory.mock.calls[0]![0].get("native-player:character-8");
    expect(actor.clips).toMatchObject(servedMysticProfile.clips); expect(actor.upperItems.size).toBe(0);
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
