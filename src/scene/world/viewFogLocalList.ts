import type { BgraBytes, MutableBgraBytes } from "../../environment/model/nativeColourBytes";
import { ENVIRONMENT_ENGINE_CONSTANTS } from "../../environment/model/nativeEnvironmentEngineConstants";
import {
  writeFogInfoColourAtHour, type FogColourBytes, type FogRangeBounds, type FogSourcePosition, type L2FogInfoRecord, type WeightedFogInfo,
} from "../../shared/fogInfoHourlyColours";
import { lowByte, truncateToInt32 } from "../../shared/math/x87IntegerConversion";
import { fogInfoWeight, nativeFogInfoDistance, type EnvironmentFogPresetRange } from "../../materials/ue2/model/fog";

export interface LocalFogListRanges {
  readonly preset: EnvironmentFogPresetRange;
  readonly fogInfoRangeSlot: number;
}

export interface LocalFogListResult {
  readonly retained: readonly WeightedFogInfo[];
  readonly startSourceUnits: number;
  readonly endSourceUnits: number;
  readonly colourBgra: BgraBytes;
  readonly orderCanChangeResult: boolean;
}

export interface LocalFogListEvaluator {
  readonly fogInfos: readonly L2FogInfoRecord[];
  evaluate(referencePosition: FogSourcePosition, hour: number, ranges: LocalFogListRanges): LocalFogListResult;
}

interface WeightedFogInfoSlot {
  readonly fogInfo: L2FogInfoRecord;
  weight: number;
}

interface FogInfoHourColour {
  hour: number;
  readonly colour: [red: number, green: number, blue: number];
}

interface MutableLocalFogListResult {
  readonly retained: WeightedFogInfo[];
  startSourceUnits: number;
  endSourceUnits: number;
  readonly colourBgra: MutableBgraBytes;
  orderCanChangeResult: boolean;
}

const [baselineBlue, baselineGreen, baselineRed, baselineAlpha] = ENVIRONMENT_ENGINE_CONSTANTS.fogBaselineColour.value;

function blendedByte(current: number, target: number, weight: number): number {
  return lowByte(truncateToInt32(current + (target - current) * weight));
}

function retainsFogInfo(fogInfo: L2FogInfoRecord, distance: number): boolean {
  return fogInfo.affectRange.max >= distance || distance < fogInfo.textureDistance;
}

function sameRangeAndColour(range: FogRangeBounds, colour: FogColourBytes, otherRange: FogRangeBounds, otherColour: FogColourBytes): boolean {
  return range.min === otherRange.min && range.max === otherRange.max && colour[0] === otherColour[0] && colour[1] === otherColour[1] && colour[2] === otherColour[2];
}

export function createLocalFogListEvaluator(fogInfos: readonly L2FogInfoRecord[]): LocalFogListEvaluator {
  const slots: WeightedFogInfoSlot[] = fogInfos.map(fogInfo => ({ fogInfo, weight: 0 }));
  const hourColours: FogInfoHourColour[] = fogInfos.map(() => ({ hour: Number.NaN, colour: [0, 0, 0] }));
  const result: MutableLocalFogListResult = { retained: [], startSourceUnits: 0, endSourceUnits: 0, colourBgra: [baselineBlue, baselineGreen, baselineRed, baselineAlpha],
    orderCanChangeResult: false };
  const hourColourOf = (index: number, hour: number): FogColourBytes => {
    const cached = hourColours[index]!, nativeHour = Math.fround(hour);
    if (cached.hour !== nativeHour) { cached.hour = nativeHour; writeFogInfoColourAtHour(fogInfos[index]!.colours, hour, cached.colour); }
    return cached.colour;
  };
  return {
    fogInfos,
    evaluate(referencePosition, hour, { preset, fogInfoRangeSlot }) {
      const colour = result.colourBgra;
      result.retained.length = 0;
      result.startSourceUnits = preset.startSourceUnits;
      result.endSourceUnits = preset.endSourceUnits;
      colour[0] = baselineBlue; colour[1] = baselineGreen; colour[2] = baselineRed; colour[3] = baselineAlpha;
      let firstRange: FogRangeBounds | null = null, firstColour: FogColourBytes | null = null, partialCount = 0, differentTarget = false;
      for (let index = 0; index < slots.length; index += 1) {
        const slot = slots[index]!, fogInfo = slot.fogInfo;
        const distance = nativeFogInfoDistance(referencePosition, fogInfo.sourceLocation);
        if (!retainsFogInfo(fogInfo, distance)) continue;
        slot.weight = fogInfoWeight(fogInfo.affectRange, distance, fogInfo.colours.length);
        result.retained.push(slot);
        if (slot.weight === 0) continue;
        const range = fogInfo.fogRanges[fogInfoRangeSlot]!, target = hourColourOf(index, hour), weight = slot.weight;
        result.startSourceUnits = Math.fround(result.startSourceUnits + (range.min - result.startSourceUnits) * weight);
        result.endSourceUnits = Math.fround(result.endSourceUnits + (range.max - result.endSourceUnits) * weight);
        colour[2] = blendedByte(colour[2], target[0], weight);
        colour[1] = blendedByte(colour[1], target[1], weight);
        colour[0] = blendedByte(colour[0], target[2], weight);
        if (weight < 1) partialCount += 1;
        if (firstRange === null || firstColour === null) { firstRange = range; firstColour = target; }
        else if (!sameRangeAndColour(range, target, firstRange, firstColour)) differentTarget = true;
      }
      result.orderCanChangeResult = partialCount >= 2 || differentTarget;
      return result;
    },
  };
}
