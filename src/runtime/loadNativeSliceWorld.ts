import type { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { NativeSection } from "../scene/world/nativeWorldGeometry";
import type { NativeMovers } from "../scene/world/loadNativeTileMovers";
import { createNativeFlamePresentation, type NativeFlamePresentation } from "../scene/world/nativeFlamePresentation";
import { nativeFlameBrowserToNative } from "../scene/world/nativeFlameBillboards";
import { createNativeFlameReplayClock } from "../scene/world/nativeFlameReplayClock";
import type { NativeFlameReplayTime } from "../scene/world/nativeFlameMaterials";
import type { SceneStartupProgress } from "../scene/sceneStartupProgress";
import { createNativeSkyPresentation, type NativeSkyPresentation } from "../scene/world/nativeSkyPresentation";
import { loadWorldTimeOfDay, provideWorldTimeOfDay, enterWorldTimeOfDay, type WorldTimeOfDay } from "../scene/world/worldTimeOfDay";
import { createSceneViewFog, provideSceneViewFog, type SceneViewFog } from "../scene/world/sceneViewFog";
import { provideSceneLevelClock, sceneLevelClockFor } from "../scene/world/sceneLevelClock";
import { createSceneSkinnedActorLighting, provideSceneSkinnedActorLighting } from "../scene/world/lighting/sceneSkinnedActorLighting";
import { fogReferencePawnFor } from "../scene/world/fogReferencePawn";
import type { WorldEntry } from "../world/worldTypes";
import { noStaticPlacementIds } from "../scene/world/nativeTileStaticPlacements";
import type { NativeSliceWorldSource, NativeSliceWorldSourceResult } from "./nativeSliceWorldSource";
import type { NativeSliceSettings } from "./createNativeSliceRuntime";
import { failureText } from "./settledTasks";

export type NativeFlameReplayClock = ReturnType<typeof createNativeFlameReplayClock>;

const millisecondsPerSecond = 1000;
const readPerformanceSeconds = () => performance.now() / millisecondsPerSecond;
const noWorldSectionCollisionCells = () => Promise.reject(new Error("No native world section is loaded, so no tile collision is resident."));

export class NativeSliceFlames {
  presentation: NativeFlamePresentation | undefined;
  failure: string | undefined;
  gap: string | null = null;
  clock: NativeFlameReplayClock | undefined;
  loadedSectionListsNoFlamePlacements = false;
  private releaseToStaticMesh: (() => void) | undefined;

  constructor(private readonly camera: ArcRotateCamera) {}

  setReleaseToStaticMesh(release: (() => void) | undefined): void {
    this.releaseToStaticMesh = release;
  }

  dispose(): void {
    this.presentation?.dispose();
    this.presentation = undefined;
  }

  update(time: NativeFlameReplayTime): void {
    if (!this.presentation) return;
    this.presentation.update(time, this.cameraPositionAsBillboardTarget());
    const state = this.presentation.inspect();
    if (state.status === "failed" || state.status === "aborted") throw new Error(state.failure ?? "Native flame preview ended unexpectedly.");
  }

  fail(error: unknown): void {
    this.dispose();
    this.releaseToStaticMesh?.();
    this.failure = error instanceof Error ? error.message : "Native flame preview update failed.";
  }

  private cameraPositionAsBillboardTarget() {
    this.camera.getViewMatrix(true);
    const position = this.camera.globalPosition;
    return nativeFlameBrowserToNative([position.x, position.y, position.z]);
  }
}

export interface NativeSliceWorld {
  section: NativeSection | null;
  movers: NativeMovers | null;
  origin: Vector3;
  worldFailure: string | undefined;
  flames: NativeSliceFlames;
  timeOfDay: WorldTimeOfDay;
  viewFog: SceneViewFog | null;
  sky: NativeSkyPresentation | null;
  skyFailure: string | null;
  loadCollisionCells: NativeSliceWorldSourceResult["loadCollisionCells"];
  staticPlacementIdOf: NativeSliceWorldSourceResult["staticPlacementIdOf"];
  release: () => void;
}

export interface NativeSliceWorldOptions {
  requireWorld: boolean;
  worldEntry: WorldEntry;
  onProgress?: (progress: SceneStartupProgress) => void;
  validateLifetime: () => void;
}

async function prepareFlames(scene: Scene, section: NativeSection, settings: NativeSliceSettings, flames: NativeSliceFlames,
  signal: AbortSignal, options: NativeSliceWorldOptions): Promise<void> {
  try {
    flames.clock = createNativeFlameReplayClock({ textureSeconds: settings.flameTextureSeconds ?? 0,
      fadeSeconds: settings.flameFadeSeconds ?? 0, textureRate: settings.flameTextureRate ?? 1, fadeRate: settings.flameFadeRate ?? 1 });
    flames.presentation = await createNativeFlamePresentation(scene, section, signal);
    options.validateLifetime();
    const prepared = flames.presentation.inspect();
    if (prepared.status === "failed" || prepared.status === "aborted") throw new Error(prepared.failure ?? "Native flame preview failed to prepare.");
    if (prepared.status === "not-present") {
      flames.loadedSectionListsNoFlamePlacements = true;
      section.tileFlames?.releaseToStaticMeshMaterials();
      flames.dispose();
      flames.clock = undefined;
    } else if (prepared.status === "gap") {
      flames.gap = prepared.gap;
      section.tileFlames?.releaseToStaticMeshMaterials();
      flames.dispose();
      flames.clock = undefined;
    } else {
      flames.update(flames.clock.advance(0, false));
    }
  } catch (error) {
    section.tileFlames?.releaseToStaticMeshMaterials();
    flames.dispose();
    options.validateLifetime();
    if (options.requireWorld) throw error;
    flames.failure = failureText(error, "Native flame preview could not be verified.");
  }
}

export async function loadNativeSliceWorld(scene: Scene, camera: ArcRotateCamera, settings: NativeSliceSettings,
  worldSource: NativeSliceWorldSource, signal: AbortSignal, options: NativeSliceWorldOptions): Promise<NativeSliceWorld> {
  const releases: (() => void)[] = [];
  const release = () => { for (const releaseBoundary of releases.reverse()) releaseBoundary(); releases.length = 0; };
  const flames = new NativeSliceFlames(camera);
  const worldLifetime = new AbortController(), flameLifetime = new AbortController();
  const abortFlamesBeforeWorld = () => { flameLifetime.abort(); flames.dispose(); worldLifetime.abort(); };
  signal.addEventListener("abort", abortFlamesBeforeWorld, { once: true });
  const worldDisposeObserver = scene.onDisposeObservable.addOnce(abortFlamesBeforeWorld);
  releases.push(() => {
    signal.removeEventListener("abort", abortFlamesBeforeWorld); scene.onDisposeObservable.remove(worldDisposeObserver); abortFlamesBeforeWorld();
  });
  let section: NativeSection | null = null, movers: NativeMovers | null = null;
  let origin = settings.origin, worldFailure: string | undefined;
  let releaseWorldSource: (() => void) | undefined;
  let loadCollisionCells: NativeSliceWorldSourceResult["loadCollisionCells"] = noWorldSectionCollisionCells;
  let staticPlacementIdOf: NativeSliceWorldSourceResult["staticPlacementIdOf"] = noStaticPlacementIds;
  try {
    const timeOfDay = await loadWorldTimeOfDay(scene, worldLifetime.signal, readPerformanceSeconds);
    if (timeOfDay.status === "running") releases.push(() => timeOfDay.dispose());
    releases.push(provideWorldTimeOfDay(scene, timeOfDay));
    releases.push(provideSceneLevelClock(scene));
    const levelClock = sceneLevelClockFor(scene)!;
    if (timeOfDay.status === "running") {
      releases.push(provideSceneSkinnedActorLighting(scene, createSceneSkinnedActorLighting(timeOfDay, levelClock, readPerformanceSeconds)));
    }
    enterWorldTimeOfDay(timeOfDay, options.worldEntry);
    const viewFog = timeOfDay.status === "running" ? createSceneViewFog(scene, timeOfDay, fogReferencePawnFor(scene)) : null;
    if (viewFog !== null) releases.push(provideSceneViewFog(scene, viewFog));
    options.validateLifetime();
    try {
      options.onProgress?.({ stage: "assets", detail: "Preparing native terrain and scenery…" });
      const sourced = await worldSource(scene, camera, worldLifetime.signal);
      releaseWorldSource = sourced.release;
      releases.push(() => releaseWorldSource?.());
      section = sourced.section;
      if (!section && options.requireWorld) throw new Error("The native world section is unavailable. Reload to try again.");
      if (section) {
        releases.push(() => section?.dispose());
        loadCollisionCells = sourced.loadCollisionCells;
        staticPlacementIdOf = sourced.staticPlacementIdOf;
        options.validateLifetime();
        movers = section.tileMovers ?? null;
        if (options.requireWorld && section.inspection().materialFailure) throw new Error(`Native terrain materials failed: ${section.inspection().materialFailure}`);
        if (!section.spawnCandidate) throw new Error("The staged native section has no source-derived surface candidate.");
        origin = section.spawnCandidate.add(settings.origin);
        if (settings.flamePreviewEnabled !== false) {
          flames.setReleaseToStaticMesh(() => section?.tileFlames?.releaseToStaticMeshMaterials());
          releases.push(() => flames.dispose());
          await prepareFlames(scene, section, settings, flames, flameLifetime.signal, options);
        } else {
          section.tileFlames?.releaseToStaticMeshMaterials();
        }
      }
    } catch (error) {
      flameLifetime.abort();
      flames.dispose();
      movers = null;
      section?.dispose(); section = null; origin = settings.origin; loadCollisionCells = noWorldSectionCollisionCells;
      staticPlacementIdOf = noStaticPlacementIds;
      releaseWorldSource?.(); releaseWorldSource = undefined;
      options.validateLifetime();
      if (options.requireWorld) throw error;
      worldFailure = failureText(error, "Native world could not be verified.");
    }
    options.validateLifetime();
    let sky: NativeSkyPresentation | null = null, skyFailure: string | null = null;
    if (section) {
      try {
        options.onProgress?.({ stage: "assets", detail: "Preparing original sky geometry and textures…" });
        const skyMaterialUniforms = section.skyMaterialUniforms ?? null;
        sky = await createNativeSkyPresentation(scene, worldLifetime.signal, skyMaterialUniforms,
          timeOfDay.status === "running" && viewFog !== null && skyMaterialUniforms !== null
            ? { tableColours: () => timeOfDay.skyEnvironmentColours(), retainedFogInfos: () => viewFog.environment().retainedFogInfos } : null,
          section.tileVisibility ?? null);
        if (sky) releases.push(() => sky?.dispose());
      } catch (error) {
        options.validateLifetime();
        skyFailure = failureText(error, "Original sky preview failed.");
      }
    }
    return { section, movers, origin, worldFailure, flames, timeOfDay, viewFog, sky, skyFailure, loadCollisionCells, staticPlacementIdOf, release };
  } catch (error) {
    release();
    throw error;
  }
}
