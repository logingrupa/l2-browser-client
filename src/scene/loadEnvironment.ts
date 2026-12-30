import type { Scene } from "@babylonjs/core/scene";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import "./registerSceneShaders";
import { buildPresentationScene } from "./buildPresentationScene";
import { nativeSandboxPresentation } from "./presentationConfiguration";
import { nativeSliceDocumentTitle } from "./documentTitles";
import { startNativeSandboxRuntime } from "../runtime/startNativeSandboxRuntime";
import { nativeSandboxConfiguration } from "../runtime/nativeSandboxConfiguration";

export function loadEnvironment(engine: AbstractEngine): Scene {
  const { scene, camera } = buildPresentationScene(engine, nativeSandboxPresentation);
  try {
    document.title = nativeSliceDocumentTitle;
    startNativeSandboxRuntime(scene, camera, nativeSandboxConfiguration);
    return scene;
  } catch (error: unknown) {
    scene.dispose();
    throw error;
  }
}
