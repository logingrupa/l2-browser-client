export type SkillHitTimeRead =
  | { readonly status: "resolved"; readonly milliseconds: number }
  | { readonly status: "unresolved"; readonly reason: string };

export type SkillHitTimeOfCast = (skillId: number, level: number) => Promise<SkillHitTimeRead>;

export const skillHitTimeSourceAbsentReason = "skill-hit-time-source-absent";
export const skillHitTimeReadFailedReason = "skill-hit-time-read-failed";

export const skillHitTimeSourceAbsent: SkillHitTimeOfCast = () => Promise.resolve({ status: "unresolved", reason: skillHitTimeSourceAbsentReason });
