import { createRandomStream, deriveStreamSeed } from "../shared/random";
import type { WorldEntity } from "../world/worldTypes";
import type { NativeCombatAudioBundle, NativeCombatRole, NativeCombatSelection, NativeCombatSoundSet } from "./loadNativeCombatAudio";
import { nativeCombatConfigNumberName } from "./nativeCombatConfigNumbers";

export interface CombatSoundSettings {
  readonly chancePercent: number;
  readonly volume: number;
  readonly radiusUnits: number;
  readonly source: string;
}

export type CombatSoundSettingsRead = CombatSoundSettings | { readonly reason: string };

export type AttackHitBranch = "miss" | "shield" | "critical" | "soulshot" | "defense";

export interface CombatNamedGap {
  readonly name: string;
  readonly detail: string;
}

const attackHitFlags = { miss: 0x80, shield: 0x40, critical: 0x20, soulshot: 0x10 } as const;
export const appRandPercentRange = 100;
const volumeByteDivisor = 255;
const characterSoundSection = "CharSound";

export const spawnedActorCombatNamedGaps: readonly CombatNamedGap[] = [
  { name: "cursed-weapon-level-source", detail: "The attacker bIsCursedWeapon (pawn+0x1820 mask 4) also selects SoulShotSound; the adapter supplies no cursed weapon level, so that branch is never taken." },
  { name: "riding-weapon-type", detail: "With RidePawn +0x718 set g is read from RidePawn+0x71d; the adapter supplies no riding state, so g is computed for an unmounted pawn." },
  { name: "soulshot-wire-argument-hop", detail: "The wire 0x10 bit to the Action_Attack soulshot argument hop is untraced (verified-ca1 Refuted :39); the soulshot branch is taken on wire 0x10 or the attack soulshot flag." },
  { name: "radius-attenuation", detail: "How USound::Audio vt+0x80 turns the radius into distance attenuation is not verified; sounds play at float32(Vol / 255) with no distance curve." },
  { name: "shield-defense-fallback", detail: "The 0x40 shield branch needs the target shield item (paperdoll slot 13, undecoded); it is listed and plays nothing, not the chargrp defense fallback." },
  { name: "equipped-item-bundles-not-built", detail: "weapongrp attackItem and shield, armorgrp defense and the [EtcSound] CriticalSound and SoulShotSound sounds are in no served bundle; their branches are listed." },
  { name: "attack-notify-volume-route-unverified", detail: "AttackItem and AttackVoice play at the attacker [CharSound] Vol and Radius (verified-ca1 Corrected :29 names the chargrp player path); the notify PlaySound arguments are not verified." },
  { name: "attack-voice-threshold-comparison-unverified", detail: "The AttackVoice getter rolls appRand() % 100 against the notify +0x40 threshold; the comparison is taken as the GetDamageSound one (play when r <= threshold, verified-ca1 :10), not verified for this getter." },
  { name: "attack-miss-sound-route-unverified", detail: "verified-ca1 only labels the 0x80 miss bit; a missed AttackShot is listed and plays no hit or damage sound." },
];

export const combatRandomSource = "appRand() is the session-seeded shared random stream (combat-sound domain); the native appRand range is not in verified-ca1 (presentation)";

export function sessionSeededAppRand(sessionSeed: number): () => number {
  const stream = createRandomStream(deriveStreamSeed(sessionSeed, "combat-sound", []));
  return () => stream.nextUint32();
}

export function nativeCombatGain(volume: number): number {
  return Math.fround(volume / volumeByteDivisor);
}

export function isNpcPawn(entity: Pick<WorldEntity, "npcId">): boolean {
  return entity.npcId !== undefined;
}

export function attackHitBranch(flags: number, soulshot: boolean): AttackHitBranch {
  if (flags & attackHitFlags.miss) return "miss";
  if (flags & attackHitFlags.shield) return "shield";
  if (flags & attackHitFlags.critical) return "critical";
  if (flags & attackHitFlags.soulshot || soulshot) return "soulshot";
  return "defense";
}

function actorSelectionOf(bundle: NativeCombatAudioBundle): NativeCombatSelection | null {
  const actorSelections = bundle.selections.filter(selection => selection.kind === "actor");
  return actorSelections.length === 1 ? actorSelections[0]! : null;
}

export function roleSoundSet(bundle: NativeCombatAudioBundle, role: NativeCombatRole): NativeCombatSoundSet | { readonly reason: string } {
  const selection = actorSelectionOf(bundle);
  if (!selection) return { reason: `combat-bundle-actor-selection-not-single:${bundle.id}` };
  return selection.roles[role] ?? { reason: `combat-role-absent:${bundle.id}/${role}` };
}

export function characterSoundSettings(bundle: NativeCombatAudioBundle): CombatSoundSettingsRead {
  const read = (key: string) => bundle.configNumbers.get(nativeCombatConfigNumberName(characterSoundSection, key));
  const chancePercent = read("Random"), volume = read("Vol"), radiusUnits = read("Radius");
  if (chancePercent === undefined || volume === undefined || radiusUnits === undefined) return { reason: `character-sound-config-absent:${bundle.id}` };
  return { chancePercent, volume, radiusUnits, source: `ALAudio.int [CharSound] in ${bundle.id} (verified-ca1 :10-15, :29)` };
}

function npcSoundSettings(bundle: NativeCombatAudioBundle): CombatSoundSettingsRead {
  const numeric = actorSelectionOf(bundle)?.numeric;
  const chancePercent = numeric?.soundRandom, volume = numeric?.soundVolume, radiusUnits = numeric?.soundRadius;
  if (chancePercent === undefined || volume === undefined || radiusUnits === undefined) return { reason: `npcgrp-sound-numbers-absent:${bundle.id}` };
  return { chancePercent, volume, radiusUnits, source: `npcgrp +0xd4 chance, +0xd0 vol, +0xcc radius in ${bundle.id} (verified-ca1 Corrected :28, :30)` };
}

export function targetSoundSettings(target: WorldEntity, bundle: NativeCombatAudioBundle): CombatSoundSettingsRead {
  return isNpcPawn(target) ? npcSoundSettings(bundle) : characterSoundSettings(bundle);
}

export function percentGatePasses(draw: number, chancePercent: number): boolean {
  return draw % appRandPercentRange <= chancePercent;
}
