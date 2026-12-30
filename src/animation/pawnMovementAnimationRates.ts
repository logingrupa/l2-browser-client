import { animationRateReadByGetter } from "../assets/native/nativeProfileAnimationRates";
import { sourcePacedClipPlay, type ActorClipPacing } from "./actorClipPlayback";
import { moveMultiplierUnservedGap, runAnimRateUnservedGap, walkAnimRateUnservedGap } from "./pawnLocomotionNamedGaps";

export const ordinaryGroundWaitTweenSeconds = Math.fround(0.2);
export const pawnStateChangeTweenSeconds = Math.fround(0.1);
export const playWaitingTweenSeconds = Math.fround(0.2);

export type PawnAnimationRate =
  | { readonly status: "served"; readonly rate: number }
  | { readonly status: "unserved"; readonly missingInputs: readonly string[] };

export interface PawnMovementAnimationRates {
  readonly run: PawnAnimationRate;
  readonly walk: PawnAnimationRate;
  readonly wait: PawnAnimationRate;
  readonly turn: PawnAnimationRate;
  readonly poseTransition: PawnAnimationRate;
}

export interface PawnAnimationRateFactor {
  readonly input: string;
  readonly value: number | null;
}

function productOfServedFactors(factors: readonly PawnAnimationRateFactor[]): PawnAnimationRate {
  const missingInputs = factors.flatMap(factor => factor.value === null ? [factor.input] : []);
  const servedValues = factors.flatMap(factor => factor.value === null ? [] : [factor.value]);
  if (missingInputs.length > 0) return { status: "unserved", missingInputs };
  return { status: "served", rate: servedValues.reduce((product, value) => product * value, 1) };
}

interface AuthoredMovementAnimationRates {
  readonly run: number | null;
  readonly walk: number | null;
}

function getterRateFactor(input: string, authoredRate: number | null): PawnAnimationRateFactor {
  return { input, value: authoredRate === null ? null : animationRateReadByGetter(authoredRate) };
}

export function pawnMovementAnimationRates(moveMultiplier: number | null, authored: AuthoredMovementAnimationRates,
  npcSpeed: PawnAnimationRateFactor | null): PawnMovementAnimationRates {
  const movement: PawnAnimationRateFactor = { input: moveMultiplierUnservedGap.name, value: moveMultiplier };
  const npcSpeedFactors = npcSpeed === null ? [] : [npcSpeed];
  return {
    run: productOfServedFactors([getterRateFactor(runAnimRateUnservedGap.name, authored.run), ...npcSpeedFactors, movement]),
    walk: productOfServedFactors([getterRateFactor(walkAnimRateUnservedGap.name, authored.walk), ...npcSpeedFactors, movement]),
    wait: productOfServedFactors([movement]),
    turn: productOfServedFactors([movement]),
    poseTransition: productOfServedFactors([movement]),
  };
}

export function pacingAtRate(rate: PawnAnimationRate, tweenSeconds: number): ActorClipPacing {
  return { rate: rate.status === "served" ? rate.rate : sourcePacedClipPlay.rate, tweenSeconds };
}

export function pawnAnimationRateText(rate: PawnAnimationRate): string {
  return rate.status === "served" ? String(rate.rate) : `source rate (unserved: ${rate.missingInputs.join(", ")})`;
}
