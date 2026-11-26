import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { FOG_CONSTANTS } from "../../materials/ue2/model/constants/fogConstants";
import { environmentFogPresetRange, environmentFogPresetSlot, fogInfoRangeSlot, type ClippingRangeSettings, type FogState } from "../../materials/ue2/model/fog";
import { createSceneScopedContext } from "../sceneScopedContext";
import { createCameraEnvironmentEvaluator, type CameraEnvironment, type CameraEnvironmentFrameSources, type ViewFogSettings } from "./cameraEnvironment";
import { createCameraFogTransition, type CameraFogTransitionInspection } from "./cameraFogTransition";
import type { FogReferencePawn } from "./fogReferencePawn";
import { buildViewFogScene, type ViewClearColour, type ViewFogListedActor, type ViewFogScene, type ViewFogTileRegistration } from "./viewFogScene";
import type { RunningWorldTimeOfDay } from "./worldTimeOfDay";
import { writeWorldPositionAsSource, type MutableSourcePosition } from "../../world/sourceFrame";

export interface ViewFogNativeSettings extends ClippingRangeSettings {
  readonly entryMapMode: number;
  readonly viewportFogFlag: boolean;
}

export interface SceneViewFogInspection {
  readonly viewTileId: string | null;
  readonly registeredTileIds: readonly string[];
  readonly fogInfoOrder: readonly ViewFogListedActor[];
  readonly settings: ViewFogSettings;
  readonly fogRevision: number;
  readonly cameraEnvironment: CameraEnvironment;
  readonly fogTransition: CameraFogTransitionInspection;
}

export interface SceneViewFog {
  registerTile(tile: ViewFogTileRegistration): () => void;
  advance(deltaSeconds: number): void;
  environment(): CameraEnvironment;
  observeFog(listener: (fog: FogState) => void): () => void;
  observeClearColour(listener: (clearColour: ViewClearColour) => void): () => void;
  inspection(): SceneViewFogInspection;
  dispose(): void;
}

export const nativeViewFogSettings: ViewFogNativeSettings = {
  terrainClipRange: FOG_CONSTANTS.terrainClipRange.runtimeDefault, keepMinFrameRate: FOG_CONSTANTS.keepMinFrameRate.runtimeDefault, netLogin: FOG_CONSTANTS.netLogin.runtimeDefault,
  entryMapMode: FOG_CONSTANTS.entryMapMode.runtimeDefault, viewportFogFlag: FOG_CONSTANTS.viewportActorEnableFlag.runtimeDefault,
};

interface MutableFrameSources extends CameraEnvironmentFrameSources {
  hour: number;
  referencePawnSourcePosition: MutableSourcePosition | null;
  deltaSeconds: number;
}

const millisecondsPerSecond = 1000;
const sceneViewFogContexts = createSceneScopedContext<SceneViewFog>("scene view fog");

function inspectionCopy(environment: CameraEnvironment): CameraEnvironment {
  const retained = environment.retainedFogInfos;
  return { ...environment, gaps: [...environment.gaps],
    retainedFogInfos: retained.status === "listed" ? { ...retained, fogInfos: retained.fogInfos.map(entry => ({ ...entry })) } : retained };
}

export function createSceneViewFog(scene: Scene, timeOfDay: RunningWorldTimeOfDay, referencePawn: FogReferencePawn,
  nativeSettings: ViewFogNativeSettings = nativeViewFogSettings): SceneViewFog {
  const preset = environmentFogPresetRange(timeOfDay.fogRanges, environmentFogPresetSlot(nativeSettings.terrainClipRange, nativeSettings.keepMinFrameRate));
  const settings: ViewFogSettings = { preset, fogInfoRangeSlot: fogInfoRangeSlot(nativeSettings), entryMapMode: nativeSettings.entryMapMode,
    viewportFogFlag: nativeSettings.viewportFogFlag };
  const transition = createCameraFogTransition(preset, timeOfDay.fogSpeedSeconds);
  const evaluator = createCameraEnvironmentEvaluator(transition, settings);
  const tiles: ViewFogTileRegistration[] = [];
  const fogListeners = new Set<(fog: FogState) => void>(), clearListeners = new Set<(clearColour: ViewClearColour) => void>();
  let viewScene: ViewFogScene = buildViewFogScene(tiles), frameObserver: Observer<Scene> | null = null, fogRevision = 0, disposed = false;
  const referencePawnSourcePosition: MutableSourcePosition = { x: 0, y: 0, z: 0 };
  const frameSources: MutableFrameSources = { hour: 0, referencePawnSourcePosition: null, hazeColour: () => timeOfDay.hazeColour(), deltaSeconds: 0 };
  const viewFog: SceneViewFog = {
    registerTile(tile) {
      if (disposed) throw new Error("The scene view fog is disposed.");
      tiles.push(tile);
      viewScene = buildViewFogScene(tiles);
      frameObserver ??= scene.onBeforeRenderObservable.add(() => viewFog.advance(Math.fround(scene.getEngine().getDeltaTime() / millisecondsPerSecond)));
      let registered = true;
      return () => {
        if (!registered) return;
        registered = false;
        tiles.splice(tiles.indexOf(tile), 1);
        viewScene = buildViewFogScene(tiles);
        if (tiles.length === 0 && frameObserver !== null) { scene.onBeforeRenderObservable.remove(frameObserver); frameObserver = null; }
      };
    },
    advance(deltaSeconds) {
      const environment = evaluator.environment, priorFog = environment.fog, priorClear = environment.clearColour;
      const pawn = referencePawn.position();
      frameSources.referencePawnSourcePosition = pawn === null ? null : writeWorldPositionAsSource(pawn, referencePawnSourcePosition);
      frameSources.hour = timeOfDay.manager.hour();
      frameSources.deltaSeconds = deltaSeconds;
      evaluator.advance(viewScene, frameSources);
      if (environment.fog !== priorFog) { fogRevision += 1; for (const listener of fogListeners) listener(environment.fog); }
      if (environment.clearColour !== priorClear) for (const listener of clearListeners) listener(environment.clearColour);
    },
    environment: () => evaluator.environment,
    observeFog(listener) {
      fogListeners.add(listener);
      listener(evaluator.environment.fog);
      return () => { fogListeners.delete(listener); };
    },
    observeClearColour(listener) {
      clearListeners.add(listener);
      listener(evaluator.environment.clearColour);
      return () => { clearListeners.delete(listener); };
    },
    inspection: () => ({ viewTileId: viewScene.viewTileId, registeredTileIds: viewScene.registeredTileIds, fogInfoOrder: viewScene.listOrder, settings, fogRevision,
      cameraEnvironment: inspectionCopy(evaluator.environment), fogTransition: transition.inspection() }),
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frameObserver !== null) scene.onBeforeRenderObservable.remove(frameObserver);
      frameObserver = null;
      tiles.length = 0;
      fogListeners.clear();
      clearListeners.clear();
    },
  };
  return viewFog;
}

export function provideSceneViewFog(scene: Scene, viewFog: SceneViewFog): () => void {
  const withdraw = sceneViewFogContexts.provide(scene, viewFog);
  return () => { withdraw(); viewFog.dispose(); };
}

export function sceneViewFogFor(scene: Scene): SceneViewFog | null {
  return sceneViewFogContexts.contextFor(scene);
}
