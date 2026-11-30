import { parseActorClipEvents } from "../../../src/assets/native/actorClipEvents";
import type { SkillCastSlicesInput } from "../../../src/animation/skillCastSchedule";

const pc5SourceRate = 30;
const pc5AttackShot94Record = { animationSet: "Magic.MMagic_anim", clip: "MagicNotarget_MMagic", function: "None",
  normalizedTime: 0.32608696818351746, object: "Magic.AnimNotify_AttackShot94", properties: {}, sound: null, sourceFrames: 46, sourceRate: pc5SourceRate,
  timeSeconds: 0.5000000178813935, timingBasis: "source normalized notification time * (NumFrames / Rate)", type: "AnimNotify_AttackShot" };

export const pc5SpellForceFlexibleSlice = 1;
export const pc5SpellForceShotTimeSeconds = 14.809595108032227;
export const pc5SpellForceAniDuesSeconds = [3.9595959186553955, 14.309595108032227, 15.842927932739258];
export const pc5SpellForceFlexBudgetSeconds = 10.35;

export function pc5SpellForceSlices(): SkillCastSlicesInput {
  return { flexibleSlice: pc5SpellForceFlexibleSlice, slices: [
    { key: "G[0]", status: "bound", clip: { name: "CastLong_MMagic", durationSeconds: 114 / pc5SourceRate, events: [] } },
    { key: "G[1]", status: "bound", clip: { name: "CastEnd_MMagic", durationSeconds: 4 / pc5SourceRate, events: [] } },
    { key: "G[2]", status: "bound", clip: { name: "MagicNotarget_MMagic", durationSeconds: 46 / pc5SourceRate, events: parseActorClipEvents([pc5AttackShot94Record]) } },
  ] };
}
