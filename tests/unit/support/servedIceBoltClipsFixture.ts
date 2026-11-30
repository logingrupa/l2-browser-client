import { parseActorClipEvents } from "../../../src/assets/native/actorClipEvents";
import type { ActorClip } from "../../../src/animation/actorClipPlayback";
import type { SkillCastSlicesInput } from "../../../src/animation/skillCastSchedule";
import { servedIceBoltRow } from "./servedSkillgrpFixture";

export const servedIceBoltHitTimeMilliseconds = 3100;
export const servedIceBoltMagicType = servedIceBoltRow.cast_style;
export const servedIceBoltToken = servedIceBoltRow.animation;
export const servedMMagicWeaponTypes = { WT_HAND: 0, WT_1HS: 1, WT_2HS: 2, WT_DUAL: 3, WT_POLE: 4, WT_BOW: 5, WT_THROW: 6, WT_DUALFIST: 7 };

const servedAttackShot96Record = { animationSet: "Magic.MMagic_anim", clip: "MagicThrow_MMagic", function: "None",
  normalizedTime: 0.32608696818351746, object: "Magic.AnimNotify_AttackShot96", properties: {}, sound: null, sourceFrames: 46, sourceRate: 30.0,
  timeSeconds: 0.5000000178813935, timingBasis: "source normalized notification time * (NumFrames / Rate)", type: "AnimNotify_AttackShot" };

export const servedMMagicCastReferences = [
  { key: "CastMidAnimName[0]", line: 872, reference: "CastMid_MMagic", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 39, name: "CastMid_MMagic" }] },
  { key: "CastEndAnimName[0]", line: 874, reference: "CastEnd_MMagic", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 41, name: "CastEnd_MMagic" }] },
  { key: "MagicThrowAnimName[0]", line: 876, reference: "MagicThrow_MMagic", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 44, name: "MagicThrow_MMagic" }] },
  { key: "WaitAnimName[0]", line: 859, reference: "wait_Hand_MMagic", selectionPath: "base-class-direct-getter", status: "case-only",
    matchingExportedClips: [{ index: 82, name: "Wait_Hand_MMagic" }] },
];

export const servedMFighterCastReferences = [
  { key: "CastMidAnimName[0]", line: 19, reference: "CastMid_MFighter", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 60, name: "CastMid_MFighter" }] },
  { key: "CastEndAnimName[0]", line: 21, reference: "CastEnd_MFighter", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 59, name: "CastEnd_MFighter" }] },
  { key: "MagicThrowAnimName[0]", line: 23, reference: "MagicThrow_MFighter", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 64, name: "MagicThrow_MFighter" }] },
  { key: "CastMidAnimName[1]", line: 63, reference: "CastMid_MFighter", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 60, name: "CastMid_MFighter" }] },
  { key: "CastEndAnimName[1]", line: 65, reference: "CastEnd_MFighter", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 59, name: "CastEnd_MFighter" }] },
  { key: "MagicThrowAnimName[1]", line: 67, reference: "MagicThrow_MFighter", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ index: 64, name: "MagicThrow_MFighter" }] },
];

export function servedMMagicCastClips(): readonly ActorClip[] {
  return [
    { name: "CastMid_MMagic", durationSeconds: 55 / 30, events: [] },
    { name: "CastEnd_MMagic", durationSeconds: 4 / 30, events: [] },
    { name: "MagicThrow_MMagic", durationSeconds: 46 / 30, events: parseActorClipEvents([servedAttackShot96Record]) },
  ];
}

const servedMMagicIceBoltSliceKeys = ["CastMidAnimName[0]", "CastEndAnimName[0]", "MagicThrowAnimName[0]"];
export const servedIceBoltFlexibleSlice = 1;

export function servedMMagicIceBoltSlices(zeroedSlice: number | null = null): SkillCastSlicesInput {
  return { flexibleSlice: servedIceBoltFlexibleSlice, slices: servedMMagicCastClips().map((clip, index) => index === zeroedSlice
    ? { key: servedMMagicIceBoltSliceKeys[index]!, status: "zeroed" as const, reason: `skill-anim-clip-unlisted:${clip.name}` }
    : { key: servedMMagicIceBoltSliceKeys[index]!, status: "bound" as const, clip }) };
}

export function servedMMagicIceBoltSlicesWithEverySliceMissing(): SkillCastSlicesInput {
  return { flexibleSlice: servedIceBoltFlexibleSlice, slices: servedMMagicIceBoltSliceKeys.map(key => ({ key, status: "zeroed" as const, reason: `missing:${key}` })) };
}
