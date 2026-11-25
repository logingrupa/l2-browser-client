import { untracedTransitionFields, type NativeEnvironmentBlend } from "../../src/environment/model/nativeEnvironmentManager";
import type { RebuildLightEnvironment } from "../../src/scene/world/lighting/rebuildShadowLights";
import type { HourlyEnvironmentLighting } from "../../src/scene/world/worldTimeOfDay";
import { hourlyEnvironmentAt, terrainMapEdge, terrainSectorLightingArrays, type TerrainSectorFixture } from "./hourlyLightingInputsFixture";
import { readHourlyLightingFixtures } from "./hourlyLightingFixtures";
import { bytesFromHex, float32FromHex, readTerrainSector20Fixture, readTerrainSector20StagedLitVertices, type TerrainSector20Light } from "./terrainSector20Fixture";
import { tileLightingArrays, tileLightingRecordsDocument } from "./tileLightingFixture";
import type { TypedPayloadFixtureArray } from "./typedPayloadFixture";

export interface TerrainSector20Payload {
  readonly arrays: TypedPayloadFixtureArray[];
  readonly sector: TerrainSectorFixture;
  readonly environment: HourlyEnvironmentLighting;
  readonly rebuildEnvironment: RebuildLightEnvironment;
}

const levelInfoExportIndex = 1;
const settledBlend: NativeEnvironmentBlend = { oldType: 0, targetType: 0, weight: 1, transitionFields: untracedTransitionFields };

const lightField = (field: string, value: unknown) => ({ declaringClass: "Engine.Light", field, provenance: "authored", value });
const ueZeroField = (field: string) => ({ declaringClass: "Engine.Light", field, provenance: "ue-zero", value: null });

function lightRecord(light: TerrainSector20Light, fieldOverrides: Readonly<Record<string, unknown>>) {
  const properties = { ...light.actorProperties, ...fieldOverrides };
  const [x, y, z] = light.locationHex.map(float32FromHex);
  return { exportIndex: light.exportIndex, object: light.objectName, actorClass: "Engine.Light", fields: [
    ...Object.entries(properties).map(([field, value]) => lightField(field, value)), lightField("Location", { X: x, Y: y, Z: z }),
    ueZeroField("LightPeriod"), ueZeroField("LightPhase")] };
}

function sector20IntensityArrays(): TypedPayloadFixtureArray[] {
  const fixture = readTerrainSector20Fixture(), { context } = readHourlyLightingFixtures();
  const [previousMap, nextMap] = fixture.tintMapTimes.map(time => context.tIntMapTimes.indexOf(time));
  if (previousMap === undefined || nextMap === undefined || previousMap < 0 || nextMap < 0) throw new Error("The DB-7 TIntMap keys do not hold the DB-20 times.");
  const samplesPerMap = terrainMapEdge * terrainMapEdge;
  const intensity = new Array<number>(context.tIntMapTimes.length * samplesPerMap).fill(0);
  for (const row of fixture.stream) {
    const sample = row.globalRow * terrainMapEdge + row.globalColumn;
    intensity[previousMap * samplesPerMap + sample] = row.previousIntensity;
    intensity[nextMap * samplesPerMap + sample] = row.nextIntensity;
  }
  return [
    { name: "TINT.time", type: "float32", values: context.tIntMapTimes },
    { name: "TINT.width", type: "uint32", values: [terrainMapEdge] },
    { name: "TINT.height", type: "uint32", values: [terrainMapEdge] },
    { name: "TINT.intensity", type: "uint8", values: intensity },
  ];
}

export function terrainSector20Sector(): TerrainSectorFixture {
  const fixture = readTerrainSector20Fixture(), staged = readTerrainSector20StagedLitVertices();
  return {
    sectorIndex: fixture.sector.sectorIndex,
    lights: fixture.lights.map(light => ({ light: light.exportIndex, maskBytes: Array.from(bytesFromHex(light.visibilityMaskHex)) })),
    litRows: Array.from(staged.litVertices, (vertex, row) => ({ vertex, position: Array.from(staged.positions.subarray(row * 3, row * 3 + 3)),
      normal: Array.from(staged.normals.subarray(row * 3, row * 3 + 3)), serializedColour: [...staged.serializedColours[row]!] })),
  };
}

export interface TerrainSector20PayloadOptions {
  readonly sector?: TerrainSectorFixture;
  readonly otherSectors?: readonly TerrainSectorFixture[];
  readonly lightFields?: Readonly<Record<string, unknown>>;
}

export function terrainSector20Payload(options: TerrainSector20PayloadOptions = {}): TerrainSector20Payload {
  const fixture = readTerrainSector20Fixture();
  const sector = options.sector ?? terrainSector20Sector();
  const records = { ...tileLightingRecordsDocument(), lights: fixture.lights.map(light => lightRecord(light, options.lightFields ?? {})),
    levelInfos: [{ exportIndex: levelInfoExportIndex, fields: [{ declaringClass: "Engine.LevelInfo", field: "Brightness", provenance: "class-default",
      value: fixture.levelBrightness.value }] }] };
  const hour = float32FromHex(fixture.hourFloat32Hex);
  const terrainLight = fixture.hsvTerrainLightHex.map(float32FromHex) as [number, number, number, number];
  const environment: HourlyEnvironmentLighting = { ...hourlyEnvironmentAt(hour), terrainAmbient: { status: "resolved", value: fixture.terrainAmbientRGB },
    terrainLight: { status: "resolved", value: terrainLight } };
  const rebuildEnvironment: RebuildLightEnvironment = { hour, hourSource: "server-time", dayPart: 0, celestialPhiDegrees: 0, slopeSunAngle: 0,
    frozen: { value: false, verified: true }, tables: new Map(), blend: settledBlend, levelTimeSeconds: 0 };
  return { arrays: [...tileLightingArrays(records), ...sector20IntensityArrays(), ...terrainSectorLightingArrays([sector, ...(options.otherSectors ?? [])])], sector, environment, rebuildEnvironment };
}
