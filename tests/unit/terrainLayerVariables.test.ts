import { describe, expect, it } from "vitest";
import { terrainDrawnComposition } from "../../src/environment/model/nativeDrawLightingStates";
import type { TerrainLayerInspection } from "../../src/scene/world/lighting/bindTerrainLayerMaterials";
import { terrainLayerVariables, type TerrainLayerReading } from "../../src/runtime/terrainLayerVariables";

function terrainLayerInspection(overrides: Partial<TerrainLayerInspection>): TerrainLayerInspection {
  return { gap: null, lighting: { litMeshCount: 3, unlitMeshCount: 0, unlitReasons: {}, composition: terrainDrawnComposition },
    drawnLayers: [0, 2, 5], layerReasons: [], samplerCount: 7, quadLayerBits: null, quadClasses: null, quadClassReasons: [], constantIds: [],
    meshCount: 4, statusCounts: { "library-terrain-layers": 3, "terrain-layer-gap": 1 }, ...overrides };
}

function variableValues(reading: TerrainLayerReading): Record<string, string> {
  return Object.fromEntries(terrainLayerVariables(() => reading).map(variable => [variable.name, variable.value()]));
}

describe("terrain layer developer sheet variables", () => {
  it("reads the drawn layers, sampler count and mesh status counts from lighting.terrainLayers", () => {
    expect(variableValues({ terrainLayers: terrainLayerInspection({}) })).toEqual({
      "terrain.layers": "layers 0, 2, 5 drawn with 7 samplers",
      "terrain.layerMeshes": "3 of 4 meshes drawn, 1 in a gap",
    });
  });

  it("shows the terrain layer gap instead of the drawn layers when the binding names one", () => {
    const reading = { terrainLayers: terrainLayerInspection({ gap: "terrain-materials-resource-absent", drawnLayers: [], samplerCount: 0 }) };
    expect(variableValues(reading)["terrain.layers"]).toBe("terrain-materials-resource-absent");
  });

  it("shows the tile lighting gap on every row when the world has no terrain layer binding", () => {
    expect(variableValues({ gap: "tile-lighting-absent" })).toEqual({ "terrain.layers": "tile-lighting-absent", "terrain.layerMeshes": "tile-lighting-absent" });
  });

  it("names the terrain layer binding as the source and keeps every row unverified", () => {
    for (const variable of terrainLayerVariables(() => ({ gap: "world-section-absent" }))) {
      expect(variable).toMatchObject({ source: "bindTerrainLayerMaterials, world lighting.terrainLayers", status: "unverified" });
    }
  });
});
