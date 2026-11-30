import { attackVoiceGroupRuleSource } from "../audio/attackVoiceGroup";
import { nativePlaySoundAttenuation } from "../audio/nativePlaySoundGain";
import { npcAttackItemBranchGap, npcgrpSoundRadiusColumnBindingGap } from "../audio/spawnedActorCombatRoutes";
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
const npcRowNumbersSource = `npcgrp +0xd0 vol and +0xcc radius for an NPC pawn (capture-only, ${npcgrpSoundRadiusColumnBindingGap})`;

export function describeCombatSounds(combatSounds: Pick<SpawnedActorSounds, "combatInspection">): VariableInfo[] {
  const inspection = () => combatSounds.combatInspection();
  const lastOf = (roles: readonly SpawnedActorCombatSoundRecord["role"][]) => () =>
    recordText(inspection().recent.filter(record => roles.includes(record.role)).at(-1));
  return [
    { name: "combat.attackItem", value: lastOf(["attackItem"]), values: "chargrp attack_sound pick at AnimNotify_AttackItem; weapongrp and NPC attackers listed",
      source: `AnimNotify_AttackItem 0x106bce40 and GetAttackItemSound 0x1061ec50 (verified-ca2 :13, verified-ca1 Corrected :29): no chance gate, appRand() % count, `
        + `IsPlaying gate on the attacker, at the attacker, float32(Vol / 255) with [CharSound] Vol and Radius; NPC attackers listed (${npcAttackItemBranchGap})`,
      status: "native" },
    { name: "combat.attackVoice", value: lastOf(["attackVoice"]), values: "chargrp attack voice group g at AnimNotify_AttackVoice; NPC attackers rejected",
      source: `AnimNotify_AttackVoice 0x106bd860 (verified-ca2): notify Volume +0x38, Radius +0x3c, plays when appRand() % 100 <= Random +0x40, IsPlaying gate, `
        + `at the attacker; ${attackVoiceGroupRuleSource}`,
      status: "native" },
    { name: "combat.hitSound", value: lastOf(["miss", "shield", "critical", "soulshot", "defense"]), values: "shield | critical | soulshot | defense",
      source: `Action_Attack hit sound order (verified-ca1 :20, verified-ca2) at each AnimNotify_AttackShot of a supplied attack; GetDefenseItemSound 0x1061f0a0: `
        + `no chance gate, appRand() % count, at the target, [CharSound] Vol and Radius or ${npcRowNumbersSource}; armorgrp listed`,
      status: "native" },
    { name: "combat.damage", value: lastOf(["damage"]), values: "played when appRand() % 100 <= Random",
      source: `APawn::GetDamageSound gate and float32(Vol / 255) PlaySound volume (verified-ca1 :10-15, Corrected :28-30; ${npcRowNumbersSource}), at ${playSoundOutputSource}`,
      status: "native" },
    { name: "combat.namedGaps", value: () => inspection().namedGaps.map(gap => gap.name).join(", "), values: "open gaps",
      source: inspection().randomSource, status: "unverified" },
  ];
}
