import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { drawNativeSessionSeed } from "../../../assets/native/nativeSessionSeed";
import { loadNativeMaterial, type NativeMaterialUniforms } from "../../../materials/ue2/babylon/material";
import { createPresentationClock } from "../../../shared/presentationClock";
import { worldPositionToSource } from "../../../world/sourceFrame";
import { cameraSceneCullAndEye } from "../bspVisibility/babylonTileVisibilityTargets";
import type { TileVisibilityFrame } from "../bspVisibility/core/tileVisibilityFrame";
import { computeCameraEnvironment, type CameraEnvironment, type CameraEnvironmentFog } from "../cameraEnvironment";
import { createCameraFogTransition, type CameraFogTransitionInspection } from "../cameraFogTransition";
import { fogReferencePawnFor, type FogReferencePawn } from "../fogReferencePawn";
import type { NativeTileManifest } from "../nativeTileManifest";
import { loadStaticMeshMaterialsListing } from "../staticMeshLibraryMaterials";
import { loadTerrainMaterialsListing } from "../terrainLayerMaterials";
import {
  bindStaticMeshLibraryMaterials, type StaticMeshLibraryBinding, type StaticMeshLibraryInspection, type StaticMeshPlacementSurfaces,
} from "./bindStaticMeshLibraryMaterials";
import { createStaticMeshHardwareLighting } from "./bindStaticMeshHardwareLighting";
import { bindTerrainLayerMaterials, type TerrainLayerInspection } from "./bindTerrainLayerMaterials";
import { bindTerrainVertexLighting, type TerrainVertexLightingInspection } from "./bindTerrainVertexLighting";
import { bindTileLighting, type TileLightingBinding, type TileLightingBspChunk, type TileLightingInspection } from "./bindTileLighting";
import { terrainGroupLightSource } from "./terrainSectorGroupLights";
import { terrainStaticLightResolver } from "./terrainStaticLights";
import type { TerrainVertexColourSource } from "./terrainVertexColourSource";
import { hourlyLightingTerms, type HourlyLightingTerms } from "./hourlyLightingTerms";
import { loadStaticMeshVertexStreams } from "./loadStaticMeshVertexStreams";
import { staticMeshHourlyLightingFrame } from "./staticMeshHourlyLightingFrame";
import { bindStaticMeshHourlyVisibility, type StaticMeshHourlyVisibilityInspection } from "./staticMeshHourlyVisibility";
import { staticMeshOrdinaryLightRecords } from "./staticMeshOrdinaryLights";
import type { TileLightingModel } from "./decodeTileLighting";
import { loadTileLighting } from "./loadTileLighting";
import { createRebuiltLightmapWorkerComposer } from "./rebuiltLightmapWorkerProtocol";
import { rebuildLevelBrightness, type RebuildLightEnvironment } from "./rebuildShadowLights";
import { staticMeshHardwareLightColour, staticMeshHardwareSunLight } from "./staticMeshHardwareLights";
import { createStaticMeshHardwareScene } from "./staticMeshHardwareSlots";
import type { TileLightingVisibility } from "./tileLightingVisibility";
import { worldTimeOfDayFor, type RunningWorldTimeOfDay } from "../worldTimeOfDay";

export interface TileLightingGapInspection {
  readonly gap: string;
  readonly bspDrawGap: typeof bspSectionPolyFlagsUnstagedReason;
}

export const bspSectionPolyFlagsUnstagedReason = "bsp-section-poly-flags-unstaged";

export interface HourlyLightingInspection {
  readonly terms: HourlyLightingTerms;
  readonly terrain: TerrainVertexLightingInspection;
  readonly staticMeshVisibility: StaticMeshHourlyVisibilityInspection;
}

export interface TileLightingRuntimeInspection extends TileLightingInspection {
  readonly cameraEnvironment: CameraEnvironment;
  readonly fogTransition: CameraFogTransitionInspection;
  readonly staticMeshSlots: StaticMeshLibraryInspection;
  readonly terrainLayers: TerrainLayerInspection;
  readonly hourly: HourlyLightingInspection;
}

export interface TileLightingChunkSurfaces {
  readonly chunkId: string;
  readonly bspChunk: TileLightingBspChunk | null;
  readonly staticMeshPlacements: readonly StaticMeshPlacementSurfaces[];
  readonly terrainMeshes: readonly AbstractMesh[];
}

export interface AttachedTileLighting {
  readonly skyMaterialUniforms: (() => NativeMaterialUniforms) | null;
  readonly cameraFog: (() => CameraEnvironmentFog) | null;
  readonly binding: TileLightingBinding | null;
  readonly terrainVertexColours: TerrainVertexColourSource | null;
  addChunk(surfaces: TileLightingChunkSurfaces): Promise<void>;
  removeChunk(chunkId: string): void;
  inspection(): TileLightingRuntimeInspection | TileLightingGapInspection;
  dispose(): void;
}

const lightingResourceKind = "lighting";
const lightingResourceAbsentReason = "lighting-resource-absent";
const payloadInvalidReasonPrefix = "lighting-payload-invalid:";
const millisecondsPerSecond = 1000;

function unboundTileLighting(gap: string): AttachedTileLighting {
  return { skyMaterialUniforms: null, cameraFog: null, binding: null, terrainVertexColours: null, addChunk: async () => {}, removeChunk() {},
    inspection: () => ({ gap, bspDrawGap: bspSectionPolyFlagsUnstagedReason }),
    dispose() {} };
}

function startRebuiltLightmapWorker(): Worker {
  return new Worker(new URL("./rebuiltLightmapWorker.ts", import.meta.url), { type: "module" });
}

export function rebuildLightEnvironment(timeOfDay: RunningWorldTimeOfDay, levelTimeSeconds: number): RebuildLightEnvironment {
  const snapshot = timeOfDay.manager.snapshot();
  return { hour: timeOfDay.manager.hour(), hourSource: snapshot.clock.hourSource, dayPart: snapshot.dayPart, celestialPhiDegrees: snapshot.celestialPhiDegrees, slopeSunAngle: snapshot.slopeSunAngleDegrees,
    frozen: { value: snapshot.frozen.value, verified: snapshot.frozen.status !== "unresolved" }, tables: timeOfDay.tables, blend: timeOfDay.manager.blend(), levelTimeSeconds };
}

function cameraEnvironmentOf(scene: Scene, model: TileLightingModel, frame: TileVisibilityFrame | null, timeOfDay: RunningWorldTimeOfDay,
  referencePawn: FogReferencePawn): CameraEnvironment {
  const cameraPosition = scene.activeCamera?.globalPosition;
  const cameraSourcePosition = cameraPosition === undefined ? null : worldPositionToSource({ x: cameraPosition.x, y: cameraPosition.y, z: cameraPosition.z });
  const pawnPosition = referencePawn.position();
  return computeCameraEnvironment({ frame, cameraSourcePosition, referencePawnSourcePosition: pawnPosition === null ? null : worldPositionToSource(pawnPosition),
    collision: null, records: model.records,
    fogEnvironment: { hour: timeOfDay.sample().hour, fogRanges: timeOfDay.fogRanges, hazeColour: timeOfDay.hazeColour() } });
}

export async function attachTileLighting(scene: Scene, manifest: NativeTileManifest, visibility: TileLightingVisibility | null, signal: AbortSignal):
  Promise<AttachedTileLighting> {
  const resource = manifest.resources.find(entry => entry.kind === lightingResourceKind);
  if (resource === undefined) return unboundTileLighting(lightingResourceAbsentReason);
  const timeOfDay = worldTimeOfDayFor(scene);
  if (timeOfDay.status === "gap") return unboundTileLighting(timeOfDay.reason);
  let model: TileLightingModel;
  try {
    model = await loadTileLighting(resource, signal);
  } catch (error) {
    signal.throwIfAborted();
    const name = error instanceof Error ? error.name : "Error", message = error instanceof Error ? error.message : String(error);
    return unboundTileLighting(`${payloadInvalidReasonPrefix}${name}: ${message}`);
  }
  const staticMeshMaterials = await loadStaticMeshMaterialsListing(manifest, signal);
  const terrainMaterials = await loadTerrainMaterialsListing(manifest, signal);
  const presentationClock = createPresentationClock();
  const levelBrightness = rebuildLevelBrightness(model.hourly.lightActors.levelInfos);
  const terrainVertexLighting = bindTerrainVertexLighting({ intensityMaps: model.hourly.terrainIntensityMaps, sectorLighting: model.hourly.terrainSectorLighting,
    resolveLight: terrainStaticLightResolver(model.hourly.lightActors, rebuildLightEnvironment(timeOfDay, presentationClock.levelSeconds)),
    groupLights: terrainGroupLightSource(model.hourly.lightActors.lights, levelBrightness, () => rebuildLightEnvironment(timeOfDay, presentationClock.levelSeconds)) });
  const staticMeshVisibility = bindStaticMeshHourlyVisibility(model.hourly.staticMeshLightLists);
  const hourlyEnvironment = () => timeOfDay.hourlyEnvironmentLighting();
  const staticMeshHourlyLighting = () => staticMeshHourlyLightingFrame(hourlyEnvironment(), rebuildLightEnvironment(timeOfDay, presentationClock.levelSeconds));
  const referencePawn = fogReferencePawnFor(scene);
  const fogTransition = createCameraFogTransition(timeOfDay.fogSpeedSeconds);
  let cameraEnvironment = fogTransition.advance(cameraEnvironmentOf(scene, model, visibility?.frame() ?? null, timeOfDay, referencePawn), 0);
  let frameCullAndEye = cameraSceneCullAndEye(scene);
  const frameSceneCull = () => frameCullAndEye?.cull ?? null, frameSceneEye = () => frameCullAndEye?.eye ?? null;
  const advance = scene.onBeforeRenderObservable.add(() => {
    frameCullAndEye = cameraSceneCullAndEye(scene);
    const frameSeconds = scene.getEngine().getDeltaTime() / millisecondsPerSecond;
    presentationClock.advance(frameSeconds);
    cameraEnvironment = fogTransition.advance(cameraEnvironmentOf(scene, model, visibility?.frame() ?? null, timeOfDay, referencePawn), Math.fround(frameSeconds));
    const { lightingDirty } = timeOfDay.manager.snapshot();
    terrainVertexLighting.update(lightingDirty, hourlyEnvironment);
    staticMeshBinding.update(lightingDirty);
  });
  const sessionSeed = drawNativeSessionSeed();
  const materialUniforms = (): NativeMaterialUniforms => {
    const environment = timeOfDay.sample();
    return { levelSeconds: presentationClock.levelSeconds, hour: environment.hour, environmentType: environment.targetType, fog: cameraEnvironment.fog };
  };
  const skyMaterialUniforms = (): NativeMaterialUniforms => ({ ...materialUniforms(), fog: cameraEnvironment.skyFog.fog });
  const rebuiltLightmapComposer = createRebuiltLightmapWorkerComposer(startRebuiltLightmapWorker);
  const binding = bindTileLighting({ scene, model, sessionSeed, environment: () => timeOfDay.sample(),
    levelSeconds: () => presentationClock.levelSeconds, fog: () => cameraEnvironment.fog, visibility, bspAmbient: () => hourlyEnvironment().bspAmbient, sceneCull: frameSceneCull,
    loadProgram: loadNativeMaterial,
    rebuildEnvironment: () => rebuildLightEnvironment(timeOfDay, presentationClock.levelSeconds), composeRebuiltLightmap: rebuiltLightmapComposer.compose });
  const hardwareScene = createStaticMeshHardwareScene(model.hourly.staticMeshHardwareReceivers, model.hourly.lightActors.lights, visibility?.partitionNodes ?? null);
  const hardwareLighting = createStaticMeshHardwareLighting({ visibility, scene: hardwareScene,
    colourOf: light => levelBrightness.status === "resolved"
      ? staticMeshHardwareLightColour(light, levelBrightness.value, rebuildLightEnvironment(timeOfDay, presentationClock.levelSeconds)) : levelBrightness,
    sunLight: () => {
      if (hardwareScene.status !== "resolved") return hardwareScene;
      if (levelBrightness.status !== "resolved") return levelBrightness;
      return staticMeshHardwareSunLight(hardwareScene.value.movableSuns, levelBrightness.value, rebuildLightEnvironment(timeOfDay, presentationClock.levelSeconds));
    } });
  const staticMeshBinding: StaticMeshLibraryBinding = bindStaticMeshLibraryMaterials({ scene, load: staticMeshMaterials, sessionSeed, hardwareLighting,
    uniforms: materialUniforms, loadProgram: loadNativeMaterial, lightLists: model.hourly.staticMeshLightLists,
    actorAmbients: model.hourly.staticMeshActorAmbients, ordinaryLightRecords: staticMeshOrdinaryLightRecords(model.hourly.lightActors), hourlyLighting: staticMeshHourlyLighting, sceneCull: frameSceneCull,
    sceneEye: frameSceneEye, hardwareReceivers: model.hourly.staticMeshHardwareReceivers, loadVertexStreams: loadStaticMeshVertexStreams });
  const terrainLayerBinding = bindTerrainLayerMaterials({ scene, load: terrainMaterials, fog: () => cameraEnvironment.fog, loadProgram: loadNativeMaterial,
    vertexLighting: { revision: () => terrainVertexLighting.colourSource.revision, meshColourGap: mesh => terrainVertexLighting.meshColourGap(mesh) } });
  const hourlyInspection = (): HourlyLightingInspection => {
    const environment = hourlyEnvironment();
    return { terms: hourlyLightingTerms(environment), terrain: terrainVertexLighting.inspection(), staticMeshVisibility: staticMeshVisibility.inspection(environment.hour) };
  };
  return {
    skyMaterialUniforms, cameraFog: () => cameraEnvironment, binding, terrainVertexColours: terrainVertexLighting.colourSource,
    async addChunk(surfaces) {
      if (surfaces.bspChunk !== null) await binding.addChunk(surfaces.bspChunk);
      await staticMeshBinding.addChunk(surfaces.chunkId, surfaces.staticMeshPlacements);
      terrainVertexLighting.addChunk(surfaces.chunkId, surfaces.terrainMeshes, hourlyEnvironment);
      await terrainLayerBinding.addChunk(surfaces.chunkId, surfaces.terrainMeshes);
      staticMeshVisibility.addChunk(surfaces.chunkId, surfaces.staticMeshPlacements.map(({ placement }) => ({ sourceActor: placement.sourceActor,
        exportIndex: placement.exportIndex })));
    },
    removeChunk(chunkId) {
      terrainLayerBinding.removeChunk(chunkId);
      binding.removeChunk(chunkId);
      staticMeshBinding.removeChunk(chunkId);
      terrainVertexLighting.removeChunk(chunkId);
      staticMeshVisibility.removeChunk(chunkId);
    },
    inspection: () => ({ ...binding.inspection(), cameraEnvironment, fogTransition: fogTransition.inspection(), staticMeshSlots: staticMeshBinding.inspection(),
      terrainLayers: terrainLayerBinding.inspection(), hourly: hourlyInspection() }),
    dispose() {
      scene.onBeforeRenderObservable.remove(advance);
      binding.dispose();
      rebuiltLightmapComposer.dispose();
      staticMeshBinding.dispose();
      terrainLayerBinding.dispose();
    },
  };
}
