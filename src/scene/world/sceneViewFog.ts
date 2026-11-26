import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { FOG_CONSTANTS } from "../../materials/ue2/model/constants/fogConstants";
import { environmentFogPresetRange, environmentFogPresetSlot, fogInfoRangeSlot, type ClippingRangeSettings, type FogState } from "../../materials/ue2/model/fog";
import { createSceneScopedContext } from "../sceneScopedContext";
import { createCameraEnvironmentEvaluator, type CameraEnvironment, type CameraEnvironmentFrameSources, type ViewFogSettings } from "./cameraEnvironment";
import { createCameraFogTransition, type CameraFogTransitionInspection } from "./cameraFogTransition";
import type { FogReferencePawn } from "./fogReferencePawn";
import { collisionCellContextFor } from "./movement/collisionCellContext";
import { levelScopeTileIds, type CollisionLevelScope } from "./movement/core/collisionWorld";
import { buildViewFogScene, viewFogTileViewAt, type ViewClearColour, type ViewFogListedActor, type ViewFogScene, type ViewFogTileRegistration } from "./viewFogScene";
import { createViewLevelOwnership, type ViewLevelInspection } from "./viewLevelOwnership";
import { createViewPhysicsVolumeSelection, selectViewPhysicsVolume, type ViewPhysicsVolume } from "./viewPhysicsVolumes";
import type { MutableDistanceFogTuple } from "./viewVolumeFog";
import type { RunningWorldTimeOfDay } from "./worldTimeOfDay";
import { writeWorldPositionAsSource, type MutableSourcePosition } from "../../world/sourceFrame";

export interface ViewFogNativeSettings extends ClippingRangeSettings {
  readonly entryMapMode: number;
  readonly viewportFogFlag: boolean;
}

interface ViewVolumeFogInspection {
  readonly selected: { readonly tileId: string; readonly exportIndex: number | "spawned-default"; readonly object: string | null; readonly priority: number } | null;
  readonly route: CameraEnvironment["route"];
  readonly timer: number;
  readonly ratio: number;
  readonly previous: string | null;
  readonly old: MutableDistanceFogTuple;
  readonly cached: MutableDistanceFogTuple;
}

export interface SceneViewFogInspection {
  readonly viewTileId: string | null;
  readonly registeredTileIds: readonly string[];
  readonly levels: ViewLevelInspection;
  readonly fogInfoOrder: readonly ViewFogListedActor[];
  readonly settings: ViewFogSettings;
  readonly fogRevision: number;
  readonly cameraEnvironment: CameraEnvironment;
  readonly fogTransition: CameraFogTransitionInspection;
  readonly volume: ViewVolumeFogInspection;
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
const spawnedDefaultName = "spawned-default";
const sceneViewFogContexts = createSceneScopedContext<SceneViewFog>("scene view fog");

const volumeIdentity = (volume: ViewPhysicsVolume) => ({ tileId: volume.tileId, exportIndex: volume.exportIndex, object: volume.object, priority: volume.priority });
const volumeName = (volume: ViewPhysicsVolume) => volume.object ?? `${volume.tileId}.${spawnedDefaultName}`;

function inspectionCopy(environment: CameraEnvironment): CameraEnvironment {
  const retained = environment.retainedFogInfos;
  return { ...environment, gaps: [...environment.gaps], rootVolume: structuredClone(environment.rootVolume),
    retainedFogInfos: retained.status === "listed" ? { ...retained, fogInfos: retained.fogInfos.map(entry => ({ ...entry })) } : retained };
}

export function createSceneViewFog(scene: Scene, timeOfDay: RunningWorldTimeOfDay, referencePawn: FogReferencePawn,
  nativeSettings: ViewFogNativeSettings = nativeViewFogSettings): SceneViewFog {
  const preset = environmentFogPresetRange(timeOfDay.fogRanges, environmentFogPresetSlot(nativeSettings.terrainClipRange, nativeSettings.keepMinFrameRate));
  const settings: ViewFogSettings = { preset, fogInfoRangeSlot: fogInfoRangeSlot(nativeSettings), entryMapMode: nativeSettings.entryMapMode,
    viewportFogFlag: nativeSettings.viewportFogFlag, waterVolumeFog: timeOfDay.waterVolumeFog };
  const transition = createCameraFogTransition(preset, timeOfDay.fogSpeedSeconds);
  const evaluator = createCameraEnvironmentEvaluator(transition, settings), { volumeHistory } = evaluator;
  const collisionContext = collisionCellContextFor(scene);
  const tiles: ViewFogTileRegistration[] = [];
  const fogListeners = new Set<(fog: FogState) => void>(), clearListeners = new Set<(clearColour: ViewClearColour) => void>();
  const levels = createViewLevelOwnership();
  let viewScene: ViewFogScene = buildViewFogScene(tiles), frameObserver: Observer<Scene> | null = null, fogRevision = 0, disposed = false;
  const referencePawnSourcePosition: MutableSourcePosition = { x: 0, y: 0, z: 0 }, cameraSourcePosition: MutableSourcePosition = { x: 0, y: 0, z: 0 };
  const frameSources: MutableFrameSources = { hour: 0, referencePawnSourcePosition: null, hazeColour: () => timeOfDay.hazeColour(), deltaSeconds: 0,
    rootVolume: createViewPhysicsVolumeSelection(), levels };
  const cameraQueryPoint = (): MutableSourcePosition | null => {
    const camera = scene.activeCamera;
    if (!camera) return null;
    writeWorldPositionAsSource(camera.globalPosition, cameraSourcePosition);
    cameraSourcePosition.x = Math.fround(cameraSourcePosition.x);
    cameraSourcePosition.y = Math.fround(cameraSourcePosition.y);
    cameraSourcePosition.z = Math.fround(cameraSourcePosition.z);
    return cameraSourcePosition;
  };
  let readyScope: CollisionLevelScope | null = null, readyScopeTileIds: ReadonlySet<string> = new Set();
  const readyTileIds = (): ReadonlySet<string> => {
    const scope = collisionContext?.world.levelScope() ?? null;
    if (scope === null) return viewScene.registeredTileIdSet;
    if (scope !== readyScope) { readyScope = scope; readyScopeTileIds = levelScopeTileIds(scope); }
    return readyScopeTileIds;
  };
  const rebuildViewScene = () => {
    viewScene = buildViewFogScene(tiles);
    levels.seed(viewScene.viewTileId);
  };
  const volumeInspection = (): ViewVolumeFogInspection => {
    const selected = evaluator.environment.rootVolume, previous = volumeHistory.previous;
    return { selected: selected === null ? null : volumeIdentity(selected), route: evaluator.environment.route, timer: volumeHistory.timer, ratio: volumeHistory.ratio,
      previous: previous === null ? null : volumeName(previous), old: structuredClone(volumeHistory.old), cached: structuredClone(volumeHistory.cached) };
  };
  const viewFog: SceneViewFog = {
    registerTile(tile) {
      if (disposed) throw new Error("The scene view fog is disposed.");
      tiles.push(tile);
      rebuildViewScene();
      frameObserver ??= scene.onBeforeRenderObservable.add(() => viewFog.advance(Math.fround(scene.getEngine().getDeltaTime() / millisecondsPerSecond)));
      let registered = true;
      return () => {
        if (!registered) return;
        registered = false;
        tiles.splice(tiles.indexOf(tile), 1);
        rebuildViewScene();
        if (tiles.length === 0 && frameObserver !== null) { scene.onBeforeRenderObservable.remove(frameObserver); frameObserver = null; }
      };
    },
    advance(deltaSeconds) {
      const environment = evaluator.environment, priorFog = environment.fog, priorClear = environment.clearColour;
      const pawn = referencePawn.position();
      const pawnSource = pawn === null ? null : writeWorldPositionAsSource(pawn, referencePawnSourcePosition), camera = cameraQueryPoint();
      frameSources.referencePawnSourcePosition = pawnSource;
      frameSources.hour = timeOfDay.manager.hour();
      frameSources.deltaSeconds = deltaSeconds;
      levels.advance(camera, pawnSource, viewScene.registeredTileIdSet, readyTileIds());
      const rootView = viewFogTileViewAt(viewScene, levels.controllerLevelTileId);
      selectViewPhysicsVolume(rootView?.physicsVolumes ?? null, collisionContext, camera, frameSources.rootVolume);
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
    inspection: () => ({ viewTileId: viewScene.viewTileId, registeredTileIds: viewScene.registeredTileIds, levels: levels.inspection(),
      fogInfoOrder: viewScene.fogInfoListFor(levels.controllerLevelTileId).listOrder, settings, fogRevision,
      cameraEnvironment: inspectionCopy(evaluator.environment), fogTransition: transition.inspection(), volume: volumeInspection() }),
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
