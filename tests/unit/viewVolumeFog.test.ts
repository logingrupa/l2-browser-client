import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { DistanceFogTuple } from "../../src/environment/parseNativeTimeTables";
import { FOG_CONSTANTS } from "../../src/materials/ue2/model/constants/fogConstants";
import type { PhysicsVolumeFog } from "../../src/scene/world/lighting/tilePhysicsVolumeRecords";
import {
  advanceVolumeFogHistory, createColdVolumeFogHistory, tickVolumeFogHistory, type VolumeFogHistory, type VolumeFogSource,
} from "../../src/scene/world/viewVolumeFog";
import { shippedWaterVolumeFogTuple } from "../support/worldTimeOfDayFixture";

type TupleWords = readonly [argb: string, start: string, end: string];

interface HistoryRow {
  readonly previous: string;
  readonly selected: string;
  readonly tickDelta: string;
  readonly beforeTick: string;
  readonly afterRender: string;
  readonly ratioBefore: string;
  readonly ratioAfter: string;
  readonly route: "direct" | "history" | "ordinary";
  readonly start: string;
  readonly end: string;
  readonly rgb: string;
  readonly writtenARGBMask: string;
  readonly oldBefore: TupleWords;
  readonly oldAfter: TupleWords;
  readonly cachedBefore: TupleWords;
  readonly cachedAfter: TupleWords;
}

interface LiveFrame {
  readonly frame: number;
  readonly timer: string;
  readonly ratioAfter: string;
  readonly previous: string;
  readonly hitsHeadFirst: readonly string[];
  readonly selected: string;
  readonly selectedFields: Readonly<Record<string, string>>;
  readonly fogCall: { readonly returnSite: string; readonly enable: string; readonly start: string; readonly end: string; readonly argb: string };
}

interface Db25WaterFixtures {
  readonly waterHistory: { readonly waterClass: { readonly argb: string; readonly start: string; readonly end: string };
    readonly envInt: { readonly argb: string; readonly start: string; readonly end: string }; readonly groups: Readonly<Record<string, readonly HistoryRow[]>> };
  readonly liveWater20_20: readonly LiveFrame[];
}

const db25 = JSON.parse(readFileSync(new URL("../fixtures/environment/main-view-fog-db25-fixtures.json", import.meta.url), "utf8")) as Db25WaterFixtures;
const wordValue = (word: string) => Number.parseInt(word, 16) >>> 0;
const floatOfWord = (word: string) => new Float32Array(new Uint32Array([wordValue(word)]).buffer)[0]!;
const wordOfFloat = (value: number) => `0x${new Uint32Array(new Float32Array([value]).buffer)[0]!.toString(16).padStart(8, "0")}`;
const byteOf = (word: number, shift: number) => (word >>> shift) & 0xff;

function tupleOfWords(argb: string, start: string, end: string): DistanceFogTuple {
  const colour = wordValue(argb);
  return { colourBgra: [byteOf(colour, 0), byteOf(colour, 8), byteOf(colour, 16), byteOf(colour, 24)], startSourceUnits: floatOfWord(start), endSourceUnits: floatOfWord(end) };
}

const tupleOf = (words: { readonly argb: string; readonly start: string; readonly end: string }) => tupleOfWords(words.argb, words.start, words.end);
const waterClassTuple = tupleOf(db25.waterHistory.waterClass);
const envIntTuple = tupleOf(db25.waterHistory.envInt);
const fogOf = (distanceFog: boolean, waterVolume: boolean, useDistanceFogColour: boolean, tuple: DistanceFogTuple): PhysicsVolumeFog =>
  ({ distanceFog, waterVolume, useDistanceFogColour, tuple });
const replayVolumes: Readonly<Record<string, VolumeFogSource>> = {
  water: { fog: fogOf(true, true, false, waterClassTuple) },
  otherWater: { fog: fogOf(true, true, true, waterClassTuple) },
  dry: { fog: fogOf(false, false, false, tupleOfWords("0x00000000", "0x00000000", "0x00000000")) },
};
const routeOfReplay = { direct: "volume-direct", history: "volume-history", ordinary: null } as const;

function setTuple(target: VolumeFogHistory<VolumeFogSource>["old"], words: TupleWords): void {
  const tuple = tupleOfWords(...words);
  tuple.colourBgra.forEach((channel, index) => { target.colourBgra[index] = channel; });
  target.startSourceUnits = tuple.startSourceUnits;
  target.endSourceUnits = tuple.endSourceUnits;
}

const rgbWordOf = (history: VolumeFogHistory<VolumeFogSource>) =>
  `0x${((history.output.rgbBytes[0] << 16) | (history.output.rgbBytes[1] << 8) | history.output.rgbBytes[2]).toString(16).padStart(6, "0")}`;

describe("DB-25 water volume fog history (water-history.json x86 replays, Engine.dll 0x1065ebb8..0x1065ee46)", () => {
  it("reads the water class tuple 32,64,128 over 8 to 2000 and the Env.int [WaterVolume] target the time tables parse", () => {
    expect(waterClassTuple).toEqual({ colourBgra: [128, 64, 32, 64], startSourceUnits: 8, endSourceUnits: 2000 });
    expect(envIntTuple).toEqual(shippedWaterVolumeFogTuple);
    expect(FOG_CONSTANTS.volumeWaterHistory.runtimeDefault).toEqual({ weightPerSecond: 0.5, settledTimerSeconds: floatOfWord("0x49742400") });
    expect(FOG_CONSTANTS.volumeViewportFlag).toMatchObject({ id: "fog.volume-viewport-flag", status: "confirmed-interlude", runtimeDefault: true,
      interludeEvidence: "Core.dll 9462f87a GEdShowFogInViewports 0x102352e4" });
    expect(FOG_CONSTANTS.volumeViewportFlag.provenance).toMatch(/GEdShowFogInViewports && !IsWire.*no game-path writer and no INI binding/);
    expect(FOG_CONSTANTS.volumeHistoryClock).toMatchObject({ id: "fog.volume-history-clock", status: "unconfirmed", interludeEvidence: null,
      runtimeDefault: "controller-tick-per-render-frame" });
    expect(FOG_CONSTANTS.volumeHistoryClock.provenance).toMatch(/APlayerController::Tick 0x105d4f60 adds its float delta/);
  });

  it.each(Object.keys(db25.waterHistory.groups))("replays every %s row bit-exact: timer, ratio, old, cached, route, start, end and RGB", group => {
    const rows = db25.waterHistory.groups[group]!, [first] = rows;
    const history = createColdVolumeFogHistory<VolumeFogSource>();
    history.timer = floatOfWord(first!.beforeTick);
    history.ratio = floatOfWord(first!.ratioBefore);
    history.previous = replayVolumes[first!.previous]!;
    setTuple(history.old, first!.oldBefore);
    setTuple(history.cached, first!.cachedBefore);
    for (const row of rows) {
      expect(history.previous).toBe(replayVolumes[row.previous]);
      tickVolumeFogHistory(history, floatOfWord(row.tickDelta));
      const route = advanceVolumeFogHistory(history, replayVolumes[row.selected]!, envIntTuple);
      expect(route).toBe(routeOfReplay[row.route]);
      expect([wordOfFloat(history.timer), wordOfFloat(history.ratio)]).toEqual([row.afterRender, row.ratioAfter]);
      expect(history.old).toEqual(tupleOfWords(...row.oldAfter));
      expect(history.cached).toEqual(tupleOfWords(...row.cachedAfter));
      if (route === null) continue;
      expect([wordOfFloat(history.output.startSourceUnits), wordOfFloat(history.output.endSourceUnits), rgbWordOf(history)]).toEqual([row.start, row.end, row.rgb]);
      expect(row.writtenARGBMask).toBe(route === "volume-history" ? "0x00ffffff" : "0xffffffff");
    }
  });

  it("replays live 20_20 frames 5..a from frame 4: direct water entry, two history frames toward Env.int, then the dry default with the ratio kept", () => {
    const frames = db25.liveWater20_20, [dryFrame, ...waterFrames] = frames;
    expect(dryFrame).toMatchObject({ frame: 4, timer: "0x3f543c62", ratioAfter: "0x00000000", selected: "20_20.DefaultPhysicsVolume1", hitsHeadFirst: [] });
    const volumeOfFrame = (frame: LiveFrame): VolumeFogSource => {
      const fields = frame.selectedFields;
      return { fog: fogOf((wordValue(fields["0x00000498"]!) & 1) !== 0, (wordValue(fields["0x000004c0"]!) & 1) !== 0, false,
        tupleOfWords(fields["0x0000049c"]!, fields["0x000004a0"]!, fields["0x000004a4"]!)) };
    };
    const volumesByName = new Map<string, VolumeFogSource>([[dryFrame!.selected, volumeOfFrame(dryFrame!)]]);
    const history = createColdVolumeFogHistory<VolumeFogSource>();
    history.timer = floatOfWord(dryFrame!.timer);
    history.previous = volumesByName.get(dryFrame!.selected)!;
    const deltaWords: string[] = [];
    let timerWord = dryFrame!.timer;
    for (const frame of waterFrames) {
      const delta = Math.fround(floatOfWord(frame.timer) - floatOfWord(timerWord));
      deltaWords.push(wordOfFloat(delta));
      timerWord = frame.timer;
      if (!volumesByName.has(frame.selected)) volumesByName.set(frame.selected, volumeOfFrame(frame));
      const volume = volumesByName.get(frame.selected)!;
      expect(history.previous).toBe(volumesByName.get(frame.previous));
      tickVolumeFogHistory(history, delta);
      const route = advanceVolumeFogHistory(history, volume, envIntTuple);
      expect(wordOfFloat(history.timer)).toBe(frame.timer);
      expect(wordOfFloat(history.ratio)).toBe(frame.ratioAfter);
      const expectedRoute = { "0x1065ee2e": "volume-direct", "0x1065ee01": "volume-history", "0x1065f96c": null }[frame.fogCall.returnSite];
      expect(route).toBe(expectedRoute);
      if (route === null) continue;
      expect([wordOfFloat(history.output.startSourceUnits), wordOfFloat(history.output.endSourceUnits), rgbWordOf(history)])
        .toEqual([frame.fogCall.start, frame.fogCall.end, `0x${(wordValue(frame.fogCall.argb) & 0xffffff).toString(16).padStart(6, "0")}`]);
    }
    expect(deltaWords).toEqual(["0x3bb56580", "0x3bca6b00", "0x3bdcbb80", "0x3bc2cd80", "0x3bc01100", "0x3bc9f180"]);
    expect(waterFrames.map(frame => frame.hitsHeadFirst)).toEqual([...Array.from({ length: 3 }, () => ["20_20.WaterVolume5", "20_20.WaterVolume14"]), [], [], []]);
  });

  it("keeps the timer, ratio and tuples on a frame without a selected volume and remembers a volume without distance fog as the previous one", () => {
    const history = createColdVolumeFogHistory<VolumeFogSource>();
    expect(advanceVolumeFogHistory(history, null, envIntTuple)).toBeNull();
    expect(history.previous).toBeNull();
    expect(advanceVolumeFogHistory(history, replayVolumes.dry!, envIntTuple)).toBeNull();
    expect(history.previous).toBe(replayVolumes.dry);
    expect(advanceVolumeFogHistory(history, replayVolumes.water!, envIntTuple)).toBe("volume-direct");
    expect(history.output).toEqual({ rgbBytes: [32, 64, 128], startSourceUnits: 8, endSourceUnits: 2000 });
  });
});
