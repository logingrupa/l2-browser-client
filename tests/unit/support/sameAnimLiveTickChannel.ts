import type { PawnSameAnimChannel } from "../../../src/animation/pawnSameAnimCheck";

export interface LiveTickChannelZero {
  readonly clip: string;
  readonly frame: number;
  readonly rate: number;
}

export function sameAnimChannelLeftByLiveTick({ clip, frame, rate }: LiveTickChannelZero, frameCount: number): PawnSameAnimChannel {
  return { clip, position: frame, channelRate: rate, frameCount, animating: frame < 0 || rate !== 0 };
}
