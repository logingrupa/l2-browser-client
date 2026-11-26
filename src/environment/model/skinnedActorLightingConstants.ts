import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";

const skinnedLightingReport = "RM-49 actor-skinned-lighting-rm49 63e81e4c (manifest 1e89a450, verified-actor-skinned-lighting-rm49.md)";
const evidence = (citation: string) => `${skinnedLightingReport}; ${citation}`;
const zeroSkinNormalReport = "RM-51 zero-skin-normal-rm51 ac30f89a (manifest 5c8b8917, rm51.md)";
const shaderSelectionReport = "RM-45 shader-selection-rm45 97a62fbd (rm45.json ae63e397, verified-shader-selection-rm45.md)";
const engineConstant = (virtualAddress: string, bytesHex: string, use: string) =>
  evidence(`Engine.dll 4dd2f63c float64 ${virtualAddress} (bytes ${bytesHex}); ${use}`);

export const SKINNED_ACTOR_LIGHTING_CONSTANTS = {
  rootViewportLit: confirmedInterludeConstantRow("skinned-actor-lighting.root-viewport-lit", true,
    evidence("USkeletalMeshInstance::Render 0x106dd820..0x106dd851 (ambient-fog.json a9e308bf) skips the world light and ambient block unless the resolved actor is lit (0x106dd827) and the viewport is lit (0x106dd841); live-indoor.json f17d4251 and live-outdoor.json e11d67e6 sample the root game view of 20_21 with GL2Shader 0 and record that block's committed lights and c253 ambient, so the game viewport takes the lit path")),
  stockGpuAnimation: confirmedInterludeConstantRow("skinned-actor-lighting.stock-gpu-animation", 1,
    `${evidence("rm49.md: the archive Option.ini d82601ed is byte-identical and the runtime reports GL2GPUSkinning=1; shader-lighting.json cpu_skinning_fallback: GL2GPUSkinning 0 skins on the CPU and binds the null vertex shader (Engine 0x106caca0, 0x106e0070)")}; ${shaderSelectionReport} optionProfiles: [Video] GPUAnimation is read at Engine 0x10579de9, True in the archive Option.ini, and an absent Option.ini gives 0`),
  overbrightLighting: confirmedInterludeConstantRow("skinned-actor-lighting.overbright-lighting", true,
    evidence("USkeletalMeshInstance::Render 0x106dda1d calls EnableLighting(1, 0, 1, NULL, viewMode == 7, receiverSphere); argument 3 = 1 sets D3DDrv state+0x1a4, so points take x0.5 and the directional light x0.25 x3.5")),
  worldLightColourType: confirmedInterludeConstantRow("skinned-actor-lighting.world-light-colour-type", 0,
    evidence("Engine.dll 0x106ddaa5 pushes scale 1.0f and colour category 0 (6a00) to RI+0x28 SetLight 0x10024410; all 16 recorded calls agree (RM-50 errata)")),
  bindableLightKinds: confirmedInterludeConstantRow("skinned-actor-lighting.bindable-light-kinds", [0, 2] as const,
    evidence("Engine.dll 0x106dda40..0x106dda65 binds an FDynamicLight whose kind +0x34 is 0 or 2 and skips the rest")),
  lightActorKind: confirmedInterludeConstantRow("skinned-actor-lighting.light-actor-kind", 2,
    evidence("live-indoor.json and live-outdoor.json: every ALight and NMovableSunLight0 candidate reads FDynamicLight+0x34 = 2")),
  direct3dSlotCount: confirmedInterludeConstantRow("skinned-actor-lighting.direct3d-slot-count", 8,
    evidence("D3DDrv.dll 05622dde 0x1002443e and 0x10024961: both SetLight entries discard slot >= 8; the skinning shader loop runs defi i1 = 8")),
  zeroNormalDirection: confirmedInterludeConstantRow("skinned-actor-lighting.zero-normal-direction", [0, 0, 0] as const,
    `${zeroSkinNormalReport}; FSkinningVertexShader d4bb0036 nrm r2.xyz, r9 at VS byte 0x8f0 scales a squared length of exactly 0 by FLT_MAX (D3D9 nrm reference), so the skinned world normal direction stays (+0,+0,+0) and every light term is 0; live-draw.json Kel Mahum Archer vertex 63 on the RTX 4090 reads oD0 = (c253.rgb, 1) as 3e20a0a1 x3 and replay.json reads r2.xyz = 00000000 x3`),
  actorAmbientShift: confirmedInterludeConstantRow("skinned-actor-lighting.actor-ambient-shift", 1,
    evidence("Engine.dll 0x106ddab6..0x106ddb39 shifts each [ActorAmbient] byte right once (d0e8, d0e9, d0ea) and packs alpha 0xff")),
  ambientByteScale: confirmedInterludeConstantRow("skinned-actor-lighting.ambient-byte-scale", 255,
    evidence("D3DDrv.dll 0x10035319..0x1003538b divides each packed ambient byte by 255.0 and uploads c253 with W = 0")),
  glowPulseSelector: confirmedInterludeConstantRow("skinned-actor-lighting.glow-pulse-selector", 255,
    evidence("AActor::UpdateRenderData 0x10530e13..0x10530fc8 takes the level time pulse when the resolved lighting actor AmbientGlow +0x2b4 is 0xff")),
  glowPulseFrequency: confirmedInterludeConstantRow("skinned-actor-lighting.glow-pulse-frequency", 8,
    engineConstant("0x10891830", "0000000000002040", "appSin(double(Level.TimeSeconds) * 8.0) in the AmbientGlow 255 pulse")),
  glowPulseAmplitude: confirmedInterludeConstantRow("skinned-actor-lighting.glow-pulse-amplitude", 0.20000000298023224,
    engineConstant("0x108a0530", "000000a09999c93f", "double(0.2f) times the pulse sine")),
  glowPulseOffset: confirmedInterludeConstantRow("skinned-actor-lighting.glow-pulse-offset", 0.25,
    engineConstant("0x108a0540", "000000000000d03f", "0.25 plus the scaled pulse sine")),
  glowByteScale: confirmedInterludeConstantRow("skinned-actor-lighting.glow-byte-scale", 255,
    engineConstant("0x10853b38", "0000000000e06f40", "AmbientGlow 0..254 adds float32(AmbientGlow / 255.0) to each channel")),
} as const;
