import { expect } from "vitest";

export const float32Bits = (value: number) => new Uint32Array(new Float32Array([value]).buffer)[0];

export function expectSameFloat32(actual: number, expected: number, label: string): void {
  expect(Math.fround(actual), `${label} is a float32`).toBe(actual);
  expect(float32Bits(actual), label).toBe(float32Bits(expected));
}
