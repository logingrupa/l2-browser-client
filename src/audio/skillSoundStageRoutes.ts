import type { SkillCastStageTransition } from "../animation/skillCastStageRunner";
import { skillEffectDispatchPathGaps, type SkillEffectDispatchPath } from "../effects/castSkillIndex";

export type SkillSoundStage = 1 | 2;
export type SkillSoundNativeActor = "init-effect-actor" | "caster";
export type SkillSoundStageRoute = Exclude<SkillEffectDispatchPath["status"], "unresolved">;

interface SkillSoundStageCall {
  readonly stage: SkillSoundStage;
  readonly trigger: string;
  readonly nativeActor: SkillSoundNativeActor;
  readonly oncePerCast: boolean;
}

type SkillSoundStageCallRead = SkillSoundStageCall | { readonly unplayed: string } | null;

export const skillSoundStages: readonly SkillSoundStage[] = [1, 2];
export const skillSoundStageRouteGaps = ["skill-sound-stage-1-init-emitter-gate-unported", ...skillEffectDispatchPathGaps,
  "skill-sound-stage-actor-live-capture-pending:0x104ee5a0:1184:1,3:1"] as const;

const legacyShotStatePending = 2;
const pendingTwoVerifiedShotCaseSkillIds: ReadonlySet<number> = new Set([3, 30, 36, 48, 100, 120, 190, 223, 245, 255, 260]);

const legacyInitCall: SkillSoundStageCall = { stage: 1, trigger: "cast-start", nativeActor: "init-effect-actor", oncePerCast: true };
const legacyShotCall: SkillSoundStageCall = { stage: 2, trigger: "attack-shot-notify", nativeActor: "caster", oncePerCast: true };
const agentTriggerCastingCall: SkillSoundStageCall = { stage: 1, trigger: "agent-trigger-casting", nativeActor: "caster", oncePerCast: false };
const agentTriggerShotCall: SkillSoundStageCall = { stage: 2, trigger: "agent-trigger-shot", nativeActor: "caster", oncePerCast: false };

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
