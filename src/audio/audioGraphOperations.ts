import type { WorldAudioVector } from "./WorldAudioMixer";

interface PositionedAudioTarget {
  positionX?: AudioParam; positionY?: AudioParam; positionZ?: AudioParam;
  setPosition?: (x: number, y: number, z: number) => void;
}

export function setAudioParameterSmoothly(parameter: AudioParam, value: number, context: AudioContext | undefined, rampSeconds = .04): void {
  if (context && rampSeconds > 0 && typeof parameter.setTargetAtTime === "function") {
    try { parameter.cancelScheduledValues?.(context.currentTime); parameter.setTargetAtTime(value, context.currentTime, rampSeconds / 3); return; }
    catch {}
  }
  parameter.value = value;
}

export function setAudioPosition(target: PositionedAudioTarget, [x, y, z]: WorldAudioVector): void {
  if (target.positionX && target.positionY && target.positionZ) {
    target.positionX.value = x; target.positionY.value = y; target.positionZ.value = z;
  } else target.setPosition?.(x, y, z);
}

export function rampAudioParameter(parameter: AudioParam, context: AudioContext, from: number, to: number, seconds: number): void {
  const now = context.currentTime;
  try {
    parameter.cancelScheduledValues?.(now);
    parameter.setValueAtTime?.(from, now);
    if (seconds > 0 && typeof parameter.linearRampToValueAtTime === "function") parameter.linearRampToValueAtTime(to, now + seconds);
    else parameter.value = to;
  } catch { parameter.value = to; }
}

export const decibelsToGain = (decibels: number): number => 10 ** (decibels / 20);

export function disconnectAudioNodes(nodes: readonly (AudioNode | undefined)[]): void {
  for (const node of nodes) { try { node?.disconnect(); } catch {} }
}
