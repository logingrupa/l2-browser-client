export const tweenZeroOneShotStartPosition = Math.fround(0.001);

export function channelPositionAfterUpdate(position: number, durationSeconds: number, deltaSeconds: number, playRate = 1): number {
  return Math.fround(position + Math.fround(playRate / durationSeconds) * Math.fround(deltaSeconds));
}
