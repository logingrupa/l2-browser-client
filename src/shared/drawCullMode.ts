export type DrawCullMode = "clockwise" | "counter-clockwise" | "none";

export type SceneCullMode = Exclude<DrawCullMode, "none">;
