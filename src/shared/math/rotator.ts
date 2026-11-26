import { confirmedInterludeConstantRow, type ReferenceConstantRow } from "../referenceConstant";
import { truncateToInt32 } from "./x87IntegerConversion";
import type { Vector3 } from "./vector3";

export interface RotatorUnits {
  readonly pitch: number;
  readonly yaw: number;
  readonly roll: number;
}

export interface RotatorAxes {
  readonly forward: Vector3;
  readonly right: Vector3;
  readonly up: Vector3;
}

export type RotatorRule = "sine-table" | "exact";
export type RotatorUse = "particle-revolution" | "camera-direction" | "texture-rotator" | "placement";

export const ROTATOR_CONSTANTS = {
  unitsPerTurn: {
    id: "rotator.units-per-turn",
    value: 65536,
    provenance: ".planning/reference/lineage2js/README.md conventions (65536 units per turn); lineage2js/src/assets/unreal/utils/rotator.ts:72-77",
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: 65536,
  },
  sineTableLength: {
    id: "fx.sine-table",
    value: 16384,
    provenance: "Core.dll 9462f87a FGlobalMath::FGlobalMath 0x10102333 -> 0x1014D330 fills SinTab at GMath +0x8C with 16384 entries f32(appSin(fl(2i * pi) / 16384)) (fild i, fadd st0, fmul pi, fmul 2^-14); appSin 0x1012D720 jumps to the CRT sin 0x1017C430, which takes its SSE2 path 0x10186480 because the CRT turns SSE2 math on at 0x1017FFEB from cpuid (an initialiser that runs before the GMath constructor) and every FPU exception is masked, so the half-turn entry is f32(sin(pi)) with no special case; only a CPU without SSE2 would take the x87 fsin path and store 1.2246063538223773e-16 there; SinTab and CosTab read (a >> 2) & 0x3FFF and ((a + 0x4000) >> 2) & 0x3FFF at 0x1010F430 and 0x1010F450",
    status: "corrected-interlude",
    interludeEvidence: "Core.dll 9462f87a FGlobalMath::FGlobalMath 0x1014D330, appSin 0x1012D720 -> CRT sin 0x1017C430",
    runtimeDefault: 16384,
  },
} as const satisfies Record<string, ReferenceConstantRow<number>>;

export const ROTATOR_RULE_BY_USE = {
  "particle-revolution": {
    id: "fx.revolution-angle",
    value: "sine-table",
    provenance: ".planning/reference/lineage2js/04-particles.md fx.revolution-angle: the angle is quantized to the sine table; lineage2js/src/objects/emitters/base-emitter.ts:1241-1251; Core.dll FVector::RotateAngleAxis 0x10103CBA -> 0x1010F8B0",
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: "sine-table",
  },
  "camera-direction": {
    id: "camera.direction",
    value: "sine-table",
    provenance: ".planning/reference/lineage2js/03-movement.md camera.direction: 16384-entry float32 sine table; lineage2js/src/rendering/camera/behind-view-camera.ts:43-47",
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: "sine-table",
  },
  "texture-rotator": {
    id: "uv.rotator-conversion",
    value: "sine-table",
    provenance: "RM-29 sky-texrotator.json 945cce25...c601, claim audit verified-sky-texrotator.md: UTexRotator::GetMatrix 0x105e0c00 builds FRotationMatrix 0x105263f0, which reads the FGlobalMath table at (a >> 2) & 16383 and cosine at a + 16384; the native table dump gmath-sin-cw027f.bin 9893d14b equals this table at every entry",
    status: "confirmed-interlude",
    interludeEvidence: "Engine.dll 4dd2f63c FRotationMatrix 0x105263f0 from UTexRotator::GetMatrix 0x105e0c00; Core.dll 9462f87a FGlobalMath 0x1014d330",
    runtimeDefault: "sine-table",
  },
  placement: {
    id: "placement.rotator-conversion",
    value: "sine-table",
    provenance: "scripts/world/static_placement.py rotation_rows: static placement matrices use the 16384-entry float32 sine table, index (units >> 2) & 16383, which equals fx.sine-table and the Core.dll FGlobalMath builder at every entry (tests/pipeline/test_world_static_placement.py); the placement rule itself is not re-derived yet",
    status: "unconfirmed",
    interludeEvidence: null,
    runtimeDefault: "sine-table",
  },
} as const satisfies Record<RotatorUse, ReferenceConstantRow<RotatorRule>>;

const rotatorUnitsPerHalfTurn = ROTATOR_CONSTANTS.unitsPerTurn.runtimeDefault / 2;
const sineTableLength = ROTATOR_CONSTANTS.sineTableLength.runtimeDefault;
const rotatorUnitsPerSineTableEntry = ROTATOR_CONSTANTS.unitsPerTurn.runtimeDefault / sineTableLength;
const sineTable = Float32Array.from({ length: sineTableLength }, (_, entryIndex) => Math.sin(entryIndex * 2 * Math.PI / sineTableLength));

export function rotatorUnitsToRadians(rotatorUnits: number): number {
  return rotatorUnits * Math.PI / rotatorUnitsPerHalfTurn;
}

export function rotatorSineFromTable(rotatorUnits: number): number {
  return sineTable[Math.floor(rotatorUnits / rotatorUnitsPerSineTableEntry) & (sineTableLength - 1)]!;
}

const rotatorUnitsPerTurn = ROTATOR_CONSTANTS.unitsPerTurn.runtimeDefault;
const rotatorUnitsPerQuarterTurn = rotatorUnitsPerTurn / 4;
const radiansPerTurn = 2 * Math.PI;

export function rotatorAxes(rotator: RotatorUnits): RotatorAxes {
  const sine = (units: number) => rotatorSineFromTable(units), cosine = (units: number) => rotatorSineFromTable(units + rotatorUnitsPerQuarterTurn);
  const sinePitch = sine(rotator.pitch), cosinePitch = cosine(rotator.pitch);
  const sineYaw = sine(rotator.yaw), cosineYaw = cosine(rotator.yaw);
  const sineRoll = sine(rotator.roll), cosineRoll = cosine(rotator.roll);
  const rollSineTimesPitchSine = sineRoll * sinePitch, rollCosineTimesPitchSine = cosineRoll * sinePitch;
  return {
    forward: { x: cosinePitch * cosineYaw, y: cosinePitch * sineYaw, z: sinePitch },
    right: { x: rollSineTimesPitchSine * cosineYaw - cosineRoll * sineYaw, y: rollSineTimesPitchSine * sineYaw + cosineRoll * cosineYaw, z: -sineRoll * cosinePitch },
    up: { x: -(rollCosineTimesPitchSine * cosineYaw + sineRoll * sineYaw), y: sineRoll * cosineYaw - rollCosineTimesPitchSine * sineYaw, z: cosineRoll * cosinePitch },
  };
}

export function sineOfRadiansFromTable(radians: number): number {
  return rotatorSineFromTable(Math.trunc(radians * rotatorUnitsPerTurn / radiansPerTurn));
}

export function cosineOfRadiansFromTable(radians: number): number {
  return rotatorSineFromTable(rotatorUnitsPerQuarterTurn - Math.trunc(radians * rotatorUnitsPerTurn / -radiansPerTurn));
}

const vectorRotationClaimAudit = "DB-10 environment-transition-sun-moon.json da75b320 claim audit C-rotator-quantization (0x1014d5d8 fmul 65535.0 then fdiv 2*pi, correcting the 32768/pi in claims[25])";

export const VECTOR_ROTATION_CONSTANTS = {
  unitsPerTurn: confirmedInterludeConstantRow("rotator.vector-rotation-units-per-turn", 65535,
    `${vectorRotationClaimAudit}; Core.dll 9462f87a constant 0x101d5e50 (file offset 876112, bytes 00000000e0ffef40); FVector::Rotation 0x1014d5d8 and 0x1014d619 fmul after appAtan2`),
  radiansPerTurn: confirmedInterludeConstantRow("rotator.vector-rotation-radians-per-turn", 6.283185307179586,
    `${vectorRotationClaimAudit}; Core.dll 9462f87a constant 0x101cdf90 (file offset 843664, bytes 182d4454fb211940); FVector::Rotation 0x1014d5de and 0x1014d622 fdiv before _ftol2`),
} as const;

export function sineTableSine(rotatorUnits: number): number {
  return rotatorSineFromTable(rotatorUnits | 0);
}

export function sineTableCosine(rotatorUnits: number): number {
  return rotatorSineFromTable((rotatorUnits + rotatorUnitsPerQuarterTurn) | 0);
}

export function rotateAngleAxis(vector: Vector3, rotatorUnits: number, axis: Vector3): Vector3 {
  const sine = sineTableSine(rotatorUnits), cosine = sineTableCosine(rotatorUnits);
  const productXY = Math.fround(axis.y * axis.x), productYZ = Math.fround(axis.z * axis.y), productXZ = Math.fround(axis.z * axis.x);
  const sineX = Math.fround(axis.x * sine), sineY = Math.fround(axis.y * sine), sineZ = Math.fround(axis.z * sine);
  const oneMinusCosine = Math.fround(1 - cosine);
  const squareX = Math.fround(axis.x * axis.x), squareY = Math.fround(axis.y * axis.y), squareZ = Math.fround(axis.z * axis.z);
  const { x, y, z } = vector;
  return {
    x: Math.fround(((squareX * oneMinusCosine + cosine) * x + (oneMinusCosine * productXY - sineZ) * y) + (oneMinusCosine * productXZ + sineY) * z),
    y: Math.fround(((squareY * oneMinusCosine + cosine) * y + (oneMinusCosine * productXY + sineZ) * x) + (oneMinusCosine * productYZ - sineX) * z),
    z: Math.fround(((oneMinusCosine * productYZ + sineX) * y + (oneMinusCosine * productXZ - sineY) * x) + (squareZ * oneMinusCosine + cosine) * z),
  };
}

function radiansToVectorRotationUnits(radians: number): number {
  return truncateToInt32((radians * VECTOR_ROTATION_CONSTANTS.unitsPerTurn.value) / VECTOR_ROTATION_CONSTANTS.radiansPerTurn.value) | 0;
}

export function vectorRotationUnits({ x, y, z }: Vector3): RotatorUnits {
  const horizontalLength = Math.sqrt(x * x + y * y);
  return { pitch: radiansToVectorRotationUnits(Math.atan2(z, horizontalLength)), yaw: radiansToVectorRotationUnits(Math.atan2(y, x)), roll: 0 };
}
