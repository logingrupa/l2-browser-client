import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";

const hardwareLightingReport = "RM-28 static-mesh-hardware-lighting.json 4aa64119 (manifest bb06b993, verified-static-mesh-hardware-lighting.md)";
const engineConstant = (virtualAddress: string, byteOffset: number, bytesHex: string, use: string) =>
  `${hardwareLightingReport}; Engine.dll 4dd2f63c constant ${virtualAddress} (file offset ${byteOffset}, bytes ${bytesHex}); ${use}`;
const direct3dConstant = (virtualAddress: string, byteOffset: number, bytesHex: string, use: string) =>
  `${hardwareLightingReport}; D3DDrv.dll 05622dde constant ${virtualAddress} (file offset ${byteOffset}, bytes ${bytesHex}); ${use}`;

const receiverListsReport = "RM-30 receiver-light-lists.json e9d13e28 (manifest 0a945de8, verified-receiver-light-lists.md)";
const listingEvidence = (report: string, evidence: string) => `${report}; ${evidence}`;

export const HARDWARE_LIGHTING_ENGINE_CONSTANTS = {
  hardwareSlotLimit: confirmedInterludeConstantRow("hardware-lighting.slot-limit", 8,
    listingEvidence(hardwareLightingReport, "0x10686f00 at 0x1068760f takes min(MaxLights actor+0x2b5, 8) before the prepend walk")),
  selectionCacheEntries: confirmedInterludeConstantRow("hardware-lighting.selection-cache-entries", 16,
    listingEvidence(hardwareLightingReport, "0x10686f00 appends a new entry while the 0x1c4-byte cache holds fewer than 0x10 entries, else replaces the first strict lowest score")),
  cacheTransitionInterval: confirmedInterludeConstantRow("hardware-lighting.cache-transition-interval", 0.3499999940395355,
    engineConstant("0x108defb8", 6153144, "000000606666d63f", "ChooseCachedReceiverLights 0x10686f00 latches an entry when its timestamp <= viewport.Time64 - T, stamps a new entry f32(-T) and a new cache f32(Time64 - T); RM-49 1e89a450 cites the same 0.35f transition interval")),
  gatherCandidateLimit: confirmedInterludeConstantRow("hardware-lighting.gather-candidate-limit", 256,
    listingEvidence(receiverListsReport, "GatherReceiverLights 0x10687d00 stops both passes at 0x100 candidates")),
  dynamicSeedLimit: confirmedInterludeConstantRow("hardware-lighting.dynamic-seed-limit", 256,
    listingEvidence(hardwareLightingReport, "RenderLevel 0x1068c560 at 0x1068d32b and 0x1068d577 cmp dword ptr [ebx + 0xc6c], 0x100 (81bb6c0c000000010000) stops seeding dynamic lights")),
  noneLightType: confirmedInterludeConstantRow("hardware-lighting.none-light-type", 0,
    listingEvidence(hardwareLightingReport, "RenderLevel 0x1068c560 at 0x1068d2d0 cmp byte ptr [eax + 0x3bc], 0 (80b8bc03000000) leaves LightType 0 (LT_None) unseeded")),
  sunLightEffect: confirmedInterludeConstantRow("hardware-lighting.sun-light-effect", 19,
    listingEvidence(hardwareLightingReport, "importance 0x10686430 at 0x1068643c cmp al, 0x13 (3c13) on LightEffect +0x3bd; GatherReceiverLights 0x10687d00 at 0x10688118 and 0x10688155 exempts it from the reach test")),
  sunImportanceScore: confirmedInterludeConstantRow("hardware-lighting.sun-importance-score", 0x7ffffffe,
    listingEvidence(hardwareLightingReport, "importance 0x10686430 at 0x10686451 add ecx, 0x7ffffffe (81c1feffff7f) with ecx 0 when GL2Shader [0x11d8dd94] is clear")),
  gl2ShaderSunImportanceScore: confirmedInterludeConstantRow("hardware-lighting.gl2-shader-sun-importance-score", 1,
    listingEvidence(hardwareLightingReport, "importance 0x10686430 at 0x10686447..0x10686451 neg, sbb, and ecx, 0x80000003 then add ecx, 0x7ffffffe wraps to 1 when GL2Shader [0x11d8dd94] is set")),
  spotLightEffects: confirmedInterludeConstantRow("hardware-lighting.spot-light-effects", [8, 12] as const,
    listingEvidence(hardwareLightingReport, "importance 0x10686430 at 0x1068645f cmp al, 0xc (3c0c) and 0x10686467 cmp al, 8 (3c08) branch to the cone test")),
  selectionSortRunLimit: confirmedInterludeConstantRow("hardware-lighting.selection-sort-run-limit", 8,
    listingEvidence(hardwareLightingReport, "sorts 0x10686970 at 0x106869fc and 0x10686bd0 at 0x10686c79 cmp eax, 8 (83f808) selection-sort runs of 8 or fewer")),
  skippedLevelOfDetail: confirmedInterludeConstantRow("hardware-lighting.skipped-level-of-detail", 2,
    listingEvidence(hardwareLightingReport, "0x1067a720 at 0x1067b39c and 0x1067b3c6 cmp dword ptr [ebp + 0x34], 2 (837d3402) skips the light at selected LOD 2")),
  staticPassDrawType: confirmedInterludeConstantRow("hardware-lighting.static-pass-draw-type", 8,
    listingEvidence(hardwareLightingReport, "GatherReceiverLights 0x10687d00 at 0x10687ef5 cmp byte ptr [ebx + 0x35], 8 (807b3508) before the pass 0 skip test")),
  importanceScale: confirmedInterludeConstantRow("hardware-lighting.importance-scale", 1024,
    engineConstant("0x108d2208", 6100488, "0000000000009040", "importance 0x10686430 scales f32((1 - d^2 / r^2) * LightBrightness) before appRound")),
  coneByteScale: confirmedInterludeConstantRow("hardware-lighting.cone-byte-scale", 0.00390625,
    engineConstant("0x108b3060", 5973088, "000000000000703f", "importance 0x10686430 forms f32(1 - LightCone / 256) for effects 8 and 12")),
  pointFalloffCubicScale: confirmedInterludeConstantRow("hardware-lighting.fill-profile-cubic-scale", 2,
    direct3dConstant("0x100dd7d8", 907224, "0000000000000040", "fill profile 0x10020e50 2u^3 and the final 2 u (p / u)")),
  pointFalloffSquareScale: confirmedInterludeConstantRow("hardware-lighting.fill-profile-square-scale", 3,
    direct3dConstant("0x100dd7b0", 907184, "0000000000000840", "fill profile 0x10020e50 3u^2")),
  fitUnit: confirmedInterludeConstantRow("hardware-lighting.fill-unit", 1,
    direct3dConstant("0x100e1500", 922880, "000000000000f03f", "fill 0x10024410 near max(d - S, 0) + 1, far min(S + d, Range) - 1 and the profile + 1")),
  pointDiffuseScale: confirmedInterludeConstantRow("hardware-lighting.point-diffuse-scale", 0.5,
    direct3dConstant("0x100dd7e0", 907232, "000000000000e03f", "fill 0x10024410 point and spot Diffuse = colour * 0.5 with lighting2X")),
  directionalDiffuseScale: confirmedInterludeConstantRow("hardware-lighting.directional-diffuse-scale", 0.25,
    direct3dConstant("0x100e5818", 940056, "000000000000d03f", "fill 0x10024410 directional Diffuse = colour * 0.25 * 3.5 with lighting2X")),
  directionalDiffuseGain: confirmedInterludeConstantRow("hardware-lighting.directional-diffuse-gain", 3.5,
    direct3dConstant("0x100e5810", 940048, "0000000000000c40", "fill 0x10024410 directional Diffuse = colour * 0.25 * 3.5 with lighting2X")),
  capturedOverbrightLighting: confirmedInterludeConstantRow("hardware-lighting.captured-overbright-lighting", true,
    listingEvidence(hardwareLightingReport, "all 28 captured SetLight 0x10024410 calls of both live runs read bOverbright state+0x1a4 = 1 (lighting2X), so the directional sun fill takes x0.25 x3.5 (RM-32 hour 12.0 Diffuse 5cde663e) and points and spots x0.5")),
  colourTypeDivisor: confirmedInterludeConstantRow("hardware-lighting.colour-type-divisor", 2,
    direct3dConstant("0x100df7f8", 915448, "00000040", "fill 0x10024410 colorType 1 multiplies dyn+0x38 by f32(1 / 2)")),
  spotOuterCone: confirmedInterludeConstantRow("hardware-lighting.spot-outer-cone", 1.5707963705062866,
    direct3dConstant("0x100e580c", 940044, "db0fc93f", "fill 0x10024410 spot Phi with Theta 0 and Falloff 0")),
  specialLitSphereRadius: confirmedInterludeConstantRow("hardware-lighting.special-lit-sphere-radius", -1,
    "DB-17 ordinary-lightmap-rebuild-helpers.json fb15ebf4; Engine.dll 4dd2f63c constant 0x10854358 (file offset 5584728, bytes 000080bf); RM-28 0x1067a720 at 0x1067b0ed passes the EnableLighting sphere with W = -1 when bSpecialLit (+0x5c bit 0) is set and bStaticLighting (+0x2e4 bit 2) is clear"),
} as const;
