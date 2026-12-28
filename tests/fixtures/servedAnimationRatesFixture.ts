import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseNativeAnimationRates, type NativeAnimationRates } from "../../src/assets/native/nativeProfileAnimationRates";

interface GeneratedPlayerProfileFixture {
  readonly profile: { readonly animationRates: unknown };
}

interface GeneratedNpcManifestFixture {
  readonly manifest: { readonly profiles: readonly { readonly id: string; readonly animationRates: unknown }[] };
}

function readGeneratedFixture<Fixture>(path: string): Fixture {
  return JSON.parse(readFileSync(resolve(path), "utf8")) as Fixture;
}

export const servedMFighterAnimationRates: NativeAnimationRates = parseNativeAnimationRates(
  readGeneratedFixture<GeneratedPlayerProfileFixture>("tests/fixtures/players/served-character-0-player-profile-with-rates.json").profile.animationRates,
  "Generated MFighter profile");

export const syntheticSectionAnimationRates: NativeAnimationRates = parseNativeAnimationRates(
  readGeneratedFixture<GeneratedNpcManifestFixture>("tests/fixtures/npcs/served-npc-animation-families-manifest.json").manifest.profiles
    .find(profile => profile.id === "npc:21622")!.animationRates, "Generated synthetic_fox profile");
