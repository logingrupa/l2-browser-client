export type LightmapLighting = "lightmap-modulate" | "lightmap-modulate2x";
export type VertexLighting = "vertex-modulate2x";
export type SkinnedVertexLighting = "skinned-vertex-modulate2x";
export type ActorFixedFunctionVertexLighting = "actor-fixed-function-vertex-modulate2x";
export type MaterialLighting = "unlit" | LightmapLighting | VertexLighting | SkinnedVertexLighting | ActorFixedFunctionVertexLighting;

export function isLightmapLighting(lighting: MaterialLighting): lighting is LightmapLighting {
  return lighting === "lightmap-modulate" || lighting === "lightmap-modulate2x";
}

export function hasLitDiffuseVarying(lighting: MaterialLighting): lighting is VertexLighting | SkinnedVertexLighting | ActorFixedFunctionVertexLighting {
  return lighting === "vertex-modulate2x" || lighting === "skinned-vertex-modulate2x" || lighting === "actor-fixed-function-vertex-modulate2x";
}

export function isStaticVertexLighting(lighting: MaterialLighting): lighting is VertexLighting {
  return lighting === "vertex-modulate2x";
}

export function isSkinnedVertexLighting(lighting: MaterialLighting): lighting is SkinnedVertexLighting {
  return lighting === "skinned-vertex-modulate2x";
}

export function isActorFixedFunctionVertexLighting(lighting: MaterialLighting): lighting is ActorFixedFunctionVertexLighting {
  return lighting === "actor-fixed-function-vertex-modulate2x";
}
