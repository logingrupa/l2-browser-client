import type { SkillCastAnimationWiring } from "../animation/skillCastAnimationWiring";
import type { SkillEffectComponentIdentity, SkillEffectDispatchPath } from "../effects/castSkillIndex";
import type { WorldEvent } from "../world/worldTypes";

type SkillCastEvent = Extract<WorldEvent, { readonly type: "skill-cast" }>;

export const triggerShotActionAttackSource = "USkillVisualEffect::TriggerShot 0x104ed420 (rea-deliveries/20261231-skill-visuals-rw11, manifest afdbb0c0, "
  + "q1.json 34846b3c claim RW11-1, events.json): after its shot actions, when the MagicSkillUse first short list (+0x568) holds a value and its "
  + "first value is 0 and the primary target (+0x520) is set, it calls Action_Attack(primary, 1, 0, 0, 1, 0, 0, 1) once, so the [EtcSound] "
  + "CriticalSound and then GetDamageSound play on the primary, never on the extra targets and never GetDefenseItemSound, before the stage 2 sounds";

export type TriggerShotActionAttackRead =
  | { readonly status: "runs"; readonly primaryTargetId: string }
  | { readonly status: "skipped"; readonly reason: string };

export function triggerShotActionAttackOf(cast: SkillCastEvent, primaryTargetPresent: (targetId: string) => boolean): TriggerShotActionAttackRead {
  const [firstValue] = cast.magicSkillUseFirstShortList;
  if (firstValue === undefined) return { status: "skipped", reason: "trigger-shot-first-short-list-empty" };
  if (firstValue !== 0) return { status: "skipped", reason: `trigger-shot-first-short-not-zero:${firstValue}` };
  if (cast.targetId === undefined) return { status: "skipped", reason: "trigger-shot-primary-target-absent" };
  if (!primaryTargetPresent(cast.targetId)) return { status: "skipped", reason: `trigger-shot-primary-target-gone:${cast.targetId}` };
  return { status: "runs", primaryTargetId: cast.targetId };
}

export function followTriggerShotActionAttacks(stages: Pick<SkillCastAnimationWiring, "subscribeStages">,
  effectDispatchPath: (skill: SkillEffectComponentIdentity) => SkillEffectDispatchPath, runActionAttack: (cast: SkillCastEvent) => void): () => void {
  return stages.subscribeStages(notice => {
    if (!("transition" in notice) || notice.transition.kind !== "shot") return;
    if (effectDispatchPath(notice.event).status === "agent") runActionAttack(notice.event);
  });
}
