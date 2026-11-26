import type { Scene } from "@babylonjs/core/scene";
import { drawNativeSessionSeed } from "../../../assets/native/nativeSessionSeed";
import { createRandomStream, deriveStreamSeed } from "../../../shared/random";
import { createTexModifierStates, type TexModifierStates } from "../model/texModifierStates";

const texModifierStatesByScene = new WeakMap<Scene, TexModifierStates>();

export function sceneTexModifierStates(scene: Scene): TexModifierStates {
  const existing = texModifierStatesByScene.get(scene);
  if (existing !== undefined) return existing;
  const created = createTexModifierStates(createRandomStream(deriveStreamSeed(drawNativeSessionSeed(), "tex-jitter", [])));
  texModifierStatesByScene.set(scene, created);
  return created;
}
