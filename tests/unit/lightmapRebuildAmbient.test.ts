import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fGetHsv } from "../../src/environment/model/fGetHsv";
import { buildLightingTables } from "../../src/environment/model/lightmapRebuild/lightingTables";
import { lightmapAmbientBgra } from "../../src/environment/model/lightmapRebuild/lightmapAmbientColour";
import type { LightmapRebuildRecord } from "../../src/scene/world/lighting/decodeLightmapRebuildInputs";
import { decodeLightmapRebuildActors } from "../../src/scene/world/lighting/lightmapRebuildActors";
import { composeRebuiltLightmapRequest } from "../../src/scene/world/lighting/rebuiltLightmapRequest";
import { rebuildEnvironmentAtHourSix } from "../support/lightmapRebuildFixture";

interface ZoneAmbientInput {
  readonly AmbientHue: number;
  readonly AmbientSaturation: number;
  readonly AmbientBrightness: number;
}

interface HsvFixture {
  readonly function: string;
  readonly input: { readonly hue: number; readonly saturation: number; readonly brightness: number; readonly controlWord: string };
  readonly hsvPlane: readonly number[];
  readonly resultBGRA: readonly number[];
}

interface BuilderFixture {
  readonly function: string;
  readonly input: {
    readonly controlWord: string;
    readonly zone: ZoneAmbientInput;
    readonly lightmaps: readonly { readonly offsetX: number; readonly width: number; readonly height: number }[];
  };
  readonly resultBytesHex: string;
}

interface AmbientNativeDocument {
  readonly fixtures: readonly (HsvFixture | BuilderFixture)[];
  readonly first16: { readonly map: string; readonly zone: ZoneAmbientInput; readonly resultFirst16BGRA: readonly (readonly number[])[] };
}

interface SmallAmbientFixture {
  readonly function: string;
  readonly hsvPlane: readonly number[];
  readonly resultBGRA: readonly number[];
}

interface ZoneAmbientDb8Fixture {
  readonly hue: number;
  readonly saturation: number;
  readonly brightness: number;
  readonly controlWord: string;
  readonly ambientVector: readonly number[];
  readonly bspBaseBgra: readonly number[];
}

const readFixture = <Document>(fileName: string) => JSON.parse(readFileSync(new URL(`../fixtures/db16/${fileName}`, import.meta.url), "utf8")) as Document;
const document = readFixture<AmbientNativeDocument>("ambient-native.json");
const smallAmbientFixtures = readFixture<{ readonly ambientFixtures: readonly SmallAmbientFixture[] }>("dynamic-light-small-native.json").ambientFixtures;
const hsvFixtures = document.fixtures.filter((fixture): fixture is HsvFixture => fixture.function.startsWith("FColor(FGetHSV"));
const builderFixtures = document.fixtures.filter((fixture): fixture is BuilderFixture => fixture.function.startsWith("0x10675390"));

const zoneAmbientDb8 = JSON.parse(readFileSync(new URL("../fixtures/world/zone-ambient-db8-fixtures.json", import.meta.url), "utf8")) as {
  readonly source: { readonly fileSha256: string };
  readonly fixtures: readonly ZoneAmbientDb8Fixture[];
};
const liveControlWord = "0x27f";
const pageEdge = 512;
const levelInfoZoneIndex = 0;

const zoneAmbient = (zone: ZoneAmbientInput) => ({ hue: zone.AmbientHue, saturation: zone.AmbientSaturation, brightness: zone.AmbientBrightness });

function firstRowBytesOfAtlas(fixture: BuilderFixture): string {
  const ambient = lightmapAmbientBgra(zoneAmbient(fixture.input.zone));
  return fixture.input.lightmaps.flatMap(lightmap => new Array<readonly number[]>(lightmap.width).fill(ambient))
    .flat().map(byte => byte.toString(16).padStart(2, "0")).join("");
}

describe("lightmap ambient FColor(FGetHSV(H, S, V) * 0.5) against native Unicorn runs", () => {
  it("covers the five FGetHSV fixtures and the two builder fixtures", () => {
    expect(hsvFixtures).toHaveLength(5);
    expect(builderFixtures.map(fixture => fixture.input.controlWord)).toEqual(["0x37f", "0x7f"]);
  });

  it.each(hsvFixtures.map(fixture => [fixture.input.brightness, fixture] as const))("matches FGetHSV(0, 255, %s) bit for bit and its halved BGRA", (_brightness, fixture) => {
    const { hue, saturation, brightness } = fixture.input;
    Array.from(fGetHsv(hue, saturation, brightness)).forEach((component, index) => expect(Object.is(component, fixture.hsvPlane[index])).toBe(true));
    expect(lightmapAmbientBgra({ hue, saturation, brightness })).toEqual(fixture.resultBGRA);
  });

  it.each(builderFixtures.map(fixture => [fixture.input.controlWord, fixture] as const))(
    "fills the first atlas row of two 8-texel lightmaps like the native builder block at control word %s", (_controlWord, fixture) => {
      expect(firstRowBytesOfAtlas(fixture)).toBe(fixture.resultBytesHex);
    });

  it("reproduces the 20_20 first sixteen static texels of page 0 row 0 from ZoneInfo23", () => {
    expect(document.first16.map).toBe("20_20");
    const ambient = lightmapAmbientBgra(zoneAmbient(document.first16.zone));
    expect(document.first16.resultFirst16BGRA.every(texel => texel.every((byte, index) => byte === ambient[index]))).toBe(true);
    expect(ambient).toEqual([40, 40, 40, 127]);
  });

  it("reproduces the DB-17 20_10 ambient FColor(FGetHSV(140, 80, 70) * 0.5) at control word 0x027f", () => {
    expect(smallAmbientFixtures.map(fixture => fixture.function)).toEqual(["FColor(FGetHSV(140,80,70)*0.5)"]);
    const [fixture] = smallAmbientFixtures;
    Array.from(fGetHsv(140, 80, 70)).forEach((component, index) => expect(Object.is(component, fixture!.hsvPlane[index])).toBe(true));
    expect(lightmapAmbientBgra({ hue: 140, saturation: 80, brightness: 70 })).toEqual(fixture!.resultBGRA);
  });
});

function levelInfoZoneRecord(fixture: ZoneAmbientDb8Fixture) {
  const field = (name: string, value: number) => ({ field: name, value, provenance: "authored", declaringClass: "Engine.LevelInfo" });
  return { zoneIndex: levelInfoZoneIndex, actor: "20_21.LevelInfo0", actorClass: "Engine.LevelInfo",
    ambient: [field("AmbientBrightness", fixture.brightness), field("AmbientHue", fixture.hue), field("AmbientSaturation", fixture.saturation)] };
}

function levelInfoZoneLightmap(): LightmapRebuildRecord {
  return { zone: levelInfoZoneIndex, atlasX: 0, atlasY: 0, surface: { normal: [0, 0, 1], polyFlags: 0 },
    projection: { width: 1, height: 1, origin: [0, 0, 0], uStep: [1, 0, 0], vStep: [0, 1, 0] }, shadows: [] };
}

describe("BSP lightmap rebuild of a zone whose slot has no ZoneInfo (DB-8)", () => {
  const tables = buildLightingTables();

  it("reads the six rows of the pinned DB-8 ambient file", () => {
    expect(zoneAmbientDb8.source.fileSha256).toBe("72d9662ae988c97bb39a4e0adc6d7b747e3dc26333b39439d57d2dd8b9cfe8f8");
    expect(zoneAmbientDb8.fixtures).toHaveLength(6);
  });

  it.each(zoneAmbientDb8.fixtures.filter(fixture => fixture.controlWord === liveControlWord).map(fixture => [fixture.brightness, fixture] as const))(
    "matches the DB-8 FGetHSV(0, 255, %s) AmbientVector at the live control word 0x27f", (_brightness, fixture) => {
      Array.from(fGetHsv(fixture.hue, fixture.saturation, fixture.brightness)).slice(0, 3)
        .forEach((component, index) => expect(Object.is(component, fixture.ambientVector[index])).toBe(true));
    });

  it.each(zoneAmbientDb8.fixtures.map(fixture => [fixture.brightness, fixture.controlWord, fixture] as const))(
    "fills the lightmap from the LevelInfo ambient that GetZoneActor 0x10377910 returns, brightness %s at control word %s", (_brightness, _controlWord, fixture) => {
      const { zoneAmbients } = decodeLightmapRebuildActors({ lights: [], levelInfos: [] }, { zones: [levelInfoZoneRecord(fixture)] });
      const result = composeRebuiltLightmapRequest({ edge: pageEdge, records: [levelInfoZoneLightmap()], lights: [], zones: zoneAmbients, levelInfos: [],
        environment: rebuildEnvironmentAtHourSix }, tables);
      if (result.status !== "resolved") throw new Error(`Expected a rebuilt page, got ${result.reason}.`);
      const [red, green, blue, alpha] = result.value.rgba.subarray(0, 4);
      expect([blue, green, red, alpha]).toEqual(fixture.bspBaseBgra);
    });
});
