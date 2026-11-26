import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";
import type { Direct3dLightRecord } from "./direct3dLightRecordFill";
import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import type { RgbaBytes } from "./nativeColourBytes";
import type { NativePlane } from "./nativePlane";
import type { CommittedSkinningLightSlot } from "./skinningVertexShaderRegisters";

export interface Direct3dMaterial {
  readonly diffuse: NativePlane;
  readonly ambient: NativePlane;
  readonly specular: NativePlane;
  readonly emissive: NativePlane;
  readonly power: number;
}

export interface FixedFunctionActorLights {
  readonly committedSlots: readonly CommittedSkinningLightSlot[];
  readonly ambient: RgbaBytes;
}

const db26Report = "REA DB-26 stock-profile-db26 be8cb7a1 (manifest 2689baf7, db26.md, frame-summary.json aafc2273, actor-draws.tsv 9dc017a1)";

export const FIXED_FUNCTION_ACTOR_LIGHTING_CONSTANTS = {
  material: confirmedInterludeConstantRow<Direct3dMaterial>("fixed-function-actor-lighting.material",
    { diffuse: [1, 1, 1, 1], ambient: [1, 1, 1, 1], specular: [1, 1, 1, 1], emissive: [0, 0, 0, 0], power: 0 },
    `${db26Report}: GetMaterial on all twelve MFighter0 null-VS draws (face, hair bh and ah, Short Sword, Small Shield sections 0 and 1 on the back buffer and the shadow bitmap) returns diffuse, ambient and specular 0x3f800000 and emissive and power 0, under COLORVERTEX 1 with the diffuse, specular, ambient and emissive sources COLOR2, MATERIAL, COLOR2 and COLOR1; the serialized rigid VertexStream holds 8 floats per vertex (position, normal, UV, scripts/native_catalog/skeletal.py) and no colour, so every source falls back to this material`),
} as const;

const direct3dColourByteMaximum = 255;
const { material } = FIXED_FUNCTION_ACTOR_LIGHTING_CONSTANTS;

export function fixedFunctionActorGlobalAmbient(ambient: RgbaBytes): NativeVector3 {
  const channel = (index: number) => Math.fround(material.value.emissive[index]! + material.value.ambient[index]! * (ambient[index]! / direct3dColourByteMaximum));
  return [channel(0), channel(1), channel(2)];
}

export function fixedFunctionActorLightDiffuse(record: Direct3dLightRecord): NativePlane {
  const channel = (index: number) => Math.fround(material.value.diffuse[index]! * record.diffuse[index]!);
  return [channel(0), channel(1), channel(2), channel(3)];
}
