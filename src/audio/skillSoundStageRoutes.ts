import type { SkillCastStageTransition } from "../animation/skillCastStageRunner";
import type { SkillEffectDispatchPath } from "../effects/castSkillIndex";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export type SkillSoundStage = 1 | 2;
export type SkillSoundNativeActor = "init-effect-actor" | "caster";
export type SkillSoundStageRoute = Exclude<SkillEffectDispatchPath["status"], "unresolved">;

interface SkillSoundStageCall {
  readonly stage: SkillSoundStage;
  readonly trigger: string;
  readonly nativeActor: SkillSoundNativeActor;
  readonly oncePerCast: boolean;
  readonly actionAttackBefore: boolean;
}

type SkillSoundStageCallRead = SkillSoundStageCall | { readonly unplayed: string } | null;

export const skillSoundStages: readonly SkillSoundStage[] = [1, 2];
export const skillSoundStageRouteSource = `PlaySkillSound 0x104ee5a0 confirmed ${liveOfflineViewerCaptures} (ss1-q1 65ffd6dd): Power Strike 3:1 on the legacy `
  + "SkillEffectInit path plays stage 1 on the spawned effect actor s_u002_a, whose Location is copied from the caster just before the call, and skips "
  + "the call when that actor fails to spawn (0x104fa6a3); stage 2 plays on the caster. Ice Bolt 1184:1 on the Agent path plays both stages on the "
  + "caster, each stage followed by its voice member at radius 50 (M_HFighter_Element, then M_HFighter_Throw). Main members play at 250/255 and radius 40, "
  + "each stage once per cast in three casts.";

const legacyShotStatePending = 2;
const pendingTwoVerifiedShotCaseSkillIds: ReadonlySet<number> = new Set([3, 30, 36, 48, 100, 120, 190, 223, 245, 255, 260]);

const legacyInitCall: SkillSoundStageCall = { stage: 1, trigger: "cast-start", nativeActor: "init-effect-actor", oncePerCast: true, actionAttackBefore: false };
const legacyShotCall: SkillSoundStageCall = { stage: 2, trigger: "attack-shot-notify", nativeActor: "caster", oncePerCast: true, actionAttackBefore: false };
const agentTriggerCastingCall: SkillSoundStageCall = { stage: 1, trigger: "agent-trigger-casting", nativeActor: "caster", oncePerCast: false, actionAttackBefore: false };
const agentTriggerShotCall: SkillSoundStageCall = { stage: 2, trigger: "agent-trigger-shot", nativeActor: "caster", oncePerCast: false, actionAttackBefore: true };

function legacyStageCallOf(transition: SkillCastStageTransition, skillId: number): SkillSoundStageCallRead {
  if (transition.kind === "init") return legacyInitCall;
  if (transition.kind !== "shot") return null;
  if (transition.pending === legacyShotStatePending) return legacyShotCall;
  return pendingTwoVerifiedShotCaseSkillIds.has(skillId) ? null : { unplayed: `skill-sound-stage-2-pending-case-unverified:${skillId}` };
}

function agentStageCallOf(transition: SkillCastStageTransition): SkillSoundStageCallRead {
  if (transition.kind === "init") return agentTriggerCastingCall;
  return transition.kind === "shot" ? agentTriggerShotCall : null;
}

export function skillSoundStageCallOf(route: SkillSoundStageRoute, transition: SkillCastStageTransition, skillId: number): SkillSoundStageCallRead {
  return route === "agent" ? agentStageCallOf(transition) : legacyStageCallOf(transition, skillId);
}
