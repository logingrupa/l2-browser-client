import type { NativeMaterial } from "../../../materials/ue2/babylon/material";
import type { SceneCullMode } from "../../../shared/drawCullMode";

export interface StaticMeshDrawCullMaterials {
  appliedSceneCull(): SceneCullMode;
  bind(nativeMaterial: NativeMaterial, inheritsNoCulling: boolean): void;
  followSceneCull(sceneCull: SceneCullMode | null): void;
  clear(): void;
}

export function createStaticMeshDrawCullMaterials(): StaticMeshDrawCullMaterials {
  const sceneCulledMaterials = new Set<NativeMaterial>();
  let appliedSceneCull: SceneCullMode = "clockwise";
  return {
    appliedSceneCull: () => appliedSceneCull,
    bind(nativeMaterial, inheritsNoCulling) {
      if (inheritsNoCulling) { nativeMaterial.setDrawCull("none"); return; }
      if (nativeMaterial.inspect().blend?.twoSided !== false) return;
      sceneCulledMaterials.add(nativeMaterial);
      nativeMaterial.setDrawCull(appliedSceneCull);
    },
    followSceneCull(sceneCull) {
      if (sceneCull === null || sceneCull === appliedSceneCull) return;
      appliedSceneCull = sceneCull;
      for (const nativeMaterial of sceneCulledMaterials) nativeMaterial.setDrawCull(sceneCull);
    },
    clear: () => sceneCulledMaterials.clear(),
  };
}
