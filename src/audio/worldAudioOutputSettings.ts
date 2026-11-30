export type WorldAudioBus = "music" | "ambience" | "effects";
export const worldAudioBuses: readonly WorldAudioBus[] = ["music", "ambience", "effects"];
export const WORLD_AUDIO_MAX_BUS_VOLUME = 10;

export interface WorldAudioLimiterSettings {
  headroomDb: number; thresholdDb: number; kneeDb: number; ratio: number; attackSeconds: number; releaseSeconds: number;
}

export const worldAudioLimiterDefaults: Readonly<WorldAudioLimiterSettings> = {
  headroomDb: -3, thresholdDb: -6, kneeDb: 0, ratio: 20, attackSeconds: .002, releaseSeconds: .15,
};
