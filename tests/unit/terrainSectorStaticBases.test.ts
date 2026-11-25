import { describe, expect, it } from "vitest";
import { terrainSectorVertexCount } from "../../src/environment/model/terrainSectorLayout";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { LightActorRecords } from "../../src/scene/world/lighting/lightmapRebuildActors";
import { buildTerrainSectorStaticBases, resolvedStaticBase, terrainSectorStaticBaseReasons, type TerrainSectorStaticBases } from "../../src/scene/world/lighting/terrainSectorStaticBases";
import { terrainStaticLightReasons, terrainStaticLightResolver } from "../../src/scene/world/lighting/terrainStaticLights";
import { readTerrainSector20Fixture } from "../support/terrainSector20Fixture";
import { terrainSector20Payload, terrainSector20Sector, type TerrainSector20PayloadOptions } from "../support/terrainSector20Payload";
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

  it("leaves a vertex unresolved when its computed static base differs from the serialized VertexColors", () => {
    const sector = terrainSector20Sector();
    const flipped = { ...sector, litRows: sector.litRows!.map((row, index) => index === 0 ? { ...row, serializedColour: [row.serializedColour[0]! ^ 1, ...row.serializedColour.slice(1)] } : row) };
    const bases = basesOf({ sector: flipped });
    const flippedVertex = sector.litRows![0]!.vertex;
    expect(reasonAt(bases, sector20, flippedVertex)).toBe(terrainSectorStaticBaseReasons.baseDiffersFromSerializedCache);
    expect(fixture.stream.filter(row => reasonAt(bases, sector20, row.localIndex) !== null).map(row => row.localIndex)).toEqual([flippedVertex]);
  });

  it("adds nothing for a light reference 0 mask", () => {
    const sector = terrainSector20Sector();
    const withNull = { ...sector, lights: [{ light: 0, maskBytes: sector.lights![0]!.maskBytes }, ...sector.lights!] };
    const bases = basesOf({ sector: withNull });
    for (const row of fixture.stream) expect(bgraAt(bases, sector20, row.localIndex)).toEqual([...row.staticBase]);
    expect(bases.unresolvedReasons).toEqual([]);
  });

  it.each<[string, Readonly<Record<string, unknown>>, string]>([
    ["a LightType other than steady", { LightType: 2 }, `${terrainStaticLightReasons.typeUnverifiedPrefix}2`],
    ["an unported LightEffect", { LightEffect: 12 }, `${terrainStaticLightReasons.effectUnportedPrefix}12`],
    ["bSunlightColor", { bSunlightColor: true }, terrainStaticLightReasons.sunlightColourUnverified],
    ["bTimeLight", { bTimeLight: true }, terrainStaticLightReasons.timeLightUnported],
  ])("names %s on the vertices its mask sets and keeps every other vertex resolved", (_, lightFields, reason) => {
    const bases = basesOf({ lightFields });
    for (const row of fixture.stream) expect(reasonAt(bases, sector20, row.localIndex)).toBe(coveredVertices.has(row.localIndex) ? reason : null);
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

  it("names every vertex of an edge sector whose mask sets a bit, a wrong-size interior mask and a patch count that differs from the TIntMap count", () => {
    const sector = terrainSector20Sector();
    const bases = basesOf({ sector, otherSectors: [
      { sectorIndex: edgeSector, lights: [{ light: 642, maskBytes: [0, 1] }] },
      { sectorIndex: edgeSector + 1, lights: [{ light: 642, maskBytes: [0, 0] }] },
      { sectorIndex: 1, lights: [{ light: 642, maskBytes: new Array<number>(36).fill(0) }] },
      { sectorIndex: 2, intensityPatchCount: 0 },
    ] });
    expect(sectorReasons(bases, edgeSector)).toEqual([terrainSectorStaticBaseReasons.edgeSectorLightMaskUnverified]);
    expect(sectorReasons(bases, edgeSector + 1)).toEqual([null]);
    expect(bgraAt(bases, edgeSector + 1, 0)).toEqual([0, 0, 0, 255]);
    expect(sectorReasons(bases, 1)).toEqual([`${terrainSectorStaticBaseReasons.lightMaskSizeUnverifiedPrefix}36`]);
    expect(sectorReasons(bases, 2)).toEqual([`${terrainSectorStaticBaseReasons.intensityPatchesUnverifiedPrefix}0`]);
    expect(sectorReasons(bases, 3)).toEqual([null]);
    for (const row of fixture.stream) expect(bgraAt(bases, sector20, row.localIndex)).toEqual([...row.staticBase]);
  });
});
