import { lowByte, truncateToInt32 } from "../../shared/math/x87IntegerConversion";

export type FogTransitionBgra = [blue: number, green: number, red: number, alpha: number];

export interface FogTransitionState {
  readonly targetColourBgra: FogTransitionBgra;
  targetStart: number;
  targetEnd: number;
  readonly oldColourBgra: FogTransitionBgra;
  oldStart: number;
  oldEnd: number;
  readonly colourBgra: FogTransitionBgra;
  start: number;
  end: number;
  duration: number;
  remaining: number;
}

const coldTargetColourBgra: readonly [number, number, number, number] = [0, 0, 0, 255];

function copyBgra(target: FogTransitionBgra, source: readonly number[]): void {
  target[0] = source[0]!; target[1] = source[1]!; target[2] = source[2]!; target[3] = source[3]!;
}

export function createColdFogTransitionState(presetStartSourceUnits: number, presetEndSourceUnits: number, fogSpeedSeconds: number): FogTransitionState {
  const duration = Math.fround(fogSpeedSeconds);
  return { targetColourBgra: [...coldTargetColourBgra], targetStart: Math.fround(presetStartSourceUnits), targetEnd: Math.fround(presetEndSourceUnits),
    oldColourBgra: [...coldTargetColourBgra], oldStart: 0, oldEnd: 0, colourBgra: [...coldTargetColourBgra], start: 0, end: 0, duration, remaining: duration };
}

export function setFogTransitionColourTarget(state: FogTransitionState, colourBgra: readonly number[]): void {
  copyBgra(state.targetColourBgra, colourBgra);
}

export function setFogTransitionRgbTarget(state: FogTransitionState, red: number, green: number, blue: number): void {
  state.targetColourBgra[0] = blue; state.targetColourBgra[1] = green; state.targetColourBgra[2] = red;
}

export function setFogTransitionRangeTarget(state: FogTransitionState, start: number, end: number): void {
  state.targetStart = Math.fround(start);
  state.targetEnd = Math.fround(end);
}

export function setFogTransitionDuration(state: FogTransitionState, seconds: number): void {
  state.duration = Math.fround(seconds);
}

export function snapshotFogTransition(state: FogTransitionState): void {
  copyBgra(state.oldColourBgra, state.colourBgra);
  state.oldStart = state.start;
  state.oldEnd = state.end;
  state.remaining = state.duration;
}

export function seedFogTransitionColourFromTarget(state: FogTransitionState): void {
  copyBgra(state.oldColourBgra, state.targetColourBgra);
  copyBgra(state.colourBgra, state.targetColourBgra);
}

function interpolatedByte(from: number, to: number, amount: number): number {
  return lowByte(truncateToInt32(from + (to - from) * amount));
}

export function updateFogTransition(state: FogTransitionState, deltaSeconds: number): void {
  if (!(state.remaining > 0)) {
    copyBgra(state.oldColourBgra, state.targetColourBgra);
    copyBgra(state.colourBgra, state.targetColourBgra);
    state.oldStart = state.start = state.targetStart;
    state.oldEnd = state.end = state.targetEnd;
    state.remaining = 0;
    return;
  }
  state.remaining = Math.fround(state.remaining - deltaSeconds);
  const amount = Math.fround(1 - state.remaining / state.duration);
  const { oldColourBgra: from, targetColourBgra: to, colourBgra: colour } = state;
  state.start = Math.fround(state.oldStart + (state.targetStart - state.oldStart) * amount);
  state.end = Math.fround(state.oldEnd + (state.targetEnd - state.oldEnd) * amount);
  colour[0] = interpolatedByte(from[0], to[0], amount);
  colour[1] = interpolatedByte(from[1], to[1], amount);
  colour[2] = interpolatedByte(from[2], to[2], amount);
}
