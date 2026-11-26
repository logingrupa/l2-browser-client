import { readFileSync } from "node:fs";
import type { Scene } from "@babylonjs/core/scene";
import type { SubLightCount } from "../../src/environment/model/nativeEnvironmentColours";
import type { NativeEnvironmentSetup } from "../../src/environment/model/nativeEnvironmentManager";
import type { NativeEnvironmentTables, NativeEnvironmentTypeTables } from "../../src/environment/model/nativeEnvironmentTypeTables";
import type { ReadRealSeconds } from "../../src/environment/model/nativeTimeClock";
import type { EnvironmentFogRanges } from "../../src/materials/ue2/model/fog";
import type { DistanceFogTuple, NativeTimeTablesExport, SkyEnvironmentBinding } from "../../src/environment/parseNativeTimeTables";
import { provideWorldTimeOfDay, startWorldTimeOfDay, type RunningWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { createSceneViewFog, provideSceneViewFog } from "../../src/scene/world/sceneViewFog";
import { fogReferencePawnFor } from "../../src/scene/world/fogReferencePawn";
import { provideSceneLevelClock } from "../../src/scene/world/sceneLevelClock";
import { readDayNightLoadedTables } from "./dayNightFixtures";

export const shippedEnvironmentSetup: NativeEnvironmentSetup = { isClock: true, timeRatio: 6, startTimeHours: 12, shadowTickHours: Math.fround(0.1),
  slopeSunAngleDegrees: 30 };

export const shippedSkyBindings: readonly SkyEnvironmentBinding[] = [
  { setupKey: "SKYBOX", objectName: "SkybackgroundColor", section: "SkyBoxColor" },
  { setupKey: "HAZERING", objectName: "HazeRing_Final", section: "HazeringColor" },
  { setupKey: "CLOUD1", objectName: "Cloud_Final", section: "CloudColor1" },
  { setupKey: "CLOUD2", objectName: "StarField_Final01", section: "CloudColor2" },
  { setupKey: "CLOUD3", objectName: "StarField_Final02", section: "CloudColor3" },
];

export const shippedEnvironmentFogRanges: EnvironmentFogRanges = { startRanges: [1, 1.5, 2, 2.5, 4], endRanges: [4, 5, 6, 7, 10] };

export const shippedFogSpeedSeconds = 1;

const shippedWaterVolumeFog = { colour: { R: 39, G: 87, B: 126, A: 255 }, start: 200, end: 3000 };

export const shippedWaterVolumeFogTuple: DistanceFogTuple = { colourBgra: [shippedWaterVolumeFog.colour.B, shippedWaterVolumeFog.colour.G, shippedWaterVolumeFog.colour.R,
  shippedWaterVolumeFog.colour.A], startSourceUnits: shippedWaterVolumeFog.start, endSourceUnits: shippedWaterVolumeFog.end };

export const installedSubLightCount: SubLightCount = { status: "staged",
  count: (JSON.parse(readFileSync(new URL("../fixtures/environment/bsp-sun-pass-rm33-fixtures.json", import.meta.url), "utf8")) as { readonly installedSubLightCount: number }).installedSubLightCount };

export function dayNightTimeTables(setup: NativeEnvironmentSetup = shippedEnvironmentSetup): NativeTimeTablesExport {
  return { setup, subLightCount: installedSubLightCount, tables: readDayNightLoadedTables(), skyBindings: shippedSkyBindings, fogRanges: shippedEnvironmentFogRanges,
    fogSpeedSeconds: shippedFogSpeedSeconds, waterVolumeFog: shippedWaterVolumeFogTuple };
}

export function provideDayNightTimeOfDay(scene: Scene, readRealSeconds: ReadRealSeconds = () => 0,
  setup: NativeEnvironmentSetup = shippedEnvironmentSetup): RunningWorldTimeOfDay {
  const timeOfDay = startWorldTimeOfDay(scene, dayNightTimeTables(setup), readRealSeconds);
  provideWorldTimeOfDay(scene, timeOfDay);
  provideSceneLevelClock(scene);
  provideSceneViewFog(scene, createSceneViewFog(scene, timeOfDay, { position: () => fogReferencePawnFor(scene).position() }));
  return timeOfDay;
}

function setting(key: string, value: unknown) {
  return { key, value, source: "file", recordIndex: 0, valueSourceOffset: 0, raw: String(value), unresolved: null };
}

function tableDocument(section: string, kind: "rgb" | "hsv" | "scale", values: readonly Record<string, number>[]) {
  return { section, kind, sectionPresent: true, num: values.length, numRecordIndex: 0, numSourceOffset: 0, unresolved: [],
    rows: values.map((rowValues, index) => ({ key: `Row${index + 1}`, keyNumber: index + 1, recordIndex: index, line: index + 1, sourceOffset: index,
      valueSourceOffset: index, raw: "", values: rowValues, defaultedFields: [], unresolved: [] })) };
}

function typeTablesDocument(typeTables: NativeEnvironmentTypeTables) {
  return [
    ...Object.entries(typeTables.colour).map(([section, rows]) => tableDocument(section, "rgb", rows.map(row => ({ T: row.time, R: row.red, G: row.green, B: row.blue })))),
    ...Object.entries(typeTables.hsv).map(([section, rows]) => tableDocument(section, "hsv",
      rows.map(row => ({ T: row.time, Hue: row.hue, Sat: row.saturation, Bri: row.brightness })))),
    ...Object.entries(typeTables.scale).map(([section, rows]) => tableDocument(section, "scale", rows.map(row => ({ T: row.time, S: row.scale })))),
  ];
}

export function timeTablesDocument(tables: NativeEnvironmentTables = readDayNightLoadedTables()) {
  const setup = shippedEnvironmentSetup;
  const environmentTypes = [...tables].map(([environmentType, typeTables]) => ({ file: `timeenv${environmentType}.int`, originalSha256: "a".repeat(64),
    decodedSha256: "b".repeat(64), environmentType, environmentTypeSource: "file", environmentTypeRecordIndex: 0, mergedDuplicateSections: [],
    tables: typeTablesDocument(typeTables), unresolved: [] }));
  const tableCount = environmentTypes.reduce((count, entry) => count + entry.tables.length, 0);
  const rowCount = environmentTypes.reduce((count, entry) => count + entry.tables.reduce((rows, table) => rows + table.rows.length, 0), 0);
  return {
    schemaVersion: 3, kind: "native-environment-time-tables", rules: { path: "recipes/world/environment-native-rules.json", canonicalSha256: "c".repeat(64) },
    setup: { file: "Env.int", section: "EnvSetup",
      values: { IsClock: setting("IsClock", setup.isClock), TimeRatio: setting("TimeRatio", setup.timeRatio), StartTime: setting("StartTime", setup.startTimeHours),
        ShadowTick: setting("ShadowTick", setup.shadowTickHours), SlopeSunAngle: setting("SlopeSunAngle", setup.slopeSunAngleDegrees),
        SubLightNum: setting("SubLightNum", installedSubLightCount.status === "staged" ? installedSubLightCount.count : null), TimeEnvFileNum: setting("TimeEnvFileNum", tables.size) },
      bindings: { SKYBOX: setting("SKYBOX", "SkybackgroundColor"), HAZERING: setting("HAZERING", "HazeRing_Final"), NumCloudColor: setting("NumCloudColor", 3),
        CLOUD: ["Cloud_Final", "StarField_Final01", "StarField_Final02"].map((objectName, index) => ({ index: index + 1, ...setting(`CLOUD${index + 1}`, objectName) })) },
      timeEnvironmentFiles: [...tables.keys()].map((environmentType, index) => ({ index, ...setting(`TimeEnvFileName${index}`, `timeenv${environmentType}.int`) })),
      fog: { section: "FOG", startRanges: shippedEnvironmentFogRanges.startRanges.map((value, index) => ({ index: index + 1, ...setting(`StartRange${index + 1}`, value) })),
        endRanges: shippedEnvironmentFogRanges.endRanges.map((value, index) => ({ index: index + 1, ...setting(`EndRange${index + 1}`, value) })),
        FogSpeed: setting("FogSpeed", shippedFogSpeedSeconds) },
      waterVolumeFog: { section: "WaterVolume", WaterVolumeFogColor: setting("WaterVolumeFogColor", shippedWaterVolumeFog.colour),
        WaterVolumeFogStart: setting("WaterVolumeFogStart", shippedWaterVolumeFog.start), WaterVolumeFogEnd: setting("WaterVolumeFogEnd", shippedWaterVolumeFog.end) } },
    environmentTypes, tableCount, rowCount, unresolved: [] as string[], typedComplete: true,
  };
}
