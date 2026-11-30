import { attackVoiceGroupRuleSource } from "../audio/attackVoiceGroup";
import { nativePlaySoundAttenuation } from "../audio/nativePlaySoundGain";
import { attackNotifyVolumeRouteGap, defenseItemSoundSettingsGap } from "../audio/spawnedActorCombatRoutes";
import type { SpawnedActorCombatSoundRecord } from "../audio/spawnedActorCombatSounds";
import type { VariableInfo } from "../ui/devSheet/types";
import type { SpawnedActorSounds } from "./spawnedActorSoundWiring";

function recordText(record: SpawnedActorCombatSoundRecord | undefined): string {
  if (!record) return "none yet";
  const distance = record.distanceUnits === null ? "no listener" : `distance ${record.distanceUnits.toFixed(0)}`;
  const gain = record.gain === null ? "" : ` · PlaySound volume ${record.playSoundVolume?.toFixed(4)}, radius ${record.radiusUnits}, ${distance}, gain ${record.gain.toFixed(4)}`;
  return `${record.role} ${record.outcome} on ${record.pawnId}: ${record.detail}${gain}`;
}

const playSoundOutputSource = `the PlaySound vt+0x80 output gain of ${nativePlaySoundAttenuation.source}`;

export function describeCombatSounds(combatSounds: Pick<SpawnedActorSounds, "combatInspection">): VariableInfo[] {
  const inspection = () => combatSounds.combatInspection();
  const lastOf = (roles: readonly SpawnedActorCombatSoundRecord["role"][]) => () =>
    recordText(inspection().recent.filter(record => roles.includes(record.role)).at(-1));
  return [
    { name: "combat.attackItem", value: lastOf(["attackItem"]), values: "chargrp attack_sound pick at AnimNotify_AttackItem",
      source: `APawn::GetAttackItemSound chargrp fallback, appRand() % count, same-sound skip on the attacker, at the attacker [CharSound] Vol and Radius (${attackNotifyVolumeRouteGap})`,
      status: "unverified" },
    { name: "combat.attackVoice", value: lastOf(["attackVoice"]), values: "chargrp attack voice group g at AnimNotify_AttackVoice",
      source: `APawn::GetAttackVoiceSound with the notify Random threshold, at the notify Volume and Radius (${attackNotifyVolumeRouteGap}); ${attackVoiceGroupRuleSource}`,
      status: "unverified" },
    { name: "combat.hitSound", value: lastOf(["miss", "shield", "critical", "soulshot", "defense"]), values: "shield | critical | soulshot | defense",
      source: `Action_Attack hit sound order (verified-ca1 :20) at each AnimNotify_AttackShot of a supplied attack; the defense pick plays at the target damage numbers (${defenseItemSoundSettingsGap})`,
      status: "unverified" },
    { name: "combat.damage", value: lastOf(["damage"]), values: "played when appRand() % 100 <= Random",
      source: `APawn::GetDamageSound gate and float32(Vol / 255) PlaySound volume (verified-ca1 :10-15, Corrected :28-30), at ${playSoundOutputSource}`, status: "native" },
    { name: "combat.namedGaps", value: () => inspection().namedGaps.map(gap => gap.name).join(", "), values: "open gaps",
      source: inspection().randomSource, status: "unverified" },
  ];
}
