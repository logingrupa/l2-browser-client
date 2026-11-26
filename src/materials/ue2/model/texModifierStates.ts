import type { RandomStream } from "../../../shared/random";
import { TEXTURE_COORDINATE_CONSTANTS } from "./constants/textureCoordinateConstants";

export interface TexOscillatorJitterState {
  lastSu: number;
  lastSv: number;
  currentUJitter: number;
  currentVJitter: number;
}

export interface TexModifierStates {
  readonly randomSource: RandomStream;
  jitterStateOf(texOscillatorNodeId: string): TexOscillatorJitterState;
}

export interface TexOscillatorJitterAxisInput {
  readonly axis: "U" | "V";
  readonly cycles: number;
  readonly phase: number;
  readonly amplitude: number;
}

const f32 = Math.fround;
const { randomShift, randomMask, randomDivisor, rollThreshold } = TEXTURE_COORDINATE_CONSTANTS.oscillatorJitterState.value;

export function createTexModifierStates(randomSource: RandomStream): TexModifierStates {
  const jitterStates = new Map<string, TexOscillatorJitterState>();
  return {
    randomSource,
    jitterStateOf(texOscillatorNodeId) {
      const existing = jitterStates.get(texOscillatorNodeId);
      if (existing !== undefined) return existing;
      const created: TexOscillatorJitterState = { lastSu: 0, lastSv: 0, currentUJitter: 0, currentVJitter: 0 };
      jitterStates.set(texOscillatorNodeId, created);
      return created;
    },
  };
}

export function appFrandUnit(randomSource: RandomStream): number {
  return f32(((randomSource.nextUint32() >>> randomShift) & randomMask) / randomDivisor);
}

export function stepTexOscillatorJitterAxis(state: TexOscillatorJitterState, input: TexOscillatorJitterAxisInput, randomSource: RandomStream): number {
  const bookmark = input.axis === "U" ? "lastSu" : "lastSv", current = input.axis === "U" ? "currentUJitter" : "currentVJitter";
  const cycles = f32(input.cycles);
  const cycleStart = () => f32(Math.floor(cycles) + input.phase);
  if (state[bookmark] < rollThreshold || cycles + rollThreshold < state.lastSu) state[bookmark] = cycleStart();
  if (cycles - state[bookmark] > rollThreshold) {
    state[current] = f32(appFrandUnit(randomSource) * input.amplitude);
    state[bookmark] = cycleStart();
  }
  return state[current];
}
