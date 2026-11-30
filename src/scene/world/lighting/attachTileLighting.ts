import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { loadNativeMaterial, type NativeMaterialUniforms } from "../../../materials/ue2/babylon/material";
import { cameraSceneCullAndEye } from "../bspVisibility/babylonTileVisibilityTargets";
import type { CameraEnvironment } from "../cameraEnvironment";
import type { CameraFogTransitionInspection } from "../cameraFogTransition";
import type { NativeTileChunkPlacement } from "../nativeTileChunkManifest";
import type { NativeTileManifest } from "../nativeTileManifest";
import { createPerRenderValue } from "../../perRenderValue";
import { levelInfoTimeSeconds, sceneLevelClockFor } from "../sceneLevelClock";
import { sceneViewFogFor } from "../sceneViewFog";
import type { ViewFogTileRole } from "../viewFogScene";
import { loadStaticMeshMaterialsListing } from "../staticMeshLibraryMaterials";
import { loadTerrainMaterialsListing } from "../terrainLayerMaterials";
import {
  bindStaticMeshLibraryMaterials, type StaticMeshLibraryBinding, type StaticMeshLibraryInspection, type StaticMeshPlacementSurfaces,
} from "./bindStaticMeshLibraryMaterials";
import { createStaticMeshHardwareLighting, dynamicLightLeafReach } from "./bindStaticMeshHardwareLighting";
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
import { createStaticMeshHardwareScene } from "./staticMeshHardwareSlots";
import { staticMeshHardwareSunLight } from "./staticMeshHardwareSunUniforms";
import { movableSunHardwareSource, worldHardwareLightColour } from "./worldHardwareLights";
import { sceneSkinnedActorLightingFor } from "./sceneSkinnedActorLighting";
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
  readonly viewFogTileId: string | null;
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
  readonly staticMeshVisibilityPlacements?: readonly NativeTileChunkPlacement[];
  readonly terrainMeshes: readonly AbstractMesh[];
}

export interface AttachedTileLighting {
  readonly skyMaterialUniforms: (() => NativeMaterialUniforms) | null;
  readonly binding: TileLightingBinding | null;
  readonly terrainVertexColours: TerrainVertexColourSource | null;
  addChunk(surfaces: TileLightingChunkSurfaces): Promise<void>;
  removeChunk(chunkId: string): void;
  inspection(): TileLightingRuntimeInspection | TileLightingGapInspection;
  dispose(): void;
}

const lightingResourceKind = "lighting";
const lightingResourceAbsentReason = "lighting-resource-absent";
export const sceneViewFogUnprovidedReason = "fog-scene-view-unprovided";
export const sceneLevelClockUnprovidedReason = "lighting-scene-level-clock-unprovided";
const payloadInvalidReasonPrefix = "lighting-payload-invalid:";
const withoutActorLightingWorld = () => {};

function unboundTileLighting(gap: string): AttachedTileLighting {
  return { skyMaterialUniforms: null, binding: null, terrainVertexColours: null, addChunk: async () => {}, removeChunk() {},
    inspection: () => ({ gap, bspDrawGap: bspSectionPolyFlagsUnstagedReason }),
    dispose() {} };
}

function startRebuiltLightmapWorker(): Worker {
  return new Worker(new URL("./rebuiltLightmapWorker.ts", import.meta.url), { type: "module" });
}

export function rebuildLightEnvironment(timeOfDay: RunningWorldTimeOfDay, levelTimeSeconds: number): RebuildLightEnvironment {
  const snapshot = timeOfDay.manager.snapshot();
  return { hour: timeOfDay.manager.hour(), hourSource: snapshot.clock.hourSource, dayPart: snapshot.dayPart, celestialPhiDegrees: snapshot.celestialPhiDegrees, slopeSunAngle: snapshot.slopeSunAngleDegrees,
    frozen: snapshot.frozen, tables: timeOfDay.tables, blend: timeOfDay.manager.blend(), levelTimeSeconds };
}

export async function attachTileLighting(scene: Scene, manifest: NativeTileManifest, visibility: TileLightingVisibility | null, role: ViewFogTileRole,
  signal: AbortSignal):
  Promise<AttachedTileLighting> {
  const resource = manifest.resources.find(entry => entry.kind === lightingResourceKind);
  if (resource === undefined) return unboundTileLighting(lightingResourceAbsentReason);
  const timeOfDay = worldTimeOfDayFor(scene);
  if (timeOfDay.status === "gap") return unboundTileLighting(timeOfDay.reason);
  const viewFog = sceneViewFogFor(scene);
  if (viewFog === null) return unboundTileLighting(sceneViewFogUnprovidedReason);
  const levelClock = sceneLevelClockFor(scene);
  if (levelClock === null) return unboundTileLighting(sceneLevelClockUnprovidedReason);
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
  const levelBrightness = rebuildLevelBrightness(model.hourly.lightActors.levelInfos);
  const terrainVertexLighting = bindTerrainVertexLighting({ intensityMaps: model.hourly.terrainIntensityMaps, sectorLighting: model.hourly.terrainSectorLighting,
    resolveLight: terrainStaticLightResolver(model.hourly.lightActors, rebuildLightEnvironment(timeOfDay, levelClock.levelSeconds)),
    groupLights: terrainGroupLightSource(model.hourly.lightActors.lights, levelBrightness, () => rebuildLightEnvironment(timeOfDay, levelClock.levelSeconds)) });
  const staticMeshVisibility = bindStaticMeshHourlyVisibility(model.hourly.staticMeshLightLists);
  const hourlyEnvironment = () => timeOfDay.hourlyEnvironmentLighting();
  const staticMeshHourlyLighting = () => staticMeshHourlyLightingFrame(hourlyEnvironment(), rebuildLightEnvironment(timeOfDay, levelClock.levelSeconds));
  const releaseViewFogTile = viewFog.registerTile({ tileId: manifest.tileId, role, records: model.records, visibility });
  const viewFogLevel = () => viewFog.environment().fog;
  let frameCullAndEye = cameraSceneCullAndEye(scene);
  const frameSceneCull = () => frameCullAndEye?.cull ?? null, frameSceneEye = () => frameCullAndEye?.eye ?? null;
  const updateFrameLighting = scene.onBeforeRenderObservable.add(() => {
    frameCullAndEye = cameraSceneCullAndEye(scene);
    const { lightingDirty } = timeOfDay.manager.snapshot();
    terrainVertexLighting.update(lightingDirty, hourlyEnvironment);
    staticMeshBinding.update(lightingDirty);
  });
  const materialUniforms = (): NativeMaterialUniforms => {
    const environment = timeOfDay.sample();
    return { levelSeconds: levelInfoTimeSeconds(levelClock), hour: environment.hour, environmentType: environment.targetType, fog: viewFogLevel() };
  };
  const skyMaterialUniforms = (): NativeMaterialUniforms => ({ ...materialUniforms(), fog: viewFog.environment().skyFog.fog });
  const rebuiltLightmapComposer = createRebuiltLightmapWorkerComposer(startRebuiltLightmapWorker);
  const binding = bindTileLighting({ scene, model, environment: () => timeOfDay.sample(),
    levelSeconds: () => levelInfoTimeSeconds(levelClock), fog: viewFogLevel, visibility, bspAmbient: () => hourlyEnvironment().bspAmbient, sceneCull: frameSceneCull,
    loadProgram: loadNativeMaterial,
    rebuildEnvironment: () => rebuildLightEnvironment(timeOfDay, levelClock.levelSeconds), composeRebuiltLightmap: rebuiltLightmapComposer.compose });
  const hardwareScene = createStaticMeshHardwareScene(model.hourly.staticMeshHardwareReceivers, model.hourly.lightActors.lights, visibility?.partitionNodes ?? null);
  const hardwareLighting = createStaticMeshHardwareLighting({ visibility, scene: hardwareScene,
    colourOf: light => levelBrightness.status === "resolved"
      ? worldHardwareLightColour(light, levelBrightness.value, rebuildLightEnvironment(timeOfDay, levelClock.levelSeconds)) : levelBrightness,
    sunLight: () => {
      if (hardwareScene.status !== "resolved") return hardwareScene;
      if (levelBrightness.status !== "resolved") return levelBrightness;
      return staticMeshHardwareSunLight(hardwareScene.value.movableSuns, levelBrightness.value, rebuildLightEnvironment(timeOfDay, levelClock.levelSeconds));
    } });
  const actorLighting = sceneSkinnedActorLightingFor(scene);
  const zoneAmbients = model.hourly.zoneAmbients;
  const renderedDynamicLeafReach = createPerRenderValue(() => dynamicLightLeafReach(visibility));
  const renderedLightEnvironment = createPerRenderValue(() => rebuildLightEnvironment(timeOfDay, levelClock.levelSeconds));
  const releaseActorLightingWorld = actorLighting !== null && hardwareScene.status === "resolved" && visibility !== null && zoneAmbients.status === "staged"
    && levelBrightness.status === "resolved"
    ? actorLighting.registerWorld({ tileId: manifest.tileId, lightScene: hardwareScene.value, nodes: visibility.partitionNodes, zoneAmbients: zoneAmbients.value,
      dynamicLeafReach: () => renderedDynamicLeafReach(scene.getRenderId()),
      colourOf: light => worldHardwareLightColour(light, levelBrightness.value, renderedLightEnvironment(scene.getRenderId())),
      sunSource: () => movableSunHardwareSource(hardwareScene.value.movableSuns, levelBrightness.value, renderedLightEnvironment(scene.getRenderId())) })
    : withoutActorLightingWorld;
  const staticMeshBinding: StaticMeshLibraryBinding = bindStaticMeshLibraryMaterials({ scene, load: staticMeshMaterials, hardwareLighting,
    uniforms: materialUniforms, loadProgram: loadNativeMaterial, lightLists: model.hourly.staticMeshLightLists,
    actorAmbients: model.hourly.staticMeshActorAmbients, ordinaryLightRecords: staticMeshOrdinaryLightRecords(model.hourly.lightActors), hourlyLighting: staticMeshHourlyLighting, sceneCull: frameSceneCull,
    sceneEye: frameSceneEye, hardwareReceivers: model.hourly.staticMeshHardwareReceivers, loadVertexStreams: loadStaticMeshVertexStreams });
  const terrainLayerBinding = bindTerrainLayerMaterials({ scene, load: terrainMaterials, observeFog: listener => viewFog.observeFog(listener), loadProgram: loadNativeMaterial,
    vertexLighting: { revision: () => terrainVertexLighting.colourSource.revision, meshColourGap: mesh => terrainVertexLighting.meshColourGap(mesh) } });
  const hourlyInspection = (): HourlyLightingInspection => {
    const environment = hourlyEnvironment();
    return { terms: hourlyLightingTerms(environment), terrain: terrainVertexLighting.inspection(), staticMeshVisibility: staticMeshVisibility.inspection(environment.hour) };
  };
  return {
    skyMaterialUniforms, binding, terrainVertexColours: terrainVertexLighting.colourSource,
    async addChunk(surfaces) {
      if (surfaces.bspChunk !== null) await binding.addChunk(surfaces.bspChunk);
      await staticMeshBinding.addChunk(surfaces.chunkId, surfaces.staticMeshPlacements);
      terrainVertexLighting.addChunk(surfaces.chunkId, surfaces.terrainMeshes, hourlyEnvironment);
      await terrainLayerBinding.addChunk(surfaces.chunkId, surfaces.terrainMeshes);
      const visibilityPlacements = surfaces.staticMeshVisibilityPlacements ?? surfaces.staticMeshPlacements.map(({ placement }) => placement);
      if (visibilityPlacements.length > 0) {
        staticMeshVisibility.addChunk(surfaces.chunkId, visibilityPlacements.map(({ sourceActor, exportIndex }) => ({ sourceActor, exportIndex })));
      }
    },
    removeChunk(chunkId) {
      terrainLayerBinding.removeChunk(chunkId);
      binding.removeChunk(chunkId);
      staticMeshBinding.removeChunk(chunkId);
      terrainVertexLighting.removeChunk(chunkId);
      staticMeshVisibility.removeChunk(chunkId);
    },
    inspection: () => {
      const viewFogInspection = viewFog.inspection();
      return { ...binding.inspection(), viewFogTileId: viewFogInspection.viewTileId, cameraEnvironment: viewFogInspection.cameraEnvironment,
        fogTransition: viewFogInspection.fogTransition, staticMeshSlots: staticMeshBinding.inspection(),
        terrainLayers: terrainLayerBinding.inspection(), hourly: hourlyInspection() };
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(updateFrameLighting);
      releaseActorLightingWorld();
      releaseViewFogTile();
      binding.dispose();
      rebuiltLightmapComposer.dispose();
      staticMeshBinding.dispose();
      terrainLayerBinding.dispose();
    },
  };
}
