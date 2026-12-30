import { parseActorClipEvents } from "../../../src/assets/native/actorClipEvents";
import type { ActorClip } from "../../../src/animation/actorClipPlayback";
import type { SkillCastSlicesInput } from "../../../src/animation/skillCastSchedule";
import { servedSpecialAttackClip } from "./servedSpecialAttackClipFixture";

export const servedMFighterArchiveSha256 = "6067ec429806a473f796be6bbfaef2df99f53827d846352f854d03724b007144";

function servedAttackShotRecord(clip: string, object: string, normalizedTime: number, sourceFrames: number, timeSeconds: number) {
  return { animationSet: "Fighter.MFighter_anim", clip, function: "None", normalizedTime, object, properties: {}, sound: null, sourceFrames, sourceRate: 30,
    timeSeconds, timingBasis: "source normalized notification time * (NumFrames / Rate)", type: "AnimNotify_AttackShot" };
}

const servedMFighterCastClips: readonly ActorClip[] = [
  servedSpecialAttackClip(),
  { name: "CastMid_MFighter", durationSeconds: 55 / 30, events: [] },
  { name: "CastEnd_MFighter", durationSeconds: 4 / 30, events: [] },
  { name: "CastLong_MFighter", durationSeconds: 115 / 30, events: [] },
  { name: "Magicshot_MFighter", durationSeconds: 46 / 30, events: parseActorClipEvents([
    servedAttackShotRecord("Magicshot_MFighter", "Fighter.AnimNotify_AttackShot182", 0.32608696818351746, 46, 0.5000000178813935)]) },
  { name: "MagicThrow_MFighter", durationSeconds: 46 / 30, events: parseActorClipEvents([
    servedAttackShotRecord("MagicThrow_MFighter", "Fighter.AnimNotify_AttackShot183", 0.32608696818351746, 46, 0.5000000178813935)]) },
  { name: "SpAtk03_1HS_MFighter", durationSeconds: 46 / 30, events: parseActorClipEvents([
    servedAttackShotRecord("SpAtk03_1HS_MFighter", "Fighter.AnimNotify_AttackShot177", 0.541304349899292, 46, 0.8300000031789144)]) },
];

export function servedMFighterCastClip(name: string): ActorClip {
  const clip = servedMFighterCastClips.find(candidate => candidate.name === name);
  if (clip === undefined) throw new Error(`The served MFighter archive ${servedMFighterArchiveSha256} fixture has no clip ${name}.`);
  return clip;
}

export function servedMFighterSlicesOf(clipNames: readonly string[], loopSlice: number | null): SkillCastSlicesInput {
  return { flexibleSlice: loopSlice, slices: clipNames.map((name, index) => ({ key: `slice[${index}]`, status: "bound" as const, clip: servedMFighterCastClip(name) })) };
}
