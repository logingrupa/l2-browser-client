import { describe, expect, it } from "vitest";
import { float32NormalizeVector, float32SafeNormal, VECTOR_NORMAL_CONSTANTS } from "../../src/shared/math/vector3";

const tinyVector = { x: 0.00005, y: 0, z: 0 };
const roundingSensitiveVector = { x: Math.fround(1.462), y: Math.fround(0.234), z: 0.5 };

describe("Core FVector::SafeNormal 0x1014e070 and FVector::Normalize 0x1010cb20", () => {
  it("reads the 1e-8 squared-length threshold from Core 0x101cdf50", () => {
    expect(VECTOR_NORMAL_CONSTANTS.minimumSquaredLength.value).toBe(1e-8);
  });

  it("gives SafeNormal zero and keeps the Normalize input below the threshold", () => {
    expect(float32SafeNormal(tinyVector)).toEqual({ x: 0, y: 0, z: 0 });
    expect(float32NormalizeVector(tinyVector)).toBe(tinyVector);
  });

  it("rounds the square root to binary32 before the reciprocal only in SafeNormal", () => {
    const squaredLength = Math.fround(roundingSensitiveVector.x * roundingSensitiveVector.x + roundingSensitiveVector.y * roundingSensitiveVector.y + 0.25);
    const safeInverse = Math.fround(1 / Math.fround(Math.sqrt(squaredLength)));
    const normalizeInverse = Math.fround(1 / Math.sqrt(squaredLength));
    expect(safeInverse).not.toBe(normalizeInverse);
    expect(float32SafeNormal(roundingSensitiveVector)).toEqual({ x: Math.fround(safeInverse * roundingSensitiveVector.x),
      y: Math.fround(safeInverse * roundingSensitiveVector.y), z: Math.fround(safeInverse * 0.5) });
    expect(float32NormalizeVector(roundingSensitiveVector)).toEqual({ x: Math.fround(normalizeInverse * roundingSensitiveVector.x),
      y: Math.fround(normalizeInverse * roundingSensitiveVector.y), z: Math.fround(normalizeInverse * 0.5) });
  });
});
