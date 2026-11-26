import { confirmedInterludeConstantRow } from "../referenceConstant";

export interface Vector3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function addVectors(left: Vector3, right: Vector3): Vector3 {
  return { x: left.x + right.x, y: left.y + right.y, z: left.z + right.z };
}

export function subtractVectors(left: Vector3, right: Vector3): Vector3 {
  return { x: left.x - right.x, y: left.y - right.y, z: left.z - right.z };
}

export function scaleVector(vector: Vector3, scale: number): Vector3 {
  return { x: vector.x * scale, y: vector.y * scale, z: vector.z * scale };
}

export function dotProduct(left: Vector3, right: Vector3): number {
  return left.x * right.x + left.y * right.y + left.z * right.z;
}

export function crossProduct(left: Vector3, right: Vector3): Vector3 {
  return {
    x: left.y * right.z - left.z * right.y,
    y: left.z * right.x - left.x * right.z,
    z: left.x * right.y - left.y * right.x,
  };
}

export function vectorLength(vector: Vector3): number {
  return Math.hypot(vector.x, vector.y, vector.z);
}

export function normalizeVector(vector: Vector3): Vector3 {
  const length = vectorLength(vector);
  if (length === 0) throw new RangeError("Cannot normalize a zero-length vector.");
  return scaleVector(vector, 1 / length);
}

export function float32Vector(vector: Vector3): Vector3 {
  return { x: Math.fround(vector.x), y: Math.fround(vector.y), z: Math.fround(vector.z) };
}

export function float32Sum(left: Vector3, right: Vector3): Vector3 {
  return float32Vector(addVectors(left, right));
}

export function float32Difference(left: Vector3, right: Vector3): Vector3 {
  return float32Vector(subtractVectors(left, right));
}

export function float32Scaled(vector: Vector3, scale: number): Vector3 {
  return float32Vector(scaleVector(vector, scale));
}

export function float32VectorSize(vector: Vector3): number {
  return Math.fround(Math.sqrt(vector.x * vector.x + vector.y * vector.y + vector.z * vector.z));
}

const coreVectorHelpers = "RM-8 sprite-direction-rm8 vector-helpers.json 8622fd15 with Ghidra core-0x1014e070.c c74391120 and core-0x1010cb20.c cf1bd289";

export const VECTOR_NORMAL_CONSTANTS = {
  minimumSquaredLength: confirmedInterludeConstantRow("vector.normal-minimum-squared-length", 1e-8,
    `DB-10 environment-transition-db10/celestial/celestial-part.json: Core.dll 9462f87a constant 0x101cdf50 (file offset 843600, bytes 3a8c30e28e79453e); ${coreVectorHelpers}: FVector::Normalize 0x1010cb44 and FVector::SafeNormal 0x1014e094 fcom the float32 squared length against it`),
} as const;

function float32SquaredLength({ x, y, z }: Vector3): number {
  return Math.fround((x * x + y * y) + z * z);
}

function float32ScaledByInverse(vector: Vector3, inverse: number): Vector3 {
  return { x: Math.fround(inverse * vector.x), y: Math.fround(inverse * vector.y), z: Math.fround(inverse * vector.z) };
}

export function float32SafeNormal(vector: Vector3): Vector3 {
  const squaredLength = float32SquaredLength(vector);
  if (squaredLength < VECTOR_NORMAL_CONSTANTS.minimumSquaredLength.value) return { x: 0, y: 0, z: 0 };
  return float32ScaledByInverse(vector, Math.fround(1 / Math.fround(Math.sqrt(squaredLength))));
}

export function float32NormalizeVector(vector: Vector3): Vector3 {
  const squaredLength = float32SquaredLength(vector);
  if (!(squaredLength >= VECTOR_NORMAL_CONSTANTS.minimumSquaredLength.value)) return vector;
  return float32ScaledByInverse(vector, Math.fround(1 / Math.sqrt(squaredLength)));
}
