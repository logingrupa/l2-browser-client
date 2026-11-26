import type { ReferenceConstantRow } from "../../../../shared/referenceConstant";

const textureOperationHeader = "d3d9types.h D3DTEXTUREOP";
const hourlyLightingReport = "DB-7 hourly-lighting-composition.json f0a6eb0f, claim audit verified-hourly-lighting.md";

export const LIGHTING_CONSTANTS = {
  lightmapModulateScale: {
    id: "light.lightmap-modulate-scale",
    value: 1,
    provenance: `${textureOperationHeader} D3DTOP_MODULATE (4) multiplies the two arguments; ${hourlyLightingReport} claim bsp-compressed-choice: EnableLighting argument 3 is 0 for UColorModifier materials, so the append-lightmap helper 0x1000f090 writes D3DTOP_MODULATE`,
    status: "confirmed-interlude",
    interludeEvidence: `${hourlyLightingReport}; D3DDrv.dll 05622dde 0x1000f090`,
    runtimeDefault: 1,
  },
  globalModulationModulate2xScale: {
    id: "light.global-modulation-modulate2x-scale",
    value: 2,
    provenance: `${textureOperationHeader} D3DTOP_MODULATE2X (5) multiplies the two arguments and shifts left by one bit; ${hourlyLightingReport} claim d3d-modulation: the image-initialized global modulation opcode at D3DDrv.dll 0x1011c578 is 5, and a vendor 0x121a device with device+0x4704 < 9 writes 4. Four paths cite it: the lightmap stage of a non-UColorModifier material, the ColorModifier constant-colour stage 0x1000f210 of a BSP draw whose section material is not IsA(UColorModifier) (RM-31 bsp-cull-and-colormod.json 7dbad8c7: FBspDrawList::Render 0x1066a272 passes Modulate2X 1 and COLOROP reads [0x1011c578] when CurrentState+0x1a4 is set), the RM-10 static mesh vertex stage MODULATE2X(material, vertex DIFFUSE) (verified-runtime-lighting.md, answer runtime-lighting-rm10.json cd6fbb66), and stage 0 of every Method 2 terrain layer pass, where D3DDrv SetTerrainMaterial 0x1000e100 sets COLOROP = DAT_1011c578 at 0x1000e2e7 on TEXTURE and DIFFUSE (DB-20 terrain-vertex-color.json f245a257 claim DB20-C7); the terrain opcode is measured, the BSP lightmap and TFACTOR stages read the same global by static trace (DB-12 lighting-shader-programs.json fb8a449c FIX-d3d-modulation), and the scale 2 is the D3DTOP_MODULATE2X definition`,
    status: "confirmed-interlude",
    interludeEvidence: "DB-22 live-20_21.json efcb5b71 (REA commit 4c987759) stage 0 COLOROP 05000000 (D3DTOP_MODULATE2X) at the 20_21 TerrainSector20 draw",
    runtimeDefault: 2,
  },
  bspAmbientWrapperAlpha: {
    id: "light.bsp-ambient-wrapper-alpha",
    value: 255,
    provenance: "RM-33 bsp-sun-pass-stages.json d3e13f09: FBspDrawList::Render writes the Transient.ColorModifier0 Color alpha byte 0xff at Engine.dll 0x1066aa9d (mov byte ptr [ebp + 0x5f], 0xff) before the GetBSPAmbientColor RGB, so the TFACTOR alpha is 255 and ALPHAOP MODULATE keeps the drawn alpha",
    status: "confirmed-interlude",
    interludeEvidence: "RM-33 bsp-sun-pass-stages.json d3e13f09, verified-bsp-sun-pass-stages.md; Engine.dll 4dd2f63c 0x1066aa9d",
    runtimeDefault: 255,
  },
} as const satisfies Record<string, ReferenceConstantRow<unknown>>;
