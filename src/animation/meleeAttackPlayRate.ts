import { animationRateReadByGetter } from "../assets/native/nativeProfileAnimationRates";
import { sourcePacedClipPlay, type ActorClipPacing } from "./actorClipPlayback";

export const attackRateAnswers = "rea-deliveries/20261228-attack-rate-ar1 (manifest 2020ea89, Engine.dll 4dd2f63c)";

const meleePlayRateScale = Math.fround(1.1);
const meleeTweenSecondsTimesRate = Math.fround(0.1);
const rangedTweenSecondsTimesRate = Math.fround(0.2);

export type AttackPlayAnimProcess = "melee" | "ranged";

export interface AttackPlayRateNamedGap {
  readonly name: string;
  readonly detail: string;
}

export const attackAnimRateUnservedGap: AttackPlayRateNamedGap = { name: "attack-anim-rate-unserved", detail: "GetAtk01AnimRate 0x103421c0, "
  + "GetAtk02AnimRate 0x10342200 and GetAtk03AnimRate 0x10342240 (via 0x10305e75, 0x103030c1 and 0x1030be6f) read Atk01, Atk02 and "
  + "Atk03AnimRate[CurWeaponType], localized float[8] pawn properties at +0x11a0, +0x11c0 and +0x11e0, where 0 gives 1; LineageWarrior.int gives "
  + `0.8333 for every player body and weapon type except MFighter's bow, 1.1111, and type 6 has no row (${attackRateAnswers} q1.json cd2a0f9f). `
  + "The served pawn profile carries no animationRates (profile-animation-rates-unserved) or the drawn slot's row is unparsed, so the attack "
  + "PlayAnim rate and tween stay unserved and the clip plays at its source rate with no tween." };

export const attackSpeedRateUnservedGap: AttackPlayRateNamedGap = { name: "attack-speed-rate-unserved", detail: "Every attack PlayAnim "
  + "multiplies pawn +0x6b0 AttackSpeedRate, float32 of User +0x1bc, the second double after the eight speed ints of UserInfo, CharInfo and "
  + `NpcInfo (${attackRateAnswers} q2.json 26f1650b, q5.json 75a9aa04). No server has sent attackSpeedRate for this pawn.` };

export const attackPlayRateSource = "Melee 0x10631a78: r = pawn +0x6b0 x GetAtk0NAnimRate, PlayAnim(0, clip, r x 1.1 (double 0x108ceb98, "
  + "float 1.1), 0.1 / r (double 0x108a01b0, float 0.1), no loop); bow 0x10630f56 and the throw attack: PlayAnim(0, clip, r, 0.2 / r (double "
  + `0x108a0530, float 0.2)) (${attackRateAnswers} q4.json 67342a65). The live sword attacks with +0x6b0 1 played rate 0.91663 and tween 0.12000, `
  + "with +0x6b0 1.2 rate 1.09996 and tween 0.10000, and the bow rate 1.1111 and tween 0.18000 (q6.json 147189e0, attacks.json 0a521a91); the "
  + "2026-12-27 0.978 was channel +0x14, the last frame position 1 - 1/46, not a rate. With +0x6b0 1.2 the NPCs 20001 and 30001 played rate 1.32 "
  + "and tween 0.08333 (Atk0NAnimRate 0 read as 1), the bow of NPC 20301 rate 1.8 and tween 0.1111 (Atk01AnimRate[5] 1.5) and the throw of NPC 20296 "
  + "rate 1.44 and tween 0.13889 (Atk01AnimRate[6] 1.2), neither with the 1.1; all 1,092 NPC pawn classes derive directly from LineagePawn, whose 24 "
  + "attack rate slots are 0, so a slot without its own .int row stays 0 and plays at 1 (rea-deliveries/20261230-npc-attacks-rw5, manifest 9d717dde, "
  + "q1.json 1f8a96c3, q3.json 9dd21350, q4.json 64a70d7b, q7.json 0bcd8b4e).";

export type AttackPlayAnimPacing =
  | { readonly status: "served"; readonly attackRate: number; readonly rate: number; readonly tweenSeconds: number }
  | { readonly status: "unserved"; readonly missingInputs: readonly string[] };

export function attackPlayAnimPacing(process: AttackPlayAnimProcess, authoredAttackAnimRate: number | null,
  attackSpeedRate: number | null): AttackPlayAnimPacing {
  const missingInputs = [...(authoredAttackAnimRate === null ? [attackAnimRateUnservedGap.name] : []),
    ...(attackSpeedRate === null ? [attackSpeedRateUnservedGap.name] : [])];
  if (authoredAttackAnimRate === null || attackSpeedRate === null) return { status: "unserved", missingInputs };
  const attackRate = attackSpeedRate * animationRateReadByGetter(authoredAttackAnimRate);
  if (process === "melee") {
    return { status: "served", attackRate, rate: Math.fround(attackRate * meleePlayRateScale), tweenSeconds: Math.fround(meleeTweenSecondsTimesRate / attackRate) };
  }
  return { status: "served", attackRate, rate: Math.fround(attackRate), tweenSeconds: Math.fround(rangedTweenSecondsTimesRate / attackRate) };
}

export function clipPacingOfAttackPlayAnim(pacing: AttackPlayAnimPacing): ActorClipPacing {
  return pacing.status === "served" ? { rate: pacing.rate, tweenSeconds: pacing.tweenSeconds }
    : { rate: sourcePacedClipPlay.rate, tweenSeconds: sourcePacedClipPlay.tweenSeconds };
}
