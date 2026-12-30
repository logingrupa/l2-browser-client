import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";

export function stubNativeSliceWorldSection(overrides: Partial<Record<keyof NativeSection, unknown>> = {}): NativeSection {
  return { tileMovers: null, spawnCandidate: Vector3.Zero(), inspection: () => ({ materialFailure: null }), dispose: () => {}, ...overrides } as unknown as NativeSection;
}
