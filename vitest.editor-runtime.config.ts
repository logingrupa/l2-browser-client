import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: [
  "tests/editor/authoredEnvironmentRouting.test.ts",
  "tests/editor/authoredNativeSection.test.ts",
  "tests/editor/authoredNativeSliceRuntime.test.ts",
  "tests/editor/authoredNativeWorldSourceCollision.test.ts",
  "tests/editor/editorAuthoredMaterials.test.ts",
  "tests/editor/environmentLoading.test.ts",
  "tests/editor/nativeParityScript.test.ts",
] } });
