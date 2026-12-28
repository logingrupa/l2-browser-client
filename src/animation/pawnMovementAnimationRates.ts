import { sourcePacedClipPlay, type ActorClipPacing } from "./actorClipPlayback";
import { moveMultiplierUnservedGap, runAnimRateUnservedGap, walkAnimRateUntracedGap } from "./pawnLocomotionNamedGaps";

export const ordinaryGroundWaitTweenSeconds = Math.fround(0.2);
export const stationaryTurnTweenSeconds = Math.fround(0.1);
export const untracedTweenSeconds = sourcePacedClipPlay.tweenSeconds;

export type PawnAnimationRate =
  | { readonly status: "served"; readonly rate: number }
  | { readonly status: "unserved"; readonly missingInputs: readonly string[] };

export interface PawnMovementAnimationRates {
  readonly run: PawnAnimationRate;
  readonly walk: PawnAnimationRate;
  readonly wait: PawnAnimationRate;
  readonly turn: PawnAnimationRate;
}

interface RateFactor {
  readonly input: string;
  readonly value: number | null;
}

function productOfServedFactors(factors: readonly RateFactor[]): PawnAnimationRate {
  const missingInputs = factors.flatMap(factor => factor.value === null ? [factor.input] : []);
  const servedValues = factors.flatMap(factor => factor.value === null ? [] : [factor.value]);
  if (missingInputs.length > 0) return { status: "unserved", missingInputs };
  return { status: "served", rate: servedValues.reduce((product, value) => product * value, 1) };
}

export function pawnMovementAnimationRates(moveMultiplier: number | null): PawnMovementAnimationRates {
  const movement: RateFactor = { input: moveMultiplierUnservedGap.name, value: moveMultiplier };
  return {
    run: productOfServedFactors([{ input: runAnimRateUnservedGap.name, value: null }, movement]),
    walk: productOfServedFactors([{ input: walkAnimRateUntracedGap.name, value: null }, movement]),
    wait: productOfServedFactors([movement]),
    turn: productOfServedFactors([movement]),
  };
}

export function pacingAtRate(rate: PawnAnimationRate, tweenSeconds: number): ActorClipPacing {
  return { rate: rate.status === "served" ? rate.rate : sourcePacedClipPlay.rate, tweenSeconds };
}

export function pawnAnimationRateText(rate: PawnAnimationRate): string {
  return rate.status === "served" ? String(rate.rate) : `source rate (unserved: ${rate.missingInputs.join(", ")})`;
}
