import { attackVoiceGroupRuleSource } from "../audio/attackVoiceGroup";
import type { SpawnedActorCombatSoundRecord } from "../audio/spawnedActorCombatSounds";
import type { VariableInfo } from "../ui/devSheet/types";
import type { SpawnedActorSounds } from "./spawnedActorSoundWiring";

function recordText(record: SpawnedActorCombatSoundRecord | undefined): string {
  if (!record) return "none yet";
  const gain = record.gain === null ? "" : ` · gain ${record.gain.toFixed(4)}, radius ${record.radiusUnits}`;
  return `${record.role} ${record.outcome} on ${record.pawnId}: ${record.detail}${gain}`;
}

export function describeCombatSounds(combatSounds: Pick<SpawnedActorSounds, "combatInspection">): VariableInfo[] {
  const inspection = () => combatSounds.combatInspection();
  const lastOf = (roles: readonly SpawnedActorCombatSoundRecord["role"][]) => () =>
    recordText(inspection().recent.filter(record => roles.includes(record.role)).at(-1));
  return [
    { name: "combat.attackItem", value: lastOf(["attackItem"]), values: "chargrp attack_sound pick at AnimNotify_AttackItem",
      source: "APawn::GetAttackItemSound chargrp fallback, appRand() % count, same-sound skip on the attacker", status: "native" },
    { name: "combat.attackVoice", value: lastOf(["attackVoice"]), values: "chargrp attack voice group g at AnimNotify_AttackVoice",
      source: `APawn::GetAttackVoiceSound with the notify +0x40 threshold; ${attackVoiceGroupRuleSource}`, status: "native" },
    { name: "combat.hitSound", value: lastOf(["miss", "shield", "critical", "soulshot", "defense"]), values: "shield | critical | soulshot | defense",
      source: "Action_Attack hit sound order (verified-ca1 :20) at each AnimNotify_AttackShot of a supplied attack", status: "native" },
    { name: "combat.damage", value: lastOf(["damage"]), values: "played when appRand() % 100 <= Random",
      source: "APawn::GetDamageSound gate and float32(Vol / 255) gain (verified-ca1 :10-15, Corrected :28-30)", status: "native" },
    { name: "combat.namedGaps", value: () => inspection().namedGaps.map(gap => gap.name).join(", "), values: "open gaps",
      source: inspection().randomSource, status: "unverified" },
  ];
}
