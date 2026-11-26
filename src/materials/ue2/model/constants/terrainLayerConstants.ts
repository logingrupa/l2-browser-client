import type { ReferenceConstantRow } from "../../../../shared/referenceConstant";
import type { BlendFactorPair } from "./blendFactorTypes";

const terrainLayerAnswer = "Q11 replay-verified terrain-layer-mapping.json db178565...86bd (Engine.dll, D3DDrv.dll, Core.dll lock-equal, 3,948 instructions)";
const terrainLayersDb13 = "REA DB-13 terrain-layer-rendering.json 2d567cbf (85 claims, 83 supported)";
const fixedFunctionPath = "fixed-function path (RM-45: the stock profile draws every family fixed-function)";
const terrainRuntimeDb24 = `REA DB-24 db24.json (live 20_21.myLevel draws 0x173 and 0x175, method 2, GL2Shader 0, Engine.dll 4dd2f63c, D3DDrv.dll 05622dde), ${fixedFunctionPath}`;
const basePassPair: BlendFactorPair = { source: "one", destination: "zero" };
const layerPassPair: BlendFactorPair = { source: "source-alpha", destination: "inverse-source-alpha" };
const maskUvStretch = { stretchStartGrid: 240, stretchDivisor: 4096 } as const;
const layerSamplerRuntime = { filter: "linear", anisotropy: 1, mipBias: -0.5 } as const;
const layerSamplerMeasured = { ...layerSamplerRuntime, address: "wrap", diffuseLevels: 9, alphaMapLevels: 1 } as const;
const depthState = { comparison: "less-equal", write: true } as const;
const terrainBlendRoundingRm46 = "REA RM-46 rm46.json 063e66f9 (commit 8070e493, NVIDIA GeForce RTX 4090, stock profile, 20_21 TerrainSector20 frame 6, 1024 x 768 X8R8G8B8, no MSAA, dithering and sRGB writes off)";
const passStoreRule = { unormByteMaximum: 255, outputConversionSteps: 4096, outputConversionBias: 2047, nearestStoreBias: 127 } as const;

export const TERRAIN_LAYER_CONSTANTS = {
  passOrder: {
    id: "terrain.pass-order",
    value: "one material pass per kept layer (Texture and AlphaMap both set) in increasing layer index; the first kept layer of each quad is its base",
    provenance: `${terrainLayerAnswer}: GenerateTriangles render method 2, one group per kept layer; ${terrainRuntimeDb24} Q4: passes run by per-sector ordinal within a stream, so a pixel sees its kept groups in increasing authored order`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll GenerateTriangles render method 2, submission sort 0x1071e940",
    runtimeDefault: "increasing layer index, the lowest drawn layer of each quad is its base",
  },
  quadGate: {
    id: "terrain.quad-gate",
    value: "a kept group draws a quad only when its bit of the sector quad word is set; group 0 draws every visible quad",
    provenance: `${terrainLayersDb13}: TriangulateLayer 0x10728030 emits an interior quad of group g > 0 when bit (1 << originalGroupIndex) of word (localY * 16 + localX) is set; the converter writes the result as quadLayerBits (bit i = authored layer i)`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll TriangulateLayer 0x10728030",
    runtimeDefault: "bit i of the packed quad word gates authored layer i",
  },
  basePassBlend: {
    id: "terrain.base-pass-blend",
    value: basePassPair,
    provenance: `${terrainLayerAnswer}: first pass src ONE, dst ZERO, no alpha blend, no alpha test; ${terrainRuntimeDb24} Q1 live first draw: SRCBLEND 2, DESTBLEND 1, ALPHABLENDENABLE 0, ALPHATESTENABLE 0`,
    status: "confirmed-interlude",
    interludeEvidence: "D3DDrv.dll SetTerrainMaterial 0x1000e100, DB-24 live draw 0x173",
    runtimeDefault: basePassPair,
  },
  layerPassBlend: {
    id: "terrain.layer-pass-blend",
    value: layerPassPair,
    provenance: `${terrainLayerAnswer}: later passes src SRCALPHA, dst INVSRCALPHA, alpha blend on, alpha test GREATER 0, C = Ci * Ai + Cold * (1 - Ai), weights not normalised; ${terrainRuntimeDb24} Q1 live later draw: SRCBLEND 5, DESTBLEND 6, ALPHABLENDENABLE 1, ALPHATESTENABLE 1, ALPHAFUNC 5, ALPHAREF 0`,
    status: "confirmed-interlude",
    interludeEvidence: "D3DDrv.dll SetTerrainMaterial 0x1000e100, DB-24 live draw 0x175",
    runtimeDefault: layerPassPair,
  },
  blendOperation: {
    id: "terrain.blend-operation",
    value: "add",
    provenance: `${terrainRuntimeDb24} Q1: BLENDOP reads 1 (ADD) at both terrain draws; the device initial state is its only writer on the run and the terrain pass upload 0x10022fb1..0x1002309c never assigns it`,
    status: "confirmed-interlude",
    interludeEvidence: "DB-24 live GetRenderState(BLENDOP) at draws 0x173 and 0x175",
    runtimeDefault: "add",
  },
  alphaWeight: {
    id: "terrain.alpha-weight",
    value: "a later pass weight is AlphaMap.a, times the diffuse alpha only when the layer texture IsTransparent (bMasked or bAlphaTexture); the AlphaMap colour is never a weight",
    provenance: `${terrainLayersDb13}: stage 1 ALPHAOP SELECTARG1 TEXTURE, MODULATE with CURRENT when transparent (UPLOAD-ALPHA-CHANNEL)`,
    status: "confirmed-interlude",
    interludeEvidence: "D3DDrv.dll SetTerrainMaterial 0x1000e100 stage 1",
    runtimeDefault: "mask alpha, times diffuse alpha for a transparent diffuse",
  },
  useAlpha: {
    id: "terrain.use-alpha",
    value: "the authored layer bUseAlpha changes no selection, stage state or blend factor",
    provenance: "REA DB-23 Q2 alpha-use.json a5ded325: no bUseAlpha read reaches method 2 selection, the layer handoff or the fixed-function alpha operation",
    status: "confirmed-interlude",
    interludeEvidence: "DB-23 alpha-use.json static code and x86 replay",
    runtimeDefault: "no effect",
  },
  maskUv: {
    id: "terrain.mask-uv",
    value: maskUvStretch,
    provenance: `${terrainLayersDb13}: mask UV = float32((grid + 0.5) / HeightmapDim - max(grid - 240, 0) / 4096) in seamless non-editor play; the runtime inverts it per vertex to the quad grid`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll seamless mask UV, 67,600 of 67,600 GLB mask UVs exact",
    runtimeDefault: maskUvStretch,
  },
  layerSampler: {
    id: "terrain.layer-sampler",
    value: layerSamplerMeasured,
    provenance: `${terrainRuntimeDb24} Q2 live: ADDRESSU and ADDRESSV 1 (WRAP), MAG, MIN and MIP 2 (LINEAR), MAXANISOTROPY 1, MIPMAPLODBIAS 0xbf000000 on stages 0 and 1; 9 diffuse levels, 1 AlphaMap level; the terrain chain takes its bias and the masks their filter and anisotropy from the runtime default, the diffuse address and levels come from each layer texture through the native sampler owner`,
    status: "confirmed-interlude",
    interludeEvidence: "DB-24 live GetSamplerState and GetLevelCount at draws 0x173 and 0x175",
    runtimeDefault: layerSamplerRuntime,
  },
  depth: {
    id: "terrain.depth",
    value: depthState,
    provenance: `${terrainRuntimeDb24} Q4 live: ZENABLE 1, ZFUNC 4 (LESSEQUAL), ZWRITEENABLE 1, DEPTHBIAS 0 on both passes`,
    status: "confirmed-interlude",
    interludeEvidence: "DB-24 live GetRenderState at draws 0x173 and 0x175",
    runtimeDefault: depthState,
  },
  passStoreRounding: {
    id: "terrain.pass-store-rounding",
    value: passStoreRule,
    provenance: `${terrainRuntimeDb24} Q3 live: render target format 0x16 (X8R8G8B8), 4 samples, DITHERENABLE 0; ${terrainBlendRoundingRm46}: the source and alpha bytes are the fixed-function output f as (floor(f * 4096) * 255 + 2047) // 4096 (pixels.json sourceCalibration: 0 of 2,136,240 RGBA components differ on both passes, round(f * 255) differs on 47,190), the first pass stores the source RGB (0 of 297,974 pixels differ) and each later pass stores (S8 * A8 + D8 * (255 - A8) + 127) // 255 per channel (19,920 of 19,920 channels, truncation 9,978); open: NVIDIA Pascal (GTX 1060) is unmeasured, since D3D9 leaves this rounding to the vendor`,
    status: "confirmed-interlude",
    interludeEvidence: `${terrainBlendRoundingRm46}, measured on the RTX 4090 only`,
    runtimeDefault: passStoreRule,
  },
  layerUv: {
    id: "terrain.layer-uv",
    value: "u and v are columns 0 and 1 of the CalcLayerTexCoords world-to-texture matrix over every TextureMapAxis, TextureRotation, LayerRotation, pan and scale",
    provenance: `${terrainLayerAnswer} and REA DB-23 Q1 b071c6ef: CalcLayerTexCoords 0x1071c920 ported in scripts/world/terrain_layer_tex_coords.py; a serialized TerrainMatrix that differs is named terrain-layer-matrix-differs`,
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll CalcLayerTexCoords 0x1071c920",
    runtimeDefault: "converter-written worldToTextureRowMajor columns 0 and 1",
  },
} as const satisfies Record<string, ReferenceConstantRow<unknown>>;
