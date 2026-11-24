import type { DrawCullMode, SceneCullMode } from "../../../../shared/drawCullMode";
import { confirmedInterludeConstantRow } from "../../../../shared/referenceConstant";
import { mirroredDeterminant, nativeMatrixDeterminant, type NativeSceneMatrices } from "./nativeViewFrustum";

const rm31Evidence = (evidence: string) =>
  `RM-31 bsp-cull-and-colormod.json 7dbad8c7, manifest 10447915, claim audit verified-bsp-cull-and-colormod.md; Engine.dll 4dd2f63c ${evidence}`;

export const BSP_DRAW_CULL_CONSTANTS = {
  sectionPolyFlagsMask: confirmedInterludeConstantRow("bsp.section-poly-flags-mask", 0x02400100,
    rm31Evidence("UModel::BuildRenderData 0x105ee911..0x105ee91d stores surf.PolyFlags & 0x2400100 (and ecx at 0x105ee914) as the render section flags")),
  drawCullNoneFlags: confirmedInterludeConstantRow("bsp.draw-cull-none-flags", 0x04000100,
    rm31Evidence("FBspDrawList::Render 0x1066acb3..0x1066acca tests [section+0x24] against 0x4000100 (0x1066acb6) and calls SetCullMode(CM_None), as FBspStencilDrawList 0x10669339 does")),
} as const;

export function sceneCullModeOfDeterminant(determinant: number): SceneCullMode {
  return mirroredDeterminant(determinant) ? "counter-clockwise" : "clockwise";
}

export function sceneCullModeOfScene(scene: NativeSceneMatrices): SceneCullMode {
  return sceneCullModeOfDeterminant(nativeMatrixDeterminant(scene.worldToScreen));
}

export function sectionPolyFlagsOfSurface(surfaceFlags: number): number {
  return (surfaceFlags & BSP_DRAW_CULL_CONSTANTS.sectionPolyFlagsMask.runtimeDefault) >>> 0;
}

export function sectionDrawsWithoutCulling(sectionPolyFlags: number): boolean {
  return (sectionPolyFlags & BSP_DRAW_CULL_CONSTANTS.drawCullNoneFlags.runtimeDefault) !== 0;
}

export function sectionCullMode(sceneCull: SceneCullMode, sectionPolyFlags: number): DrawCullMode {
  return sectionDrawsWithoutCulling(sectionPolyFlags) ? "none" : sceneCull;
}

export function passCullMode(incoming: DrawCullMode, passTwoSided: boolean): DrawCullMode {
  return passTwoSided ? "none" : incoming;
}

export function bspDrawCullMode(sceneCull: SceneCullMode, sectionPolyFlags: number, passTwoSided: boolean): DrawCullMode {
  return passCullMode(sectionCullMode(sceneCull, sectionPolyFlags), passTwoSided);
}
