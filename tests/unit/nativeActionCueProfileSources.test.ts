import { afterEach, describe, expect, it, vi } from "vitest";
import { createNativeActionCuePreview, humanSpecialAttackCueClipOfProfile, type NativeActionCuePreview,
  type NativeActionCuePreviewOptions } from "../../src/audio/nativeActionCuePreview";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { WorldAudioPlaybackReceipt } from "../../src/audio/WorldAudioMixer";
import { nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { servedCharacterEightPlayerProfile, servedCharacterOnePlayerProfile, servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";

const previews: NativeActionCuePreview[] = [];
afterEach(() => { for (const preview of previews.splice(0)) preview.dispose(); });

function silentMixer() {
  return { register: vi.fn<(key: string, bytes: Uint8Array) => void>(), release: vi.fn<(key: string) => void>(), stopOwner: vi.fn<(owner: string) => void>(),
    play: vi.fn<(key: string, owner: string, offsetSeconds?: number) => WorldAudioPlaybackReceipt | null>(() => null) };
}

async function coverageOf(options: NativeActionCuePreviewOptions, assets: ReadonlyMap<string, AssetPackage> = new Map()) {
  const preview = await createNativeActionCuePreview(assets, silentMixer(), options);
  previews.push(preview);
  return preview.inspection();
}

const clipsOf = (inspection: Awaited<ReturnType<typeof coverageOf>>) => inspection.coverage.map(row => [row.assetId, row.clip]);

describe("action cue sources keyed on the served profile clips and source identity", () => {
  it("selects the death and attack cue sources the served character-0 profile clips bind, and the special attack only on opt-in", async () => {
    expect(clipsOf(await coverageOf({ activeProfiles: [servedCharacterZeroPlayerProfile] }))).toEqual([
      ["interlude:assembly:character-0", "Death_MFighter"], ["interlude:assembly:character-0", "Atk01_Hand_MFighter"]]);
    expect(clipsOf(await coverageOf({ activeProfiles: [servedCharacterZeroPlayerProfile], includeHumanSpecialAttackCues: true }))).toEqual([
      ["interlude:assembly:character-0", "Death_MFighter"], ["interlude:assembly:character-0", "Atk01_Hand_MFighter"],
      ["interlude:assembly:character-0", "SpAtk01_1HS_MFighter"]]);
  });

  it("selects the female sources for the served character-1 profile and none for a profile of another source mesh", async () => {
    expect(clipsOf(await coverageOf({ activeProfiles: [servedCharacterOnePlayerProfile], includeHumanSpecialAttackCues: true }))).toEqual([
      ["interlude:assembly:character-1", "Death_FFighter"], ["interlude:assembly:character-1", "Atk01_Hand_FFighter"],
      ["interlude:assembly:character-1", "SpAtk01_1HS_FFighter"]]);
    expect((await coverageOf({ activeProfiles: [servedCharacterEightPlayerProfile], includeHumanSpecialAttackCues: true })).coverage).toEqual([]);
  });

  it("drops a source whose clip the profile does not bind and lists a repeated profile once", async () => {
    const deathRebound = { ...servedCharacterZeroPlayerProfile, clips: { ...servedCharacterZeroPlayerProfile.clips, death: "DeathWait_MFighter" } };
    expect(clipsOf(await coverageOf({ activeProfiles: [deathRebound] }))).toEqual([["interlude:assembly:character-0", "Atk01_Hand_MFighter"]]);
    expect(clipsOf(await coverageOf({ activeProfiles: [servedCharacterZeroPlayerProfile, servedCharacterZeroPlayerProfile] }))).toEqual([
      ["interlude:assembly:character-0", "Death_MFighter"], ["interlude:assembly:character-0", "Atk01_Hand_MFighter"]]);
  });

  it("admits no cue when the profile archive is missing or is another asset", async () => {
    const missing = await coverageOf({ activeProfiles: [servedCharacterZeroPlayerProfile] });
    expect(missing.available).toBe(0);
    expect(missing.diagnostics.map(row => row.reason)).toEqual(["Missing catalog asset: character-model:0", "Missing catalog asset: character-model:0"]);
    const other = await coverageOf({ activeProfiles: [servedCharacterZeroPlayerProfile] },
      new Map([[servedCharacterZeroPlayerProfile.catalogId, await nativeVisualFixture()]]));
    expect(other.available).toBe(0);
    expect(other.diagnostics.map(row => row.reason)).toEqual(["Source asset identity mismatch", "Source asset identity mismatch"]);
  });

  it("names the special attack clip only for a profile of a pinned special attack source", () => {
    expect(humanSpecialAttackCueClipOfProfile(servedCharacterZeroPlayerProfile)).toBe("SpAtk01_1HS_MFighter");
    expect(humanSpecialAttackCueClipOfProfile(servedCharacterOnePlayerProfile)).toBe("SpAtk01_1HS_FFighter");
    expect(humanSpecialAttackCueClipOfProfile(servedCharacterEightPlayerProfile)).toBeNull();
  });
});
