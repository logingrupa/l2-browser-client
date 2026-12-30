export interface SceneStartupProgress {
  stage: "world" | "assets" | "graphics" | "enter";
  detail: string;
  measurement?: { completed: number; total: number; label: string };
}
