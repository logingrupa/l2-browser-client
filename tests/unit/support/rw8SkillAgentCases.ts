import type { SkillCastSlicesInput } from "../../../src/animation/skillCastSchedule";
import { attackShotNotifyType } from "../../../src/assets/native/nativeClipNotifies";

export const rw8SkillAgentsSource = "rea-deliveries/20261230-skill-agents-rw8 manifest.json sha256 59a612316261, q1.json 141b15c419fd0cea, "
  + "q2.json b48bd35ec25702c1, q3.json 0217cb7ffcf32862, q4.json 09c6b714a8f1111a, events.json 41a943d14f5a09f6";

export interface Rw8AgentAbsentFromSkillUsk {
  readonly skills: readonly number[];
  readonly magicType: number;
}

export const rw8Q1AgentsAbsentFromSkillUsk = {
  "skill.bl.1147": { skills: [4999, 5001], magicType: 1 },
  "skill.it.2178": { skills: [2036, 2320], magicType: 0 },
  "skill.mo.87": { skills: [4028, 4029], magicType: 1 },
} as const satisfies Record<string, Rw8AgentAbsentFromSkillUsk>;

export type Rw8AgentAbsentFromSkillUskReference = keyof typeof rw8Q1AgentsAbsentFromSkillUsk;

export interface Rw8NpcCastClip {
  readonly name: string;
  readonly frames: number;
  readonly sourceRate: number;
  readonly attackShotNormalizedTime: number;
  readonly attackShotObject: string;
}

export interface Rw8NoAgentNpcCast {
  readonly skillId: number;
  readonly level: number;
  readonly magicType: number;
  readonly hitTimeSeconds: number;
  readonly hitOffsetSeconds: number;
  readonly castSpeedRate: number;
  readonly clip: Rw8NpcCastClip;
  readonly rate: number;
  readonly dueSeconds: number;
  readonly shotDueSeconds: number;
}

export const rw8Q2NoAgentNpcCasts = {
  "npc 35629, skill 4999": { skillId: 4999, level: 1, magicType: 1, hitTimeSeconds: 2, hitOffsetSeconds: 0.15, castSpeedRate: 0.759759783744812,
    clip: { name: "spatk01", frames: 76, sourceRate: 30, attackShotNormalizedTime: 0.5861842036247253, attackShotObject: "LineageMonsters3.AnimNotify_AttackShot128" },
    rate: 0.9000000357627869, dueSeconds: 3.014814615249634, shotDueSeconds: 1.8499999046325684 },
  "npc 35630, skill 5001": { skillId: 5001, level: 1, magicType: 1, hitTimeSeconds: 2.5, hitOffsetSeconds: 0.15, castSpeedRate: 0.759759783744812,
    clip: { name: "atk01", frames: 55, sourceRate: 30, attackShotNormalizedTime: 0.44999998807907104, attackShotObject: "LineageMonsters3.AnimNotify_AttackShot237" },
    rate: 0.38372093439102173, dueSeconds: 4.97777795791626, shotDueSeconds: 2.3499999046325684 },
  "npc 18329, skill 4028": { skillId: 4028, level: 1, magicType: 1, hitTimeSeconds: 1.8, hitOffsetSeconds: 0.15, castSpeedRate: 0.759759783744812,
    clip: { name: "atk01", frames: 55, sourceRate: 30, attackShotNormalizedTime: 0.49272727966308594, attackShotObject: "LineageMonsters.AnimNotify_AttackShot357" },
    rate: 0.6229885816574097, dueSeconds: 3.1428041458129883, shotDueSeconds: 1.6499998569488525 },
  "npc 20550, skill 4029": { skillId: 4029, level: 1, magicType: 1, hitTimeSeconds: 1.8, hitOffsetSeconds: 0.15, castSpeedRate: 0.759759783744812,
    clip: { name: "atk01", frames: 55, sourceRate: 30, attackShotNormalizedTime: 0.38181817531585693, attackShotObject: "LineageMonsters.AnimNotify_AttackShot87" },
    rate: 0.48275864124298096, dueSeconds: 3.9976189136505127, shotDueSeconds: 1.649999976158142 },
} as const satisfies Record<string, Rw8NoAgentNpcCast>;

export function rw8NpcCastSlices(clip: Rw8NpcCastClip): SkillCastSlicesInput {
  const durationSeconds = clip.frames / clip.sourceRate;
  const attackShot = { ordinal: 0, animationSet: `RW-8 events.json plan7 sequence ${clip.name}`, clip: clip.name, normalizedTime: clip.attackShotNormalizedTime,
    timeSeconds: clip.attackShotNormalizedTime * durationSeconds, type: attackShotNotifyType, notifyObject: clip.attackShotObject, notifyFunction: "None",
    sound: null, properties: {}, sourceFrames: clip.frames, sourceRate: clip.sourceRate, timingBasis: "source normalized notification time * (NumFrames / Rate)" };
  return { slices: [{ key: clip.name, status: "bound", clip: { name: clip.name, durationSeconds, events: [attackShot] } }], flexibleSlice: null };
}

export const rw8Q3IceBoltCast = {
  magicType: 1, agentObject: "Skill.el.1184", agentFlyingTimeSeconds: 0, hitTimeSeconds: 3.1, hitOffsetSeconds: 0.15, rate: 1,
  duesSeconds: [1.9299434423446655, 2.3466098308563232, 3.8799431324005127], shotDueSeconds: 2.8466098308563232,
} as const;

export interface Rw8AgentLoadedFromAnotherGroup {
  readonly object: string;
  readonly magicTypes: readonly number[];
  readonly flyingTimeSeconds: number;
}

export const rw8Q4AgentsLoadedFromAnotherGroup = {
  "skill.it.1016": { object: "Skill.wh.1016", magicTypes: [1], flyingTimeSeconds: 0 },
  "skill.mo.72": { object: "Skill.moment.72", magicTypes: [1], flyingTimeSeconds: 0 },
  "skill.mu.4334": { object: "Skill.mm.4334", magicTypes: [0], flyingTimeSeconds: 0 },
  "skill.oa.344": { object: "Skill.at.344", magicTypes: [3], flyingTimeSeconds: 0 },
  "skill.ph.102": { object: "Skill.phenomenon.102", magicTypes: [1], flyingTimeSeconds: 0 },
  "skill.ph.264": { object: "Skill.phenomenon.264", magicTypes: [1], flyingTimeSeconds: 0 },
  "skill.ph.271": { object: "Skill.phenomenon.271", magicTypes: [1], flyingTimeSeconds: 0 },
  "skill.sp.1040": { object: "Skill.wh.1040", magicTypes: [1], flyingTimeSeconds: 0 },
  "skill.sp.1069": { object: "Skill.su.1069", magicTypes: [1], flyingTimeSeconds: 0 },
  "skill.wh.1035": { object: "Skill.White.1035", magicTypes: [1], flyingTimeSeconds: 0 },
  "skill.wh.1043": { object: "Skill.White.1043", magicTypes: [1], flyingTimeSeconds: 0 },
} as const satisfies Record<string, Rw8AgentLoadedFromAnotherGroup>;
