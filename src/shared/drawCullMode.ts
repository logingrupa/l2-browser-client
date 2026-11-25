export type DrawCullMode = "clockwise" | "counter-clockwise" | "none";

export type SceneCullMode = Exclude<DrawCullMode, "none">;

export function passCullMode(incoming: DrawCullMode, passTwoSided: boolean): DrawCullMode {
  return passTwoSided ? "none" : incoming;
}

export function passWithoutCullingAfter(savedWithoutCulling: boolean, passTwoSided: boolean): boolean {
  return savedWithoutCulling || passTwoSided;
}

export function drawListPassesWithoutCulling(listStartsWithoutCulling: boolean, passTwoSidedInDrawOrder: readonly boolean[]): boolean[] {
  let savedWithoutCulling = listStartsWithoutCulling;
  return passTwoSidedInDrawOrder.map(passTwoSided => {
    savedWithoutCulling = passWithoutCullingAfter(savedWithoutCulling, passTwoSided);
    return savedWithoutCulling;
  });
}
