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
  readonly label: string;
  readonly value: number | null;
}

export type PawnMovementAnimationRateFactors = Readonly<Record<keyof PawnMovementAnimationRates, readonly PawnAnimationRateFactor[]>>;

const runAnimRateFactorLabel = "RunAnimRate[w] +0x1180";
const walkAnimRateFactorLabel = "WalkAnimRate[w] +0x1160";
export const npcSpeedFactorLabel = "npc_speed +0x58";
const moveMultiplierFactorLabel = "moveMultiplier +0x6b4";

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

function getterRateFactor(input: string, label: string, authoredRate: number | null): PawnAnimationRateFactor {
  return { input, label, value: authoredRate === null ? null : animationRateReadByGetter(authoredRate) };
}

export function pawnMovementAnimationRateFactors(moveMultiplier: number | null, authored: AuthoredMovementAnimationRates,
  npcSpeed: PawnAnimationRateFactor | null): PawnMovementAnimationRateFactors {
  const movement: PawnAnimationRateFactor = { input: moveMultiplierUnservedGap.name, label: moveMultiplierFactorLabel, value: moveMultiplier };
  const npcSpeedFactors = npcSpeed === null ? [] : [npcSpeed];
  return {
    run: [getterRateFactor(runAnimRateUnservedGap.name, runAnimRateFactorLabel, authored.run), ...npcSpeedFactors, movement],
    walk: [getterRateFactor(walkAnimRateUnservedGap.name, walkAnimRateFactorLabel, authored.walk), ...npcSpeedFactors, movement],
    wait: [movement],
    turn: [movement],
    poseTransition: [movement],
  };
}

export function pawnMovementAnimationRatesOfFactors(factors: PawnMovementAnimationRateFactors): PawnMovementAnimationRates {
  return { run: productOfServedFactors(factors.run), walk: productOfServedFactors(factors.walk), wait: productOfServedFactors(factors.wait),
    turn: productOfServedFactors(factors.turn), poseTransition: productOfServedFactors(factors.poseTransition) };
}

export function pawnAnimationRateFactorsText(factors: readonly PawnAnimationRateFactor[]): string {
  return factors.map(factor => factor.value === null ? `${factor.label} missing (${factor.input})` : `${factor.label} ${factor.value}`).join(" × ");
}

export function pacingAtRate(rate: PawnAnimationRate, tweenSeconds: number): ActorClipPacing {
  return { rate: rate.status === "served" ? rate.rate : sourcePacedClipPlay.rate, tweenSeconds };
}

export function pawnAnimationRateText(rate: PawnAnimationRate): string {
  return rate.status === "served" ? String(rate.rate) : `source rate (unserved: ${rate.missingInputs.join(", ")})`;
}
