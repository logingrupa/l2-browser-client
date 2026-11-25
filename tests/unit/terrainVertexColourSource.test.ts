import { describe, expect, it } from "vitest";
import { terrainSectorIndexOfOffset, terrainSectorVertexCount } from "../../src/environment/model/terrainSectorLayout";
import { bindTerrainVertexLighting } from "../../src/scene/world/lighting/bindTerrainVertexLighting";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import { rebuildLevelBrightness } from "../../src/scene/world/lighting/rebuildShadowLights";
import { terrainGroupLightSource } from "../../src/scene/world/lighting/terrainSectorGroupLights";
import { terrainStaticLightResolver } from "../../src/scene/world/lighting/terrainStaticLights";
import { terrainVertexColourUnbuiltReason } from "../../src/scene/world/lighting/terrainVertexColourSource";
import type { HourlyEnvironmentLighting } from "../../src/scene/world/worldTimeOfDay";
import { readTerrainSector20Fixture } from "../support/terrainSector20Fixture";
import { terrainSector20Payload } from "../support/terrainSector20Payload";
import { tileLightingPayload } from "../support/tileLightingFixture";

const fixture = readTerrainSector20Fixture();
const sector20 = fixture.sector.sectorIndex;
const heldEnvironmentReason = "env-color-transition-unresolved";

function sector20Binding(options: Parameters<typeof terrainSector20Payload>[0] = {}) {
  const built = terrainSector20Payload(options);
  const payload = tileLightingPayload(built.arrays);
  const { hourly } = decodeTileLighting(payload.assetRecord, payload.payloadBytes);
  const binding = bindTerrainVertexLighting({ intensityMaps: hourly.terrainIntensityMaps, sectorLighting: hourly.terrainSectorLighting,
    resolveLight: terrainStaticLightResolver(hourly.lightActors, built.rebuildEnvironment),
    groupLights: terrainGroupLightSource(hourly.lightActors.lights, rebuildLevelBrightness(hourly.lightActors.levelInfos), () => built.rebuildEnvironment) });
  return { binding, environment: built.environment };
}

const heldEnvironment = (environment: HourlyEnvironmentLighting): HourlyEnvironmentLighting =>
  ({ ...environment, terrainLight: { status: "unresolved", reason: heldEnvironmentReason } as HourlyEnvironmentLighting["terrainLight"] });

describe("terrain vertex colour source", () => {
  it("maps the seamless sector at offset (64, 16) to row-major sector index 20", () => {
    expect(terrainSectorIndexOfOffset(...fixture.sector.offsetXY)).toBe(sector20);
    expect(terrainSectorIndexOfOffset(240, 240)).toBe(255);
    expect(() => terrainSectorIndexOfOffset(8, 0)).toThrow(RangeError);
  });

  it("returns all 289 DB-20 sector 20 final stream colours as RGBA with alpha 255 after the first rebuild", () => {
    const { binding, environment } = sector20Binding();
    binding.update(true, () => environment);
    const source = binding.colourSource;
    expect(source.revision).toBe(1);
    expect(fixture.stream).toHaveLength(terrainSectorVertexCount);
    for (const row of fixture.stream) {
      expect(source.vertexColourAt(sector20, row.localIndex), `vertex ${row.localIndex}`)
        .toEqual({ status: "resolved", rgba: [row.final[2], row.final[1], row.final[0], 255] });
    }
    expect(source.sectorColourStatus(sector20)).toEqual({ status: "resolved" });
  });

  it("names every vertex unbuilt before the first latch, the held reason while the hour cannot latch, and keeps the last revision on a held frame", () => {
    const { binding, environment } = sector20Binding();
    const source = binding.colourSource;
    expect(source.revision).toBe(0);
    expect(source.vertexColourAt(sector20, 0)).toEqual({ status: "unresolved", reason: terrainVertexColourUnbuiltReason });
    binding.update(true, () => heldEnvironment(environment));
    expect(source.revision).toBe(0);
    expect(source.vertexColourAt(sector20, 0)).toEqual({ status: "unresolved", reason: heldEnvironmentReason });
    expect(source.sectorColourStatus(sector20)).toEqual({ status: "unresolved", reason: heldEnvironmentReason, unresolvedVertexCount: terrainSectorVertexCount });
    const heldColour = source.vertexColourAt(sector20, 0), heldSectorStatus = source.sectorColourStatus(sector20);
    binding.update(true, () => heldEnvironment(environment));
    expect(source.vertexColourAt(sector20, 0)).toBe(heldColour);
    expect(source.sectorColourStatus(sector20)).toBe(heldSectorStatus);
    binding.update(true, () => environment);
    const colourAtFirstRevision = source.vertexColourAt(sector20, 176);
    expect(source.vertexColourAt(sector20, 176)).toBe(colourAtFirstRevision);
    binding.update(false, () => environment);
    expect(source.revision).toBe(1);
    binding.update(true, () => heldEnvironment(environment));
    expect(source.revision).toBe(1);
    expect(source.vertexColourAt(sector20, 176)).toBe(colourAtFirstRevision);
    binding.update(true, () => environment);
    expect(source.revision).toBe(1);
    expect(source.vertexColourAt(sector20, 176)).toBe(colourAtFirstRevision);
    expect(binding.inspection().rebuildCount).toBe(2);
  });

  it("counts the vertices an unported light leaves unresolved in its sector status", () => {
    const { binding, environment } = sector20Binding({ lightFields: { LightEffect: 1 } });
    binding.update(true, () => environment);
    const source = binding.colourSource;
    const lit = fixture.stream.filter(row => fixture.lights.some(light => light.streamLitVertices.includes(row.localIndex)));
    expect(lit).toHaveLength(fixture.litVertexCount);
    expect(source.sectorColourStatus(sector20)).toEqual({ status: "unresolved", reason: "terrain-static-light-effect-unported:1",
      unresolvedVertexCount: fixture.litVertexCount });
    expect(source.vertexColourAt(sector20, lit[0]!.localIndex)).toEqual({ status: "unresolved", reason: "terrain-static-light-effect-unported:1" });
    const unlit = fixture.stream.find(row => !lit.includes(row))!;
    expect(source.vertexColourAt(sector20, unlit.localIndex)).toEqual({ status: "resolved", rgba: [unlit.final[2], unlit.final[1], unlit.final[0], 255] });
    expect(source.sectorColourStatus(0)).toEqual({ status: "resolved" });
  });

  it("refuses a sector index outside 0..255 and a vertex index outside 0..288", () => {
    const { binding } = sector20Binding();
    const source = binding.colourSource;
    for (const [sectorIndex, vertexIndex] of [[-1, 0], [256, 0], [0, -1], [0, 289], [0.5, 0]] as const) {
      expect(() => source.vertexColourAt(sectorIndex, vertexIndex)).toThrow(RangeError);
    }
    expect(() => source.sectorColourStatus(256)).toThrow(RangeError);
  });
});
