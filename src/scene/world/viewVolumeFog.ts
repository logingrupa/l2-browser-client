import type { MutableBgraBytes } from "../../environment/model/nativeColourBytes";
import type { DistanceFogTuple } from "../../environment/parseNativeTimeTables";
import { FOG_CONSTANTS } from "../../materials/ue2/model/constants/fogConstants";
import type { PhysicsVolumeFog } from "./lighting/tilePhysicsVolumeRecords";

export type VolumeFogRoute = "volume-direct" | "volume-history";

export interface VolumeFogSource {
  readonly fog: PhysicsVolumeFog;
}

export interface MutableDistanceFogTuple {
  readonly colourBgra: MutableBgraBytes;
  startSourceUnits: number;
  endSourceUnits: number;
}

interface VolumeFogOutput {
  readonly rgbBytes: [red: number, green: number, blue: number];
  startSourceUnits: number;
  endSourceUnits: number;
}

export interface VolumeFogHistory<Volume extends VolumeFogSource> {
  timer: number;
  ratio: number;
  previous: Volume | null;
  readonly old: MutableDistanceFogTuple;
  readonly cached: MutableDistanceFogTuple;
  readonly output: VolumeFogOutput;
}

const { weightPerSecond, settledTimerSeconds } = FOG_CONSTANTS.volumeWaterHistory.runtimeDefault;
const byteMask = 0xff;
const blueChannel = 0;
const greenChannel = 1;
const redChannel = 2;
const zeroTuple = (): MutableDistanceFogTuple => ({ colourBgra: [0, 0, 0, 0], startSourceUnits: 0, endSourceUnits: 0 });

export function createColdVolumeFogHistory<Volume extends VolumeFogSource>(): VolumeFogHistory<Volume> {
  return { timer: 0, ratio: 0, previous: null, old: zeroTuple(), cached: zeroTuple(), output: { rgbBytes: [0, 0, 0], startSourceUnits: 0, endSourceUnits: 0 } };
}

export function tickVolumeFogHistory(history: Pick<VolumeFogHistory<VolumeFogSource>, "timer">, deltaSeconds: number): void {
  history.timer = Math.fround(history.timer + deltaSeconds);
}

function copyTuple(target: MutableDistanceFogTuple, source: DistanceFogTuple): void {
  for (let channel = 0; channel < target.colourBgra.length; channel += 1) target.colourBgra[channel] = source.colourBgra[channel]!;
  target.startSourceUnits = source.startSourceUnits;
  target.endSourceUnits = source.endSourceUnits;
}

function writeOutput(output: VolumeFogOutput, red: number, green: number, blue: number, startSourceUnits: number, endSourceUnits: number): void {
  output.rgbBytes[0] = red;
  output.rgbBytes[1] = green;
  output.rgbBytes[2] = blue;
  output.startSourceUnits = startSourceUnits;
  output.endSourceUnits = endSourceUnits;
}

const interpolate = (old: number, target: number, ratio: number) => old + ratio * (target - old);
const interpolatedChannel = (old: DistanceFogTuple, target: DistanceFogTuple, channel: number, ratio: number) =>
  Math.trunc(interpolate(old.colourBgra[channel]!, target.colourBgra[channel]!, ratio)) & byteMask;

function advanceWaterHistory(history: VolumeFogHistory<VolumeFogSource>, volumeChanged: boolean, target: DistanceFogTuple): void {
  if (volumeChanged) {
    if (history.ratio >= 1) { history.timer = 0; history.ratio = 0; }
    else {
      history.ratio = Math.fround(1 - history.ratio);
      history.timer = Math.fround(history.ratio + history.ratio);
      copyTuple(history.old, history.cached);
    }
    copyTuple(history.cached, target);
  }
  history.ratio = Math.fround(history.timer * weightPerSecond);
  if (history.ratio > 1) {
    copyTuple(history.old, target);
    history.timer = settledTimerSeconds;
    history.ratio = 1;
  }
  const { old, ratio } = history;
  writeOutput(history.output, interpolatedChannel(old, target, redChannel, ratio), interpolatedChannel(old, target, greenChannel, ratio),
    interpolatedChannel(old, target, blueChannel, ratio), Math.fround(interpolate(old.startSourceUnits, target.startSourceUnits, ratio)),
    Math.fround(interpolate(old.endSourceUnits, target.endSourceUnits, ratio)));
}

export function advanceVolumeFogHistory<Volume extends VolumeFogSource>(history: VolumeFogHistory<Volume>, volume: Volume | null,
  waterVolumeFog: DistanceFogTuple): VolumeFogRoute | null {
  if (volume === null) return null;
  const previous = history.previous;
  history.previous = volume;
  const { fog } = volume;
  if (!fog.distanceFog) return null;
  if (previous === null || !previous.fog.waterVolume) {
    const { colourBgra, startSourceUnits, endSourceUnits } = fog.tuple;
    writeOutput(history.output, colourBgra[redChannel], colourBgra[greenChannel], colourBgra[blueChannel], startSourceUnits, endSourceUnits);
    return "volume-direct";
  }
  advanceWaterHistory(history, previous !== volume, fog.useDistanceFogColour ? fog.tuple : waterVolumeFog);
  return "volume-history";
}
