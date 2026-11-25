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
    provenance: `${textureOperationHeader} D3DTOP_MODULATE2X (5) multiplies the two arguments and shifts left by one bit; ${hourlyLightingReport} claim d3d-modulation: the image-initialized global modulation opcode at D3DDrv.dll 0x1011c578 is 5, and a vendor 0x121a device writes 4, so the live opcode is d3d-device-live-state. Four paths cite it: the lightmap stage of a non-UColorModifier material, the ColorModifier constant-colour stage 0x1000f210 of a BSP draw whose section material is not IsA(UColorModifier) (RM-31 bsp-cull-and-colormod.json 7dbad8c7: FBspDrawList::Render 0x1066a272 passes Modulate2X 1 and COLOROP reads [0x1011c578] when CurrentState+0x1a4 is set), the RM-10 static mesh vertex stage MODULATE2X(material, vertex DIFFUSE) (verified-runtime-lighting.md, answer runtime-lighting-rm10.json cd6fbb66), and stage 0 of every Method 2 terrain layer pass, where D3DDrv SetTerrainMaterial 0x1000e100 sets COLOROP = DAT_1011c578 at 0x1000e2e7 on TEXTURE and DIFFUSE (DB-20 terrain-vertex-color.json f245a257 claim DB20-C7), all inferred from the D3D9 fixed-function contract, not GPU output`,
    status: "unconfirmed",
    interludeEvidence: null,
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
