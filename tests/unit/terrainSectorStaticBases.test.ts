import { describe, expect, it } from "vitest";
import { worldLightRadius } from "../../src/environment/model/lightmapRebuild/worldLightRadius";
import { lightSampleIntensity, type LightSampler } from "../../src/environment/model/lightSampleIntensity";
import { terrainSectorVertexCount } from "../../src/environment/model/terrainSectorLayout";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { LightActorRecords } from "../../src/scene/world/lighting/lightmapRebuildActors";
import { buildTerrainSectorStaticBases, resolvedStaticBase, terrainSectorStaticBaseReasons, type TerrainSectorStaticBases } from "../../src/scene/world/lighting/terrainSectorStaticBases";
import { terrainStaticLightReasons, terrainStaticLightResolver } from "../../src/scene/world/lighting/terrainStaticLights";
import { readTerrainSector20Fixture } from "../support/terrainSector20Fixture";
import { terrainSector20Payload, terrainSector20Sector, type TerrainSector20PayloadOptions } from "../support/terrainSector20Payload";
import { bgraBytesFromHex, readTerrainShortMaskSectorsFixture, shortMaskLightRecord, shortMaskSectorFixture, shortMaskSectorLitVertices } from "../support/terrainShortMaskSectorsFixture";
import { tileLightingPayload } from "../support/tileLightingFixture";

const fixture = readTerrainSector20Fixture();
const sector20 = fixture.sector.sectorIndex;
const edgeSector = 15 * 16 + 3;
const colourChannels = 4;
const intensityMapCount = 8;
const coveredVertices = new Set(fixture.lights.flatMap(light => light.streamLitVertices));

function decoded(options: TerrainSector20PayloadOptions = {}) {
  const built = terrainSector20Payload(options);
  const payload = tileLightingPayload(built.arrays);
  const { hourly } = decodeTileLighting(payload.assetRecord, payload.payloadBytes);
  if (hourly.terrainSectorLighting.status !== "staged") throw new Error(hourly.terrainSectorLighting.reason);
  return { inputs: hourly.terrainSectorLighting.value, lightActors: hourly.lightActors, rebuildEnvironment: built.rebuildEnvironment };
}

function basesOf(options: TerrainSector20PayloadOptions = {}, resolverRecords: (lightActors: LightActorRecords) => LightActorRecords = lightActors => lightActors) {
  const { inputs, lightActors, rebuildEnvironment } = decoded(options);
  return buildTerrainSectorStaticBases(inputs, intensityMapCount, terrainStaticLightResolver(resolverRecords(lightActors), rebuildEnvironment));
}

function reasonAt(bases: TerrainSectorStaticBases, sectorIndex: number, vertexIndex: number): string | null {
  const reasonIndex = bases.unresolvedReasonIndex[sectorIndex * terrainSectorVertexCount + vertexIndex]!;
  return reasonIndex === resolvedStaticBase ? null : bases.unresolvedReasons[reasonIndex]!;
}

function bgraAt(bases: TerrainSectorStaticBases, sectorIndex: number, vertexIndex: number): number[] {
  const start = (sectorIndex * terrainSectorVertexCount + vertexIndex) * colourChannels;
  return Array.from(bases.bgra.subarray(start, start + colourChannels));
}

const sectorReasons = (bases: TerrainSectorStaticBases, sectorIndex: number) =>
  [...new Set(Array.from({ length: terrainSectorVertexCount }, (_, vertexIndex) => reasonAt(bases, sectorIndex, vertexIndex)))];

describe("terrain sector static bases", () => {
  it("resolves all 289 DB-20 sector 20 static bases from the staged rows and the serialized light records", () => {
    const bases = basesOf();
    for (const row of fixture.stream) {
      expect(reasonAt(bases, sector20, row.localIndex), `vertex ${row.localIndex}`).toBeNull();
      expect(bgraAt(bases, sector20, row.localIndex), `vertex ${row.localIndex}`).toEqual([...row.staticBase]);
    }
    expect(bases.unresolvedReasons).toEqual([]);
  });

  it.each<[string, Readonly<Record<string, unknown>>, string]>([
    ["a LightType other than steady", { LightType: 2 }, `${terrainStaticLightReasons.typeUnverifiedPrefix}2`],
    ["an unported LightEffect", { LightEffect: 1 }, `${terrainStaticLightReasons.effectUnportedPrefix}1`],
    ["bSunlightColor", { bSunlightColor: true }, terrainStaticLightReasons.sunlightColourUnverified],
    ["bTimeLight", { bTimeLight: true }, terrainStaticLightReasons.timeLightUnported],
  ])("names %s on the vertices its mask sets and keeps every other vertex resolved", (_, lightFields, reason) => {
    const bases = basesOf({ lightFields });
    for (const row of fixture.stream) expect(reasonAt(bases, sector20, row.localIndex)).toBe(coveredVertices.has(row.localIndex) ? reason : null);
  });

  it.each([8, 12, 13, 17, 19, 20])("resolves every vertex for a LightEffect %i light, a DB-21 SampleIntensity branch", lightEffect => {
    const bases = basesOf({ lightFields: { LightEffect: lightEffect, Rotation: { Pitch: -16384, Yaw: 0, Roll: 0 } } });
    expect(bases.unresolvedReasons).toEqual([]);
  });

  it("names a missing Rotation only for the effects that read the FDynamicLight direction", () => {
    expect(basesOf({ lightFields: { LightEffect: 12 } }).unresolvedReasons).toEqual(["terrain-static-light-field-missing:Rotation"]);
    expect(basesOf({ lightFields: { LightEffect: 13 } }).unresolvedReasons).toEqual([]);
  });

  it("names a light absent from the records, an unresolved light field and an unresolved LevelInfo Brightness", () => {
    const absent = basesOf({}, lightActors => ({ ...lightActors, lights: [] }));
    expect(absent.unresolvedReasons).toEqual(fixture.lights.map(light => `${terrainStaticLightReasons.recordAbsentPrefix}${light.exportIndex}`));
    const firstLightVertex = fixture.lights[0]!.streamLitVertices[0]!;
    expect(reasonAt(absent, sector20, firstLightVertex)).toBe(`${terrainStaticLightReasons.recordAbsentPrefix}${fixture.lights[0]!.exportIndex}`);
    const unresolvedField = basesOf({}, lightActors => ({ ...lightActors, lights: lightActors.lights.map(light => ({ ...light,
      fields: new Map([...light.fields, ["LightRadius", { provenance: "unresolved", value: null }]]) })) }));
    expect(unresolvedField.unresolvedReasons).toEqual(["terrain-static-light-field-unresolved:LightRadius"]);
    const noLevelInfo = basesOf({}, lightActors => ({ ...lightActors, levelInfos: [] }));
    expect(noLevelInfo.unresolvedReasons).toEqual(["bsp-rebuild-level-info-count:0"]);
  });

  it("names every vertex of a sector with a mask over 37 bytes or a patch count that differs from the TIntMap count, and keeps an empty edge mask black", () => {
    const sector = terrainSector20Sector();
    const bases = basesOf({ sector, otherSectors: [
      { sectorIndex: edgeSector, lights: [{ light: 642, maskBytes: new Array<number>(37).fill(0) }] },
      { sectorIndex: 1, lights: [{ light: 642, maskBytes: new Array<number>(38).fill(0) }] },
      { sectorIndex: 2, intensityPatchCount: 0 },
    ] });
    expect(sectorReasons(bases, edgeSector)).toEqual([null]);
    expect(bgraAt(bases, edgeSector, 0)).toEqual([0, 0, 0, 255]);
    expect(sectorReasons(bases, 1)).toEqual([`${terrainSectorStaticBaseReasons.lightMaskSizeUnverifiedPrefix}38`]);
    expect(sectorReasons(bases, 2)).toEqual([`${terrainSectorStaticBaseReasons.intensityPatchesUnverifiedPrefix}0`]);
    expect(sectorReasons(bases, 3)).toEqual([null]);
    for (const row of fixture.stream) expect(bgraAt(bases, sector20, row.localIndex)).toEqual([...row.staticBase]);
  });
});

describe("terrain sector static bases of the DB-21 21_14 short-mask sectors", () => {
  const { edgeSector: sector207, shortMaskSector: sector111 } = readTerrainShortMaskSectorsFixture();
  const withShortMaskLights = (lightActors: LightActorRecords): LightActorRecords =>
    ({ ...lightActors, lights: [...lightActors.lights, shortMaskLightRecord(sector207.light), shortMaskLightRecord(sector111.light)] });
  const bases = basesOf({ otherSectors: [shortMaskSectorFixture(sector207), shortMaskSectorFixture(sector111)] }, withShortMaskLights);

  it("resolves all 289 native static bases of edge sector 207 through the staged rows and the Light85 record", () => {
    for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
      expect(reasonAt(bases, sector207.sectorIndex, vertexIndex), `vertex ${vertexIndex}`).toBeNull();
      expect(bgraAt(bases, sector207.sectorIndex, vertexIndex), `vertex ${vertexIndex}`).toEqual([...bgraBytesFromHex(sector207.nativeStaticBgraHex[vertexIndex]!)]);
    }
  });

  it("names terrain-light-mask-bit-past-serialized-mask on each sector 111 vertex past Light106's 34 bytes that Light106 would light, vertex 272 first", () => {
    const rows = shortMaskSectorLitVertices(sector111);
    const location = sector111.light.fields.find(field => field.field === "Location")!.value as { readonly X: number; readonly Y: number; readonly Z: number };
    const sampler: LightSampler = { effect: "point", position: [location.X, location.Y, location.Z], radius: worldLightRadius(64) };
    const lit = Array.from(rows.litVertices).flatMap((vertexIndex, row) => vertexIndex < 272 ? [] : [{ vertexIndex,
      intensity: lightSampleIntensity(sampler, { worldPosition: [rows.positions[row * 3]!, rows.positions[row * 3 + 1]!, rows.positions[row * 3 + 2]!],
        worldNormal: [rows.normals[row * 3]!, rows.normals[row * 3 + 1]!, rows.normals[row * 3 + 2]!] }) }]);
    expect(lit.map(entry => entry.vertexIndex)).toEqual(Array.from({ length: 17 }, (_, index) => 272 + index));
    expect(lit[0]!.intensity).toBeGreaterThan(0);
    for (const { vertexIndex, intensity } of lit) {
      expect(reasonAt(bases, sector111.sectorIndex, vertexIndex), `vertex ${vertexIndex}`).toBe(intensity > 0 ? terrainSectorStaticBaseReasons.lightMaskBitPastSerializedMask : null);
    }
    for (let vertexIndex = 0; vertexIndex < 272; vertexIndex += 1) expect(reasonAt(bases, sector111.sectorIndex, vertexIndex), `vertex ${vertexIndex}`).toBeNull();
  });

  it("names Light106's own reason, not the suffix reason, on the past-mask vertices when Light106 is unresolved", () => {
    const unresolved = basesOf({ otherSectors: [shortMaskSectorFixture(sector111)] }, lightActors => ({ ...lightActors,
      lights: [...lightActors.lights, { ...shortMaskLightRecord(sector111.light), fields: new Map([...shortMaskLightRecord(sector111.light).fields,
        ["bTimeLight", { provenance: "authored", value: true }]]) }] }));
    expect(reasonAt(unresolved, sector111.sectorIndex, 288)).toBe(terrainStaticLightReasons.timeLightUnported);
  });
});
