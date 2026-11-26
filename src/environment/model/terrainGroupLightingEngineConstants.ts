import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";

const terrainGroupsReport = "DB-22 terrain-groups.json dee35552 (REA commit 4c987759)";
const fillLightsReport = "DB-22 fill-lights.json ca55679a (REA commit 4c987759)";
const materialStateReport = "DB-22 material-state.json 457b7a83 and live-20_21.json efcb5b71 (REA commit 4c987759)";
const ambientReport = "DB-22 ambient-writer.json 6cdde087, live-20_20.json 27b65d7a and live-20_21.json efcb5b71 (REA commit 4c987759)";

export const TERRAIN_GROUP_LIGHTING_CONSTANTS = {
  groupSlotLimit: confirmedInterludeConstantRow("terrain-group-lighting.group-slot-limit", 8,
    `${terrainGroupsReport}; ATerrainInfo::Render 0x10737e4a..0x10737ef6 zeroes eight pointer slots and stops at cmp dword ptr [ebp - 0x30], 7 once the eighth is appended`),
  ordinaryLightClassByte: confirmedInterludeConstantRow("terrain-group-lighting.ordinary-light-class-byte", 2,
    `${terrainGroupsReport}; the ALight constructor 0x10676550 stores mov byte ptr [esi + 0x34], 2 (c6463402) in the FDynamicLight class byte`),
  acceptedLightClassBytes: confirmedInterludeConstantRow("terrain-group-lighting.accepted-light-class-bytes", [1, 2] as const,
    `${terrainGroupsReport}; 0x10737e4a..0x10737ef6 accepts dyn+0x34 equal to 1 or 2 (cmp al, 1 and cmp al, 2), the ALight byte and AEmitterLight EEL_WorldOnly and EEL_All`),
  receiverSphere: confirmedInterludeConstantRow("terrain-group-lighting.receiver-sphere", [0, 0, 0, -1] as const,
    `${fillLightsReport}; terrain 0x107382ba supplies the sphere (0, 0, 0, -1) to each slot fill`),
  whiteMaterialDiffuse: confirmedInterludeConstantRow("terrain-group-lighting.white-material-diffuse", [1, 1, 1, 1] as const,
    `${materialStateReport}; the draw-time D3DMATERIAL9 equals all 68 bytes of the native SetRes setter with Diffuse, Ambient and Specular (1, 1, 1, 1) and Emissive 0, DIFFUSEMATERIALSOURCE and AMBIENTMATERIALSOURCE name COLOR2, which the stream does not carry, so the white material is used, and EMISSIVEMATERIALSOURCE takes COLOR1, the stream COLOR0 at +0x18`),
  inheritedAmbient: confirmedInterludeConstantRow("terrain-group-lighting.inherited-ambient", [0, 0, 0] as const,
    `${ambientReport}; terrain supplies no SetAmbientLight and inherits the saved ancestor-scope ambient, which is 0 in normal play: 20_20 TerrainSector117 root frame 12 reads GetRenderState(139) = 0 after the sky PopState return 0x106600a5, 20_21 TerrainSector20 at hour 14.33 reads 0, the cached submit 0x1002f352 sends only a changed value, and the static mesh fill ambient 0xff4f4f4f set by 0x1067b370 in frame 11 is discarded when its scope pops`),
  stageZeroColourOperation: confirmedInterludeConstantRow("terrain-group-lighting.stage-zero-colour-operation", 5,
    `${materialStateReport}; the 20_21 TerrainSector20 draw at hour 14.33 reads stage 0 COLOROP 05000000, D3DTOP_MODULATE2X in d3d9types.h, the global modulation opcode D3DDrv SetTerrainMaterial 0x1000e100 writes at 0x1000e2e7 (DB-20 C7)`),
} as const;
