import { HOURLY_LIGHTING_CONSTANTS } from "./hourlyLightingEngineConstants";
import { TERRAIN_GROUP_LIGHTING_CONSTANTS } from "./terrainGroupLightingEngineConstants";

export type NativeLitSurface = "bsp" | "terrain" | "staticMesh" | "actor";
export type AmbientSource = "baked-into-compressed-lightmap-and-sun-zone-tfactor" | "baked-into-vertex-colour" | "render-state-ambient";

export interface NativeDrawLightingState {
  readonly deviceLighting: boolean;
  readonly colourVertex: boolean;
  readonly ambientSource: AmbientSource;
  readonly evidence: string;
}

export const bspGlobalModulationStaticTraceReason = "bsp-global-modulation-static-trace";

export type LightmapColourOperation =
  | { readonly operation: "modulate"; readonly opcode: number }
  | { readonly operation: "global-modulation"; readonly opcode: number; readonly status: "static-trace";
      readonly reason: typeof bspGlobalModulationStaticTraceReason; readonly evidence: string };

const { globalModulationImageDefault, lightmapModulateOperation } = HOURLY_LIGHTING_CONSTANTS;
const { stageZeroColourOperation } = TERRAIN_GROUP_LIGHTING_CONSTANTS;

export const nativeDrawLightingStates: Readonly<Record<NativeLitSurface, NativeDrawLightingState>> = {
  bsp: { deviceLighting: false, colourVertex: false, ambientSource: "baked-into-compressed-lightmap-and-sun-zone-tfactor",
    evidence: "BSP draw 0x10668ac0 calls EnableLighting(0, 0, arg3, lightmap, viewMode == 7, FSphere(0)); the compressed child carries the baked ambient (bsp-compressed-choice), and FBspDrawList::Render 0x1066aa70 and 0x1066ae65 wrap each node of a bSunAffect zone in Transient.ColorModifier0 with Color = GetBSPAmbientColor(hour), a TFACTOR stage 0x1000f210 of MODULATE2X under a non-ColorModifier root (RM-31 bsp-cull-and-colormod.json 7dbad8c7, verified-bsp-cull-and-colormod.md)" },
  terrain: { deviceLighting: true, colourVertex: true, ambientSource: "baked-into-vertex-colour",
    evidence: "seamless terrain renderer 0x10737550 calls EnableLighting(GL2Shader == 0, 1, 1, 0, viewMode == 7, sphere), so fixed-function play runs D3DRS_LIGHTING 1 with COLORVERTEX; SetIntensityMap 0x10729bc0 adds TerrainAmbient >> 1 into the vertex colour (DB-20 q5, d3d-terrain-caller, terrain-vertex-colour); DB-22 4c987759: COLOR0 is the emissive source on a white material with the inherited D3DRS_AMBIENT 0, so stage 0 DIFFUSE is sat(COLOR0 + the sector group lights) and equals COLOR0 for an empty group (live 20_21 TerrainSector20, 6 of 6)" },
  staticMesh: { deviceLighting: true, colourVertex: true, ambientSource: "render-state-ambient",
    evidence: "static render 0x1067b15f EnableLighting and 0x1067b36e SetAmbientLight; SetAmbientLight 0x10023e00 writes D3DRS_AMBIENT (ma-render-calls, d3d-ambient)" },
  actor: { deviceLighting: true, colourVertex: true, ambientSource: "render-state-ambient",
    evidence: "skeletal render 0x106dda27 EnableLighting and 0x106ddb32 SetAmbientLight; SetAmbientLight 0x10023e00 writes D3DRS_AMBIENT (ma-render-calls, d3d-ambient); DB-26 be8cb7a1 frame-summary.json aafc2273: the six MFighter0 rigid back-buffer draws (face, hair bh and ah, Short Sword, Small Shield sections 0 and 1, null VS) read D3DRS_LIGHTING 1, D3DRS_AMBIENT 0xff4b4b4b and D3DRS_COLORVERTEX 1 with sources COLOR2, MATERIAL, COLOR2 and COLOR1; the rigid vertex stream carries no colour, so the white material applies" },
};

export const bspGlobalModulationOperation = {
  operation: "global-modulation", opcode: globalModulationImageDefault.value, status: "static-trace", reason: bspGlobalModulationStaticTraceReason,
  evidence: "the BSP lightmap stage 0x1000f090 and the Transient.ColorModifier0 TFACTOR stage 0x1000f210 read the global modulation opcode at D3DDrv.dll 0x1011c578 when state+0x1a4 is set (DB-7 d3d-modulation, RM-31 bsp-cull-and-colormod.json 7dbad8c7 0x1066a272, DB-12 lighting-shader-programs.json fb8a449c FIX-d3d-modulation); no BSP draw stage state was captured live, and a vendor 0x121a device with device+0x4704 < 9 writes 4",
} as const satisfies LightmapColourOperation;

export const terrainGlobalModulationOperation = {
  operation: "global-modulation", opcode: stageZeroColourOperation.value, status: "measured", evidence: stageZeroColourOperation.provenance,
} as const;

export function lightmapStageColourOperation(materialIsColourModifier: boolean): LightmapColourOperation {
  return materialIsColourModifier ? { operation: "modulate", opcode: lightmapModulateOperation.value } : bspGlobalModulationOperation;
}

export const staticMeshColourStreams = {
  instanceLighting: { declarationUsage: "COLOR0", materialSource: "emissive",
    evidence: "the instance FRawColorStream declares function 2, mapped to COLOR index 0; EMISSIVEMATERIALSOURCE is D3DMCS_COLOR1 (ma-stream-colours, d3d-colour-declaration, d3d-material-defaults)" },
  authoredColour: { declarationUsage: "COLOR1", materialSource: "diffuse-and-ambient when device+0x4244 bit 0x02 is set, else the white material",
    status: "unresolved", reason: "d3d-device-live-state",
    evidence: "the mesh FStaticMeshColorStream declares function 3, mapped to COLOR index 1; DIFFUSE and AMBIENT MATERIALSOURCE become D3DMCS_COLOR2 only with device+0x4244 bit 0x02, and the material Diffuse and Ambient are float4(1) (d3d-colour-declaration, d3d-material-defaults)" },
} as const;

export const hourlyLightingUnresolvedItems = [
  { id: "terrain-edge-sector-neighbour-height-untraced", surface: "terrain", reason: "DB-21 b597f2b6 replayed 21_14 TerrainSector207 before neighbour substitution (289 of 289 colours), so an X or Y 256 lit row takes the own tile's last height; whether SetVertiEdge 0x10727580 stitches the neighbour Z before the first StaticLight is untraced" },
  { id: "terrain-sector-visible-rebuild-order-unmodelled", surface: "terrain", reason: "DB-20 q3: ATerrainInfo::Render 0x10737550 rebuilds only the sectors it sees on a lightingDirty frame, a culled sector keeps bShadowDirty and its last colour until its first visible frame (edgeCaseIfTerrainCulled), and PostLoad and GenerateTriangles set bShadowDirty so a new sector rebuilds at the hour of its first frame (firstVisibleFrameOfSector); the GL2TerrainCR cull is not ported, so every dirty frame rebuilds all 256 sectors and a chunk added later takes the colours of the last rebuild hour" },
  { id: "terrain-full-runtime-map-reconstruction", surface: "terrain", reason: "the overlap write order of sector patches into one runtime map is not established; the runtime reads the authored TIntMap instead" },
  { id: "bsp-full-effect-attenuation", surface: "bsp", reason: "the light effect switch 0x10671890 of the lightmap rebuild is not a reviewed formula" },
  { id: "bsp-shadow-slot-origin", surface: "bsp", reason: "how shadow record +0x34 is built after load is not traced" },
  { id: "bsp-final-filtered-rgb", surface: "bsp", reason: "the filtered texel and framebuffer colour need live sampler and device state" },
  { id: "bsp-live-cache-state", surface: "bsp", reason: "loaded revisions, the compressed texture option and cache invalidation were not observed live" },
  { id: "ma-final-static-vertex", surface: "staticMesh", reason: "placements outside the lit set (an ordinary light of LightType 7, an unported effect or a time-varying colour, bUnlit, a ForcedRegionTag or ForcedRegion, no vertex stream sidecar, unresolved ScaleGlow or LocalToWorld, a sun-affected actor without a static mesh instance (static-mesh-level-of-detail-unresolved), whose LOD 2 draw adds the sun-plane term) draw unlit; those light terms are not reduced to formulas" },
  { id: "ma-live-actor-fixture", surface: "actor", reason: "20_21 has no Pawn export, so no runtime skeletal actor fixes its lights and normals" },
  { id: "ma-scalar-field-name", surface: "actor", reason: "DB-7 left the light actor +0xe0 +0x5b0 multiplier unnamed; DB-8 verified-zone-binding.md names it Level (+0xe0) LevelInfo.Brightness (+0x5b0)" },
  { id: "ma-temporal-light-types", surface: "actor", reason: "the temporal light factor of each authored light type is the native switch result, not portable pseudocode" },
  { id: "d3d-device-live-state", surface: "device", reason: "device+0x4244 bit 0x02 and the light list of the actor draws were not observed live" },
  { id: "d3d-universal-stage-number", surface: "device", reason: "the terrain and material stage count depends on the material path, so no single stage number holds" },
  { id: "rm10-static-live-branch", surface: "staticMesh", reason: "GL2Shader 0 (RM-45) always runs the CPU hourly helper 0x10679960 (DB-12 lighting-shader-programs.json fb8a449c, 0x10678b80), but RM-10 captured no live cache flags, selected LOD or extra dynamic light list, so the CPU fixture branch is not proved to be the drawn one" },
  { id: "rm10-live-device-state", surface: "staticMesh", reason: "RM-10 observed no live capability branch, stage number, active lights, material fallback, material source state or GPU precision; the fixed-function equations are a conditional API reading" },
  { id: "rm10-final-gpu-colour", surface: "staticMesh", reason: "RM-10 proves the CPU instance colour only; the device quantization of the final textured RGB is not observed" },
  { id: "static-mesh-light-changed-clearing", surface: "staticMesh", reason: "RM-20 normal-play-lightchanged-clearing and first-render needsOrdinary are unresolved: COLOR0 uses the RM-19 rebuild gated on bLightChanged as staged, not the serialized cache; RM-26 and RM-27 saw dyn +0x28 kept at 1, but no capture proves nothing clears it later (950 retained 60 vs cleared 71,69,68)" },
] as const;

export const staticMeshDrawnComposition = {
  status: "inferred-d3d9",
  path: "fixed-function path",
  evidence: "RM-45: GL2Shader is 0 in the stock profile, and the offline 20_20 static mesh draws (Debug l2.ini e0e4a52e) bound a null vertex and pixel shader; the stage equations are read from the D3D9 fixed-function contract (RM-10), since no static mesh stage state was captured live",
  reasons: ["rm10-static-live-branch", "rm10-live-device-state", "rm10-final-gpu-colour"],
} as const satisfies { readonly status: string; readonly path: string; readonly evidence: string; readonly reasons: readonly HourlyLightingUnresolvedItem[] };

export type HourlyLightingUnresolvedItem = typeof hourlyLightingUnresolvedItems[number]["id"];

export const terrainDrawnComposition = {
  status: "measured-fixed-function",
  path: "fixed-function path",
  evidence: "RM-45: the stock profile draws every family fixed-function; DB-22 4c987759 live-20_21.json stage 0 COLOROP 0x5 (MODULATE2X), COLORARG1 TEXTURE and COLORARG2 DIFFUSE read at the 20_21 terrain draw and DB-24 db24.json live blend, sampler, depth and X8R8G8B8 store state of draws 0x173 and 0x175 (GL2Shader 0); RM-46 rm46.json 063e66f9 nearest pass store rounding (S8 * A8 + D8 * (255 - A8) + 127) // 255, 19,920 of 19,920 channels on the RTX 4090 (terrain.pass-store-rounding)",
  reasons: ["terrain-sector-visible-rebuild-order-unmodelled"],
} as const satisfies { readonly status: string; readonly path: string; readonly evidence: string; readonly reasons: readonly HourlyLightingUnresolvedItem[] };

export const terrainRefreshThreshold = {
  status: "unresolved", reason: "terrain-refresh-threshold-unresolved",
  evidence: "Tick sets manager+0x168 when threshold +0x160 > 0 and |hour - lastHour| exceeds it (terrain-rebuild); DB-7 did not confirm that +0x160 holds Env.int ShadowTick",
} as const;
