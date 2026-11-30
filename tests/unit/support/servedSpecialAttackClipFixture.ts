import { parseActorClipEvents } from "../../../src/assets/native/actorClipEvents";
import type { ActorClip } from "../../../src/animation/actorClipPlayback";
import { servedPowerStrikeRow } from "./servedSkillgrpFixture";

export const servedAttackShot167Record = { animationSet: "Fighter.MFighter_anim", clip: "SpAtk01_1HS_MFighter", function: "None",
  normalizedTime: 0.5893617272377014, object: "Fighter.AnimNotify_AttackShot167", properties: {}, sound: null, sourceFrames: 47, sourceRate: 30.0,
  timeSeconds: 0.9233333726723989, timingBasis: "source normalized notification time * (NumFrames / Rate)", type: "AnimNotify_AttackShot" };

export const servedPowerStrikeHitTimeMilliseconds = 1080;
export const servedPowerStrikeMagicType = servedPowerStrikeRow.cast_style;

export function servedSpecialAttackClip(eventRecords: readonly unknown[] = [servedAttackShot167Record]): ActorClip {
  return { name: "SpAtk01_1HS_MFighter", durationSeconds: 47 / 30, events: parseActorClipEvents([...eventRecords]) };
}
