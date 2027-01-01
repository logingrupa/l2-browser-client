import { confirmedInterludeConstantRow } from "../referenceConstant";
import type { RotatorUnits } from "./rotator";
import type { Vector3 } from "./vector3";
import { truncateToInt32 } from "./x87IntegerConversion";

const vectorRotationQuantizationReport = "DB-10 environment-transition-sun-moon.json da75b320 claim audit C-rotator-quantization (0x1014d5d8 fmul 65535.0 then fdiv 2*pi, correcting the 32768/pi in claims[25])";
const coreConstant = (virtualAddress: string, byteOffset: number, bytesHex: string) =>
  `${vectorRotationQuantizationReport}; Core.dll 9462f87a constant ${virtualAddress} (file offset ${byteOffset}, bytes ${bytesHex})`;

const VECTOR_ROTATION_CONSTANTS = {
  unitsPerTurn: confirmedInterludeConstantRow("rotator.vector-rotation-units-per-turn", 65535,
    `${coreConstant("0x101d5e50", 876112, "00000000e0ffef40")}; FVector::Rotation 0x1014d5d8 and 0x1014d619 fmul after appAtan2`),
  radiansPerTurn: confirmedInterludeConstantRow("rotator.vector-rotation-radians-per-turn", 6.283185307179586,
    `${coreConstant("0x101cdf90", 843664, "182d4454fb211940")}; FVector::Rotation 0x1014d5de and 0x1014d622 fdiv before _ftol2`),
} as const;

type VectorComponents = readonly [x: number, y: number, z: number];

function radiansToRotationUnits(radians: number): number {
  const { unitsPerTurn, radiansPerTurn } = VECTOR_ROTATION_CONSTANTS;
  return truncateToInt32((radians * unitsPerTurn.value) / radiansPerTurn.value) | 0;
}

export function vectorRotation([x, y, z]: VectorComponents): RotatorUnits {
  const horizontalLength = Math.sqrt(x * x + y * y);
  return { pitch: radiansToRotationUnits(Math.atan2(z, horizontalLength)), yaw: radiansToRotationUnits(Math.atan2(y, x)), roll: 0 };
}

export function bearingRotation(from: Vector3, to: Vector3): RotatorUnits {
  return vectorRotation([Math.fround(to.x - from.x), Math.fround(to.y - from.y), Math.fround(to.z - from.z)]);
}
