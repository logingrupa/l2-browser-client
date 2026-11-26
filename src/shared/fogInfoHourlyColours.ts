export type FogColourBytes = readonly [number, number, number];

export interface FogRangeBounds {
  readonly min: number;
  readonly max: number;
}

export interface FogInfoColourKey {
  readonly time: number;
  readonly fogColourBytes: FogColourBytes;
  readonly skyColourBytes: FogColourBytes;
  readonly cloudColourBytes: readonly FogColourBytes[];
  readonly hazeRingColourBytes: readonly FogColourBytes[];
}

type FogInfoColourMember = (key: FogInfoColourKey) => FogColourBytes | undefined;

export interface FogSourcePosition {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface L2FogInfoRecord {
  readonly exportIndex: number;
  readonly sourceLocation: FogSourcePosition;
  readonly affectRange: FogRangeBounds;
  readonly textureDistance: number;
  readonly fogRanges: readonly FogRangeBounds[];
  readonly colours: readonly FogInfoColourKey[];
}

export interface WeightedFogInfo {
  readonly fogInfo: L2FogInfoRecord;
  readonly weight: number;
}

const hoursPerDay = 24;
const unmatchedHourColour: FogColourBytes = [0, 0, 0];

function interpolateFogColourChannel(from: number, to: number, weight: number): number {
  return Math.trunc(from + weight * (to - from));
}

export function interpolateFogColourBytes(from: FogColourBytes, to: FogColourBytes, weight: number): FogColourBytes {
  return [interpolateFogColourChannel(from[0], to[0], weight), interpolateFogColourChannel(from[1], to[1], weight), interpolateFogColourChannel(from[2], to[2], weight)];
}

interface FogInfoHourPair {
  readonly first: FogInfoColourKey;
  readonly second: FogInfoColourKey;
  readonly weight: number;
}

function pairSecondTime(colours: readonly FogInfoColourKey[], index: number): number {
  const second = colours[(index + 1) % colours.length]!;
  return index + 1 === colours.length ? second.time + hoursPerDay : second.time;
}

function fogInfoHourPairIndex(colours: readonly FogInfoColourKey[], nativeHour: number): number {
  const normalisedHour = ((nativeHour % hoursPerDay) + hoursPerDay) % hoursPerDay;
  for (let index = 0; index < colours.length; index++) {
    if (colours[index]!.time <= normalisedHour && normalisedHour <= pairSecondTime(colours, index)) return index;
  }
  return -1;
}

function fogInfoHourPairWeight(colours: readonly FogInfoColourKey[], index: number, nativeHour: number): number {
  const firstTime = colours[index]!.time;
  return Math.fround((nativeHour - firstTime) / (pairSecondTime(colours, index) - firstTime));
}

export function fogInfoHourPair(colours: readonly FogInfoColourKey[], hour: number): FogInfoHourPair | null {
  const nativeHour = Math.fround(hour), index = fogInfoHourPairIndex(colours, nativeHour);
  if (index < 0) return null;
  return { first: colours[index]!, second: colours[(index + 1) % colours.length]!, weight: fogInfoHourPairWeight(colours, index, nativeHour) };
}

export function fogInfoMemberAtHour(colours: readonly FogInfoColourKey[], hour: number, member: FogInfoColourMember): FogColourBytes | null {
  const pair = fogInfoHourPair(colours, hour);
  if (pair === null) return null;
  const from = member(pair.first), to = member(pair.second);
  return from === undefined || to === undefined ? null : interpolateFogColourBytes(from, to, pair.weight);
}

export function fogInfoScalarMemberAtHour(colours: readonly FogInfoColourKey[], hour: number, member: (key: FogInfoColourKey) => FogColourBytes): FogColourBytes {
  return fogInfoMemberAtHour(colours, hour, member) ?? unmatchedHourColour;
}

export function writeFogInfoColourAtHour(colours: readonly FogInfoColourKey[], hour: number, target: [number, number, number]): void {
  const nativeHour = Math.fround(hour), index = fogInfoHourPairIndex(colours, nativeHour);
  if (index < 0) { target[0] = unmatchedHourColour[0]; target[1] = unmatchedHourColour[1]; target[2] = unmatchedHourColour[2]; return; }
  const from = colours[index]!.fogColourBytes, to = colours[(index + 1) % colours.length]!.fogColourBytes, weight = fogInfoHourPairWeight(colours, index, nativeHour);
  target[0] = interpolateFogColourChannel(from[0], to[0], weight);
  target[1] = interpolateFogColourChannel(from[1], to[1], weight);
  target[2] = interpolateFogColourChannel(from[2], to[2], weight);
}
