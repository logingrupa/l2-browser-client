import type { TileLightingRuntimeInspection } from "../scene/world/lighting/attachTileLighting";
import type { VariableInfo } from "../ui/devSheet/types";

export type TerrainLayerReading = Pick<TileLightingRuntimeInspection, "terrainLayers"> | { readonly gap: string };

const terrainLayerSource = "bindTerrainLayerMaterials, world lighting.terrainLayers";

function terrainLayersText(reading: TerrainLayerReading): string {
  if (!("terrainLayers" in reading)) return reading.gap;
  const { gap, drawnLayers, samplerCount } = reading.terrainLayers;
  return gap ?? `layers ${drawnLayers.join(", ")} drawn with ${samplerCount} samplers`;
}

function terrainLayerMeshesText(reading: TerrainLayerReading): string {
  if (!("terrainLayers" in reading)) return reading.gap;
  const { meshCount, statusCounts } = reading.terrainLayers;
  return `${statusCounts["library-terrain-layers"]} of ${meshCount} meshes drawn, ${statusCounts["terrain-layer-gap"]} in a gap`;
}

export function terrainLayerVariables(readTerrainLayers: () => TerrainLayerReading): VariableInfo[] {
  return [
    { name: "terrain.layers", value: () => terrainLayersText(readTerrainLayers()), values: "drawn layers and sampler count | named gap", source: terrainLayerSource, status: "unverified" },
    { name: "terrain.layerMeshes", value: () => terrainLayerMeshesText(readTerrainLayers()), values: "library terrain layer meshes | named gap", source: terrainLayerSource, status: "unverified" },
  ];
}
