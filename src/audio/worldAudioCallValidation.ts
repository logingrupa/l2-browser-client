import type { WorldAudioVector } from "./WorldAudioMixer";

export const describeAudioFailure = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

export const isNonEmptyIdentifier = (value: string): boolean => typeof value === "string" && value.trim().length > 0;

export const isFiniteWorldAudioVector = (value: unknown): value is WorldAudioVector =>
  Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
