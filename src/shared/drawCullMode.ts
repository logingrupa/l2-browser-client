export type DrawCullMode = "clockwise" | "counter-clockwise" | "none";

export type SceneCullMode = Exclude<DrawCullMode, "none">;

export function passCullMode(incoming: DrawCullMode, passTwoSided: boolean): DrawCullMode {
  return passTwoSided ? "none" : incoming;
}
