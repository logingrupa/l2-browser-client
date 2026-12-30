import type { AttackNotify } from "../assets/native/nativeClipNotifies";
import { reviewedPowerStrikeSkill, type SkillEffectComponentIdentity } from "../effects/castSkillIndex";
import type { WorldEntity } from "../world/worldTypes";
import type { NativeCombatAudioBundle, NativeCombatRole, NativeCombatSelection, NativeCombatSoundSet } from "./loadNativeCombatAudio";
import { nativeCombatConfigNumberName } from "./nativeCombatConfigNumbers";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export interface CombatPlaySoundSettings {
  readonly volume: number;
  readonly radiusUnits: number;
  readonly source: string;
}

interface CombatGatedSoundSettings extends CombatPlaySoundSettings {
  readonly chancePercent: number;
}

export type CombatSettingsRead<Settings extends CombatPlaySoundSettings> = Settings | { readonly reason: string };

export type AttackHitBranch = "miss" | "shield" | "critical" | "soulshot" | "defense";

export interface CombatNamedRoute {
  readonly name: string;
  readonly detail: string;
}

const attackHitFlags = { miss: 0x80, shield: 0x40, critical: 0x20, soulshot: 0x10 } as const;
export const appRandPercentRange = 100;
const characterSoundSection = "CharSound";
export const npcAttackItemListEmptyReason = "npc-attack-item-list-empty";
export const npcAttackItemNameNoneReason = "npc-attack-item-name-none";
const damageSoundGetter = "GetDamageSound 0x1061f9a0 (verified-ca1)";
const defenseSoundGetter = "GetDefenseItemSound 0x1061f0a0 (verified-ca2)";
const attackItemSoundGetter = "GetAttackItemSound 0x1061ec50 (verified-ca2 :13, verified-ca1 Corrected :29)";
const npcAttackItemSoundGetter = "GetAttackItemSound 0x1061ec50 NPC step (verified-ca3 :7-8)";
export const npcgrpRowNumbersSource = "+0xd0 vol and +0xcc radius (column binding verified-ca3 :9-10)";
const noneSoundNamePattern = /^(?:none)?$/i;

export const attackMissNoImpactSoundRoute: CombatNamedRoute = { name: "attack-miss-no-impact-sound",
  detail: "SS-1 q4 (rea-in 20261204-skill-sound-ss1 q4.json 5d89523c, Engine.dll 4dd2f63c): the 0x80 miss bit sets storedFlags bit0, AttackShot passes it to "
    + "Action_Attack and Action_Attack returns 0 at 0x10626be1 before any impact audio, so a missed AttackShot plays no hit or damage sound and draws no appRand; "
    + "the attacker's AttackItem and AttackVoice notifies still play." };

const skillShotHitSoundRoute: CombatNamedRoute = { name: "skill-shot-plays-no-hit-sound",
  detail: "SS-1 q3 (rea-in 20261204-skill-sound-ss1 q3.json 7183f91d, Engine.dll 4dd2f63c 0x10508bef to 0x1050cea5): the legacy SkillEffectShot of Power Strike 3:1 "
    + "calls IsRendered and AssociateAttackedNotify per target and neither GetDefenseItemSound nor GetDamageSound, then PlaySkillSound stage 2 after the target loop, "
    + "so a Power Strike 3:1 shot plays no target defense or damage sound." };

const skillAttackDropSource = "SS-2 q1 (rea-in 20261204-skill-attack-drop-ss2 q1.json cea2cd37, manifest 1af05ad0, Engine.dll 4dd2f63c)";

const targetedSkillCastStopsPendingAttackRoute: CombatNamedRoute = { name: "targeted-skill-cast-stops-pending-attack",
  detail: `${skillAttackDropSource}: OnReceiveMagicSkillUse on an accepted targeted cast calls NActionStop(caster) at 0x1049c848 before SetMagicInfo, `
    + "and installs action 5 and the skill target only if InitSkillProcess succeeds. NActionStop with action 1 runs AttackStop, clears MagicInfo, sets action 0 "
    + "and target null, empties the extra hits and zeroes totalShots and completedShots. A later AttackShot.Notify with action 5 only marks skillShotState "
    + `and returns at the action 1 gate, so the stopped attack's AttackShot plays no hit sound. Confirmed ${liveOfflineViewerCaptures} (ss2-q1 67d8602d): `
    + "Power Strike 250 ms into a sword attack moved action 1 to 5 and cleared the attack counters in the handler call, the sword AttackShot never fired, the only "
    + "later AttackShot came from SpAtk01_1HS_MFighter and played power_strike_shot with no combat hit or target sound, and nothing resumed the attack; the fixture "
    + "cleared the local-player bit +0x438 during the handler call and the nested NActionStop is read from the state before and after it." };

export const attackShotOutsideSwordActionRoute: CombatNamedRoute = { name: "attack-shot-outside-sword-action",
  detail: "RW-5 q3 (rea-deliveries/20261230-npc-attacks-rw5 q3.json 9dd21350, manifest 9d717dde, Engine.dll 4dd2f63c): AttackShot::Notify 0x106bd0c0 "
    + "returns at once when +0x640 is 0 or the action +0x62c is not 1, so a bow attack (action 2) runs no Action_Attack, plays no hit or damage sound "
    + "and leaves +0x644 0; only a sword attack in its played clip with a nonzero shot count reaches the hit sounds." };

export const attackItemOutsideSwordOrBowActionRoute: CombatNamedRoute = { name: "attack-item-outside-sword-or-bow-action",
  detail: "RW-5 q3 (rea-deliveries/20261230-npc-attacks-rw5 q3.json 9dd21350, manifest 9d717dde, Engine.dll 4dd2f63c): AttackItem::Notify 0x106bce40 "
    + "plays GetAttackItemSound only when the action +0x62c is 1 or 2 and the target is a pawn, so the port plays it for a sword or bow action with its "
    + "target present and skips a throw (action 7), a cleared action, an untraced action or an absent target with no appRand draw." };

export const spawnedActorCombatVerifiedSilentRoutes: readonly CombatNamedRoute[] = [attackMissNoImpactSoundRoute, skillShotHitSoundRoute,
  targetedSkillCastStopsPendingAttackRoute, attackShotOutsideSwordActionRoute, attackItemOutsideSwordOrBowActionRoute];

const skillEffectShotUpstreamGatesGap: CombatNamedRoute = { name: "skill-effect-shot-upstream-gates-unaudited",
  detail: "SkillEffectShot 0x104fe660 reaches the hit sound at 9 sites (3 with crit=1); the upstream gates of its [ebx+0x550] loop are not audited "
    + "(verified-ca2 Refuted), so skill effect shots play no hit sound here; the Power Strike 3:1 case is verified silent (SS-1 q3)." };

const agentTriggerShotActionAttackGap: CombatNamedRoute = { name: "agent-trigger-shot-action-attack-unported",
  detail: "SS-1 q3 (q3.json 7183f91d, Engine.dll 4dd2f63c 0x104ed5b0): an Agent skill's TriggerShot runs "
    + "Action_Attack(primary,1,0,0,1,0,0,1) once after its shot-action loop, a critical then target damage sound route; it waits on the [EtcSound] bundles of branch 5 "
    + "and plays nothing here." };

const nonTargetedSkillCastPendingAttackDropGap: CombatNamedRoute = { name: "non-targeted-skill-cast-pending-attack-drop-untraced",
  detail: `A skill cast without a target drops the caster's pending attack as a port rule, not a native trace: ${skillAttackDropSource} traces only the `
    + "accepted targeted OnReceiveMagicSkillUse path to NActionStop, so how a cast without a target handles a stored attack stays open." };

export const spawnedActorCombatNamedGaps: readonly CombatNamedRoute[] = [
  { name: "cursed-weapon-level-source", detail: "The attacker bIsCursedWeapon (pawn+0x1820 mask 4) also selects SoulShotSound; the adapter supplies no cursed weapon level, so that branch is never taken." },
  { name: "riding-weapon-type", detail: "With RidePawn +0x718 set g is read from RidePawn+0x71d; the adapter supplies no riding state, so g is computed for an unmounted pawn." },
  { name: "soulshot-wire-argument-hop", detail: "The wire 0x10 bit to the Action_Attack soulshot argument hop is untraced (verified-ca1 Refuted :39); the soulshot branch is taken on wire 0x10 or the attack soulshot flag." },
  { name: "shield-defense-fallback", detail: "The 0x40 shield branch needs the target shield item (paperdoll slot 13, undecoded); it is listed and plays nothing, not the chargrp defense fallback." },
  { name: "equipped-item-bundles-not-built", detail: "The weapongrp attackItem and shield lists, the armorgrp defense list, their [ItemSound] Vol and Radius and the [EtcSound] CriticalSound and SoulShotSound sounds "
    + "are in no served bundle; their branches are listed." },
  skillEffectShotUpstreamGatesGap,
  { name: "process-hit-wall-defense-not-ported", detail: "processHitWall 0x104e2e30 also calls GetDefenseItemSound (0x104e31a4), routing on instigator+0x634 with no random (verified-ca2 Corrected); "
    + "projectile hits play no defense sound here." },
  agentTriggerShotActionAttackGap,
  nonTargetedSkillCastPendingAttackDropGap,
  { name: "attack-miss-live-capture-pending", detail: "The miss rule is the static SS-1 q4 answer (q4.json 5d89523c); a live miss breakpoint capture is pending." },
];

export function skillCastDroppedAttackRoute(cast: SkillEffectComponentIdentity & { readonly targetId?: string }): { readonly verifiedSilent: boolean; readonly detail: string } {
  const targeted = cast.targetId !== undefined;
  const powerStrikeShot = cast.skillId === reviewedPowerStrikeSkill.skillId && cast.level === reviewedPowerStrikeSkill.level;
  const dropRoute = targeted ? targetedSkillCastStopsPendingAttackRoute : nonTargetedSkillCastPendingAttackDropGap;
  const shotRoute = powerStrikeShot ? skillShotHitSoundRoute.name : `${skillEffectShotUpstreamGatesGap.name} or ${agentTriggerShotActionAttackGap.name}`;
  return { verifiedSilent: targeted && powerStrikeShot, detail: `${dropRoute.name}: ${shotRoute}` };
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

function characterSoundNumber(bundle: NativeCombatAudioBundle, key: string): number | undefined {
  return bundle.configNumbers.get(nativeCombatConfigNumberName(characterSoundSection, key));
}

function characterPlaySoundSettings(bundle: NativeCombatAudioBundle, getter: string): CombatSettingsRead<CombatPlaySoundSettings> {
  const volume = characterSoundNumber(bundle, "Vol"), radiusUnits = characterSoundNumber(bundle, "Radius");
  if (volume === undefined || radiusUnits === undefined) return { reason: `character-sound-config-absent:${bundle.id}` };
  return { volume, radiusUnits, source: `${getter} chargrp list at ALAudio.int [CharSound] Vol and Radius in ${bundle.id}` };
}

function npcPlaySoundSettings(bundle: NativeCombatAudioBundle, getter: string): CombatSettingsRead<CombatPlaySoundSettings> {
  const numeric = actorSelectionOf(bundle)?.numeric;
  const volume = numeric?.soundVolume, radiusUnits = numeric?.soundRadius;
  if (volume === undefined || radiusUnits === undefined) return { reason: `npcgrp-sound-numbers-absent:${bundle.id}` };
  return { volume, radiusUnits, source: `${getter} npcgrp list at ${npcgrpRowNumbersSource} in ${bundle.id}` };
}

function pawnPlaySoundSettings(pawn: WorldEntity, bundle: NativeCombatAudioBundle, getter: string): CombatSettingsRead<CombatPlaySoundSettings> {
  return isNpcPawn(pawn) ? npcPlaySoundSettings(bundle, getter) : characterPlaySoundSettings(bundle, getter);
}

export function damageSoundSettings(target: WorldEntity, bundle: NativeCombatAudioBundle): CombatSettingsRead<CombatGatedSoundSettings> {
  const read = pawnPlaySoundSettings(target, bundle, damageSoundGetter);
  if ("reason" in read) return read;
  if (isNpcPawn(target)) {
    const chancePercent = actorSelectionOf(bundle)?.numeric.soundRandom;
    return chancePercent === undefined ? { reason: `npcgrp-sound-numbers-absent:${bundle.id}` } : { ...read, chancePercent, source: `${read.source}, +0xd4 chance` };
  }
  const chancePercent = characterSoundNumber(bundle, "Random");
  return chancePercent === undefined ? { reason: `character-sound-config-absent:${bundle.id}` } : { ...read, chancePercent, source: `${read.source}, [CharSound] Random` };
}

export function defenseSoundSettings(target: WorldEntity, bundle: NativeCombatAudioBundle): CombatSettingsRead<CombatPlaySoundSettings> {
  return pawnPlaySoundSettings(target, bundle, defenseSoundGetter);
}

export function attackItemSoundSettings(attacker: WorldEntity, bundle: NativeCombatAudioBundle): CombatSettingsRead<CombatPlaySoundSettings> {
  return isNpcPawn(attacker) ? npcPlaySoundSettings(bundle, npcAttackItemSoundGetter) : characterPlaySoundSettings(bundle, attackItemSoundGetter);
}

export function isNoneSoundName(reference: string | null): boolean {
  return reference === null || noneSoundNamePattern.test(reference);
}

export function npcAttackItemNoneNameReason(soundSet: NativeCombatSoundSet): string {
  const listHoldsOnlyNoneNames = soundSet.slots.length === 0 && soundSet.unadmitted.every(entry => isNoneSoundName(entry.reference));
  return listHoldsOnlyNoneNames ? npcAttackItemListEmptyReason : npcAttackItemNameNoneReason;
}

export function attackVoiceSoundSettings(notify: AttackNotify): CombatSettingsRead<CombatGatedSoundSettings> {
  if (notify.random === null) return { reason: `attack-voice-notify-threshold-absent:${notify.notify}` };
  if (notify.volume === null || notify.radius === null) return { reason: `attack-voice-notify-volume-or-radius-absent:${notify.notify}` };
  return { chancePercent: notify.random, volume: notify.volume, radiusUnits: notify.radius,
    source: `AnimNotify_AttackVoice 0x106bd860 ${notify.notify} Volume +0x38, Radius +0x3c and Random +0x40 (verified-ca2)` };
}

export function percentGatePasses(draw: number, chancePercent: number): boolean {
  return draw % appRandPercentRange <= chancePercent;
}
