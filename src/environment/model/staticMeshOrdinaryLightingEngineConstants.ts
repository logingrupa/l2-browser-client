import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";

const ordinaryLightingReport = "RM-19 ordinary-static-lighting.json ba506eea, sampler-part.json d3a4ca6b, claim audit verified-ordinary-static-lighting.md";

export const STATIC_MESH_ORDINARY_LIGHTING_CONSTANTS = {
  scaleGlowGain: confirmedInterludeConstantRow("static-mesh-ordinary.scale-glow-gain", 0.5,
    `${ordinaryLightingReport}; Engine.dll 4dd2f63c constant 0x10859038 (file offset 5604408, bytes 000000000000e03f); ordinary rebuild 0x10677fa0 fmul at 0x1067827a forms f32(ScaleGlow * 0.5) before each light colour`),
} as const;
