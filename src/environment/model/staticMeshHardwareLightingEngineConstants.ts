import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";

const hardwareLightingReport = "RM-28 static-mesh-hardware-lighting.json 4aa64119 (manifest bb06b993, verified-static-mesh-hardware-lighting.md)";
const engineConstant = (virtualAddress: string, byteOffset: number, bytesHex: string, use: string) =>
  `${hardwareLightingReport}; Engine.dll 4dd2f63c constant ${virtualAddress} (file offset ${byteOffset}, bytes ${bytesHex}); ${use}`;
const direct3dConstant = (virtualAddress: string, byteOffset: number, bytesHex: string, use: string) =>
  `${hardwareLightingReport}; D3DDrv.dll 05622dde constant ${virtualAddress} (file offset ${byteOffset}, bytes ${bytesHex}); ${use}`;

const receiverListsReport = "RM-30 receiver-light-lists.json e9d13e28 (manifest 0a945de8, verified-receiver-light-lists.md)";
const listingEvidence = (report: string, evidence: string) => `${report}; ${evidence}`;

export const STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS = {
  hardwareSlotLimit: confirmedInterludeConstantRow("static-mesh-hardware.slot-limit", 8,
    listingEvidence(hardwareLightingReport, "0x10686f00 at 0x1068760f takes min(MaxLights actor+0x2b5, 8) before the prepend walk")),
  selectionCacheEntries: confirmedInterludeConstantRow("static-mesh-hardware.selection-cache-entries", 16,
    listingEvidence(hardwareLightingReport, "0x10686f00 appends a new entry while the 0x1c4-byte cache holds fewer than 0x10 entries, else replaces the first strict lowest score")),
  gatherCandidateLimit: confirmedInterludeConstantRow("static-mesh-hardware.gather-candidate-limit", 256,
    listingEvidence(receiverListsReport, "GatherReceiverLights 0x10687d00 stops both passes at 0x100 candidates")),
  importanceScale: confirmedInterludeConstantRow("static-mesh-hardware.importance-scale", 1024,
    engineConstant("0x108d2208", 6100488, "0000000000009040", "importance 0x10686430 scales f32((1 - d^2 / r^2) * LightBrightness) before appRound")),
  coneByteScale: confirmedInterludeConstantRow("static-mesh-hardware.cone-byte-scale", 0.00390625,
    engineConstant("0x108b3060", 5973088, "000000000000703f", "importance 0x10686430 forms f32(1 - LightCone / 256) for effects 8 and 12")),
  pointFalloffCubicScale: confirmedInterludeConstantRow("static-mesh-hardware.fill-profile-cubic-scale", 2,
    direct3dConstant("0x100dd7d8", 907224, "0000000000000040", "fill profile 0x10020e50 2u^3 and the final 2 u (p / u)")),
  pointFalloffSquareScale: confirmedInterludeConstantRow("static-mesh-hardware.fill-profile-square-scale", 3,
    direct3dConstant("0x100dd7b0", 907184, "0000000000000840", "fill profile 0x10020e50 3u^2")),
  fitUnit: confirmedInterludeConstantRow("static-mesh-hardware.fill-unit", 1,
    direct3dConstant("0x100e1500", 922880, "000000000000f03f", "fill 0x10024410 near max(d - S, 0) + 1, far min(S + d, Range) - 1 and the profile + 1")),
  pointDiffuseScale: confirmedInterludeConstantRow("static-mesh-hardware.point-diffuse-scale", 0.5,
    direct3dConstant("0x100dd7e0", 907232, "000000000000e03f", "fill 0x10024410 point and spot Diffuse = colour * 0.5 with lighting2X")),
  directionalDiffuseScale: confirmedInterludeConstantRow("static-mesh-hardware.directional-diffuse-scale", 0.25,
    direct3dConstant("0x100e5818", 940056, "000000000000d03f", "fill 0x10024410 directional Diffuse = colour * 0.25 * 3.5 with lighting2X")),
  directionalDiffuseGain: confirmedInterludeConstantRow("static-mesh-hardware.directional-diffuse-gain", 3.5,
    direct3dConstant("0x100e5810", 940048, "0000000000000c40", "fill 0x10024410 directional Diffuse = colour * 0.25 * 3.5 with lighting2X")),
  colourTypeDivisor: confirmedInterludeConstantRow("static-mesh-hardware.colour-type-divisor", 2,
    direct3dConstant("0x100df7f8", 915448, "00000040", "fill 0x10024410 colorType 1 multiplies dyn+0x38 by f32(1 / 2)")),
  spotOuterCone: confirmedInterludeConstantRow("static-mesh-hardware.spot-outer-cone", 1.5707963705062866,
    direct3dConstant("0x100e580c", 940044, "db0fc93f", "fill 0x10024410 spot Phi with Theta 0 and Falloff 0")),
  specialLitSphereRadius: confirmedInterludeConstantRow("static-mesh-hardware.special-lit-sphere-radius", -1,
    "DB-17 ordinary-lightmap-rebuild-helpers.json fb15ebf4; Engine.dll 4dd2f63c constant 0x10854358 (file offset 5584728, bytes 000080bf); RM-28 0x1067a720 at 0x1067b0ed passes the EnableLighting sphere with W = -1 when bSpecialLit (+0x5c bit 0) is set and bStaticLighting (+0x2e4 bit 2) is clear"),
} as const;
