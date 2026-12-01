import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { DrawCullMode, SceneCullMode } from "../../../shared/drawCullMode";
import { settleAllInOrder, settlePairInOrder } from "../../../shared/settleInOrder";
import { cameraSceneDeterminant } from "../bspVisibility/babylonTileVisibilityTargets";
import { resolvedResult, type NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { RgbaBytes } from "../../../environment/model/nativeColourBytes";
import { staticMeshDrawnComposition } from "../../../environment/model/nativeDrawLightingStates";
import {
  createNativeMaterial, type HardwareSunUniforms, type LoadedNativeMaterial, type MaterialLighting, type NativeMaterial, type NativeMaterialUniforms,
} from "../../../materials/ue2/babylon/material";
import { readNativeSourceReference } from "../nativeSourceReference";
import type { NativeTileChunkPlacement } from "../nativeTileChunkManifest";
import { joinStaticMeshSlot, type StaticMeshMaterialsLoad } from "../staticMeshLibraryMaterials";
import type { StaticMeshLightList } from "./decodeHourlyLightingInputs";
import type { StaticMeshActorAmbientResult } from "./decodeStaticMeshActorAmbients";
import type { StaticMeshHardwareReceivers } from "./decodeStaticMeshHardwareReceivers";
import type { StagedLightingInput } from "./stagedLightingInput";
import type { StaticMeshVertexStreams } from "./loadStaticMeshVertexStreams";
import type { StaticMeshHardwareLighting, StaticMeshHardwarePlacement, StaticMeshHardwareProbe } from "./bindStaticMeshHardwareLighting";
import type { DynamicLightLeafSet } from "./hardwareDynamicLightLeaves";
import {
  hardwareSunInspection, hardwareSunUniforms, type StaticMeshHardwareSunInspection, type StaticMeshHardwareSunLight,
} from "./staticMeshHardwareSunUniforms";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { RebuildLightEnvironment } from "./rebuildShadowLights";
import { createStaticMeshDrawCullMaterials } from "./staticMeshDrawCullMaterials";
import { primitiveVerticesOf } from "./staticMeshGltfPrimitives";
import {
  resolveStaticMeshPlacementCulls, staticMeshActorSortCenter, staticMeshPlacementCullOrder, staticMeshPlacementSectionCullModes, staticMeshSlotPassOf,
  type StaticMeshSlotPass,
} from "./staticMeshPlacementSectionCulls";
import {
  followStaticMeshSortedDistance, staticMeshSortedSectionMaterials, type StaticMeshFollowedPlacementCulls, type StaticMeshSectionMaterialOf,
} from "./staticMeshSortedSectionMaterials";
import { createStaticMeshInstanceColourGeometry, type StaticMeshInstanceColourGeometry } from "./staticMeshInstanceColourGeometry";
import { countReasons, slotInspections, type StaticMeshSlotInspection, type StaticMeshSlotStatus } from "./staticMeshSlotInspections";
import { resolveStaticMeshHourlyEntries, type StaticMeshHourlyEntry } from "./staticMeshLightCacheGate";
import { resolveStaticMeshOrdinaryTerm, type StaticMeshOrdinaryLightRecords } from "./staticMeshOrdinaryLights";
import {
  staticMeshAbsentInstanceColours, staticMeshLightingReasons, staticMeshPlacementInstanceColours, staticMeshPlacementLightingJoin, staticMeshVertexStreamsReason,
  type StaticMeshPlacementAmbient, type StaticMeshPlacementInstance, type StaticMeshPlacementOrdinaryTerm, type StaticMeshSunFrame,
} from "./staticMeshPlacementLighting";

export interface StaticMeshPlacementLightingInspection {
  readonly litPlacements: number;
  readonly litMeshes: number;
  readonly unlitPlacementReasons: Readonly<Record<string, number>>;
  readonly rebuildCount: number;
  readonly lastRebuildHour: number | null;
  readonly heldReason: string | null;
  readonly ambient: RgbaBytes | null;
  readonly rebuildTrigger: { readonly status: "unresolved"; readonly reason: typeof staticMeshRebuildTriggerUnresolvedReason };
  readonly composition: typeof staticMeshDrawnComposition;
  readonly hardwareDynamicLeafSet: DynamicLightLeafSet;
  readonly hardwareRegathers: number;
  readonly hardwareSun: RebuildFieldResult<StaticMeshHardwareSunInspection> | null;
  readonly probes: readonly StaticMeshLitPlacementProbe[];
}

export interface StaticMeshLitPlacementProbe {
  readonly sourceActor: string;
  readonly exportIndex: number;
  readonly hasInstance: boolean;
  readonly ambientSource: StaticMeshPlacementAmbient["source"];
  readonly ambient: RgbaBytes | null;
  readonly vertexZeroRgb: readonly [number, number, number];
  readonly hardware: StaticMeshHardwareProbe;
  readonly boundHardwareSuns: readonly (HardwareSunUniforms | null)[];
}

export interface StaticMeshPlacementCullInspection {
  readonly sourceActor: string;
  readonly exportIndex: number;
  readonly sectionCulls: readonly DrawCullMode[] | null;
  readonly withinSortedDistance: boolean | null;
  readonly reason: string | null;
}

export interface StaticMeshLibraryInspection {
  readonly gap: string | null;
  readonly lighting: StaticMeshPlacementLightingInspection;
  readonly meshCount: number;
  readonly statusCounts: Readonly<Record<StaticMeshSlotStatus, number>>;
  readonly slots: readonly StaticMeshSlotInspection[];
  readonly sectionCullReasons: Readonly<Record<string, number>>;
  readonly placementCulls: readonly StaticMeshPlacementCullInspection[];
}

export interface StaticMeshPlacementSurfaces {
  readonly placement: NativeTileChunkPlacement;
  readonly meshes: readonly AbstractMesh[];
}

export type StaticMeshHourlyLightingFrame =
  | { readonly status: "resolved"; readonly sun: StaticMeshSunFrame; readonly ambient: RgbaBytes; readonly lightEnvironment: RebuildLightEnvironment }
  | { readonly status: "unresolved"; readonly reason: string };

export interface StaticMeshLibrarySettings {
  readonly scene: Scene;
  readonly load: StaticMeshMaterialsLoad;
  readonly uniforms: () => NativeMaterialUniforms;
  readonly loadProgram: (materialId: string, signal: AbortSignal) => Promise<LoadedNativeMaterial>;
  readonly lightLists: StagedLightingInput<ReadonlyMap<number, StaticMeshLightList>>;
  readonly actorAmbients: StagedLightingInput<ReadonlyMap<number, StaticMeshActorAmbientResult>>;
  readonly ordinaryLightRecords: StaticMeshOrdinaryLightRecords;
  readonly hourlyLighting: () => StaticMeshHourlyLightingFrame;
  readonly sceneCull: () => SceneCullMode | null;
  readonly sceneEye: () => NativeVector3 | null;
  readonly hardwareReceivers: StagedLightingInput<StaticMeshHardwareReceivers>;
  readonly hardwareLighting: StaticMeshHardwareLighting;
  readonly loadVertexStreams: (resource: string, sha256: string, bytes: number, signal: AbortSignal) => Promise<StaticMeshVertexStreams>;
}

export interface StaticMeshLibraryBinding {
  addChunk(chunkId: string, placements: readonly StaticMeshPlacementSurfaces[]): Promise<void>;
  removeChunk(chunkId: string): void;
  update(lightingDirty: boolean): void;
  inspection(): StaticMeshLibraryInspection;
  dispose(): void;
}

interface BoundStaticMeshSlot {
  readonly mesh: AbstractMesh;
  readonly sourceObject: string | null;
  readonly status: StaticMeshSlotStatus;
  readonly programMaterialId: string | null;
  readonly reasons: readonly string[];
  readonly pass: StaticMeshSlotPass | null;
}

interface LitStaticMeshInstance {
  readonly instance: StaticMeshPlacementInstance;
  readonly ordinary: StaticMeshPlacementOrdinaryTerm;
  readonly hourlyEntries: readonly StaticMeshHourlyEntry[];
}

interface LitStaticMeshPlacement {
  readonly placement: NativeTileChunkPlacement;
  readonly lit: LitStaticMeshInstance | null;
  readonly ambient: StaticMeshPlacementAmbient;
  readonly streams: StaticMeshVertexStreams;
  readonly geometries: readonly StaticMeshInstanceColourGeometry[];
  readonly materials: readonly NativeMaterial[];
  readonly hardware: StaticMeshHardwarePlacement;
  vertexZeroRgb: readonly [number, number, number];
}

interface BoundStaticMeshChunk {
  readonly slots: readonly BoundStaticMeshSlot[];
  readonly litPlacements: readonly LitStaticMeshPlacement[];
  readonly unlitPlacementReasons: readonly string[];
  readonly placementCulls: readonly PlacementCulls[];
  readonly sortedPlacementCulls: readonly PlacementCulls[];
}

interface PlacementCulls extends StaticMeshFollowedPlacementCulls {
  readonly placement: NativeTileChunkPlacement;
}

const staticMeshRebuildTriggerUnresolvedReason = "static-mesh-hourly-rebuild-trigger-unresolved";
const byteMaximum = 255;
const normalisedAmbient = (ambient: RgbaBytes): readonly [number, number, number] => [ambient[0] / byteMaximum, ambient[1] / byteMaximum, ambient[2] / byteMaximum];

function materialKey(programMaterialId: string, lighting: MaterialLighting, ambient: StaticMeshPlacementAmbient | null, inheritsNoCulling: boolean): string {
  const ambientKey = ambient === null ? "" : ambient.source === "hourly" ? ":hourly" : `:${ambient.ambient.join(",")}`;
  return `${programMaterialId}:${lighting}${ambientKey}${inheritsNoCulling ? ":inherits-no-culling" : ""}`;
}

export function bindStaticMeshLibraryMaterials(settings: StaticMeshLibrarySettings): StaticMeshLibraryBinding {
  const { scene, load } = settings;
  const lifetime = new AbortController();
  const pendingMaterials = new Map<string, Promise<NativeMaterial>>(), readyMaterials = new Map<string, NativeMaterial>();
  const hourlyAmbientMaterials = new Set<NativeMaterial>(), hardwareLitMaterials = new Set<NativeMaterial>(), drawCulls = createStaticMeshDrawCullMaterials();
  const pendingStreams = new Map<string, Promise<StaticMeshVertexStreams>>();
  const chunks = new Map<string, BoundStaticMeshChunk>();
  const pendingChunkTokens = new Map<string, object>();
  function* everyHardwarePlacement() {
    for (const chunk of chunks.values()) for (const lit of chunk.litPlacements) yield lit.hardware;
  }
  const sourceObjectByMesh = new WeakMap<AbstractMesh, string | null>();
  let latchedFrame: StaticMeshHourlyLightingFrame | null = null, rebuildCount = 0, heldReason: string | null = null;
  let boundSun: RebuildFieldResult<StaticMeshHardwareSunLight> | null = null;
  const createdMaterial = async (programMaterialId: string, lighting: MaterialLighting, ambient: StaticMeshPlacementAmbient | null, inheritsNoCulling: boolean) => {
    const nativeMaterial = createNativeMaterial(scene, await settings.loadProgram(programMaterialId, lifetime.signal), { lighting });
    if (lifetime.signal.aborted) { nativeMaterial.dispose(); lifetime.signal.throwIfAborted(); }
    readyMaterials.set(materialKey(programMaterialId, lighting, ambient, inheritsNoCulling), nativeMaterial);
    drawCulls.bind(nativeMaterial, inheritsNoCulling);
    if (ambient?.source === "hourly") hourlyAmbientMaterials.add(nativeMaterial);
    if (ambient !== null) hardwareLitMaterials.add(nativeMaterial);
    if (ambient?.source === "render-data") nativeMaterial.setStaticMeshAmbient(normalisedAmbient(ambient.ambient));
    return nativeMaterial;
  };
  const nativeMaterialFor = (programMaterialId: string, lighting: MaterialLighting, ambient: StaticMeshPlacementAmbient | null, inheritsNoCulling: boolean) => {
    const key = materialKey(programMaterialId, lighting, ambient, inheritsNoCulling);
    const ready = readyMaterials.get(key);
    if (ready) return Promise.resolve(ready);
    let pending = pendingMaterials.get(key);
    if (!pending) {
      pending = createdMaterial(programMaterialId, lighting, ambient, inheritsNoCulling);
      pendingMaterials.set(key, pending);
      const settled = () => { if (pendingMaterials.get(key) === pending) pendingMaterials.delete(key); };
      pending.then(settled, settled);
    }
    return pending;
  };
  const vertexStreamsFor = (resource: string, sha256: string, bytes: number) => {
    let pending = pendingStreams.get(sha256);
    if (!pending) {
      pending = settings.loadVertexStreams(resource, sha256, bytes, lifetime.signal);
      pendingStreams.set(sha256, pending);
      pending.catch(() => { if (pendingStreams.get(sha256) === pending) pendingStreams.delete(sha256); });
    }
    return pending;
  };
  const slotSourceObject = (mesh: AbstractMesh) => {
    if (!sourceObjectByMesh.has(mesh)) sourceObjectByMesh.set(mesh, readNativeSourceReference(mesh.material));
    return sourceObjectByMesh.get(mesh)!;
  };
  const boundSlot = async (mesh: AbstractMesh): Promise<BoundStaticMeshSlot & { readonly libraryMaterial: Material | null }> => {
    const sourceObject = slotSourceObject(mesh);
    const gap = (reasons: readonly string[]) => ({ mesh, sourceObject, status: "program-gap" as const, programMaterialId: null, reasons, pass: null, libraryMaterial: null });
    if (load.listing === null) return gap([load.gap]);
    const join = joinStaticMeshSlot(load.listing, sourceObject);
    if (join.kind === "gap") return { ...gap(join.reasons), sourceObject: join.sourceObject };
    const nativeMaterial = await nativeMaterialFor(join.programMaterialId, "unlit", null, false);
    const inspected = nativeMaterial.inspect();
    const compiled = inspected.status === "compiled";
    return { mesh, sourceObject: join.sourceObject, status: compiled ? "library-compiled" : "library-diagnostic", programMaterialId: join.programMaterialId,
      reasons: compiled ? [] : inspected.reasons, pass: compiled ? staticMeshSlotPassOf(inspected) : null, libraryMaterial: compiled ? nativeMaterial.material : null };
  };
  const latchedAmbient = () => latchedFrame?.status === "resolved" ? latchedFrame.ambient : null;
  const latchFrame = () => {
    const frame = settings.hourlyLighting();
    if (frame.status === "unresolved") { heldReason = frame.reason; return; }
    latchedFrame = frame;
    heldReason = null;
    rebuildCount += 1;
  };
  const colourPlacement = (placement: LitStaticMeshPlacement) => {
    if (latchedFrame?.status !== "resolved") return;
    const colours = placement.lit === null ? staticMeshAbsentInstanceColours(placement.streams)
      : staticMeshPlacementInstanceColours(placement.lit.instance, placement.lit.hourlyEntries, placement.streams, placement.lit.ordinary, latchedFrame.sun);
    placement.vertexZeroRgb = [colours[0]!, colours[1]!, colours[2]!];
    for (const geometry of placement.geometries) geometry.writeColours(colours);
  };
  const litInstance = (instance: StaticMeshPlacementInstance | null, runtimeSunAffect: boolean, lightEnvironment: RebuildLightEnvironment):
    { readonly reason: string } | { readonly lit: LitStaticMeshInstance | null } => {
    if (instance === null) return { lit: null };
    const ordinaryLights = resolveStaticMeshOrdinaryTerm(instance.list, settings.ordinaryLightRecords, lightEnvironment);
    if (ordinaryLights.status !== "resolved") return { reason: ordinaryLights.reason };
    const hourlyEntries = runtimeSunAffect ? resolveStaticMeshHourlyEntries(instance.list, settings.ordinaryLightRecords.lightsByExportIndex) : resolvedResult([]);
    if (hourlyEntries.status !== "resolved") return { reason: hourlyEntries.reason };
    return { lit: { instance, ordinary: { gain: instance.gain, lights: ordinaryLights.value }, hourlyEntries: hourlyEntries.value } };
  };
  const placementLighting = async (surfaces: StaticMeshPlacementSurfaces, slots: ReadonlyMap<AbstractMesh, BoundStaticMeshSlot>):
    Promise<{ readonly reason: string } | Omit<LitStaticMeshPlacement, "geometries" | "materials" | "hardware" | "vertexZeroRgb">
      & { readonly meshVertices: ReadonlyMap<Mesh, Uint32Array> }> => {
    const join = staticMeshPlacementLightingJoin(settings.lightLists, settings.actorAmbients, surfaces.placement);
    if (join.status === "unlit") return { reason: join.reason };
    if (latchedFrame?.status !== "resolved") return { reason: heldReason ?? staticMeshRebuildTriggerUnresolvedReason };
    const instance = litInstance(join.instance, join.runtimeSunAffect, latchedFrame.lightEnvironment);
    if ("reason" in instance) return instance;
    const pin = surfaces.placement.vertexStreams;
    if (pin.status !== "pinned") return { reason: pin.reason };
    const streams = await vertexStreamsFor(pin.resource, pin.sha256, pin.bytes);
    const streamsReason = staticMeshVertexStreamsReason(join.instance?.list ?? null, streams);
    if (streamsReason !== null) return { reason: streamsReason };
    const meshVertices = new Map<Mesh, Uint32Array>();
    for (const mesh of surfaces.meshes) {
      const slot = slots.get(mesh)!;
      if (slot.status !== "library-compiled") return { reason: slot.reasons[0] ?? slot.status };
      const vertices = primitiveVerticesOf(mesh, streams);
      if (vertices === null) return { reason: staticMeshLightingReasons.primitiveUnjoined };
      meshVertices.set(mesh as Mesh, vertices);
    }
    return { placement: surfaces.placement, lit: instance.lit, ambient: join.ambient, streams, meshVertices };
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (readyMaterials.size === 0) return;
    const uniforms = settings.uniforms();
    for (const nativeMaterial of readyMaterials.values()) nativeMaterial.update(uniforms);
    boundSun = settings.hardwareLighting.sunLight();
    const sun = hardwareSunUniforms(boundSun);
    for (const nativeMaterial of hardwareLitMaterials) nativeMaterial.setHardwareSun(sun);
    drawCulls.followSceneCull(settings.sceneCull());
    const eye = settings.sceneEye();
    if (eye !== null) for (const chunk of chunks.values()) for (const followed of chunk.sortedPlacementCulls) followStaticMeshSortedDistance(followed, eye);
    const frame = settings.hourlyLighting();
    if (frame.status !== "resolved") return;
    const ambient = normalisedAmbient(frame.ambient);
    for (const nativeMaterial of hourlyAmbientMaterials) nativeMaterial.setStaticMeshAmbient(ambient);
  });
  return {
    async addChunk(chunkId, placements) {
      if (lifetime.signal.aborted || chunks.has(chunkId)) return;
      const chunkToken = {};
      pendingChunkTokens.set(chunkId, chunkToken);
      if (latchedFrame === null) latchFrame();
      const meshes = placements.flatMap(surfaces => surfaces.meshes);
      const boundSlots = await settleAllInOrder(meshes.map(boundSlot));
      const slots = new Map(meshes.map((mesh, index) => [mesh, boundSlots[index]!]));
      const preparedPlacements = await settleAllInOrder(placements.map(async surfaces => {
        const culls = resolveStaticMeshPlacementCulls(surfaces.meshes.map(mesh => ({ mesh, pass: slots.get(mesh)!.pass })),
          staticMeshActorSortCenter(settings.hardwareReceivers, surfaces.placement.exportIndex));
        const lighting = await placementLighting(surfaces, slots);
        const litAmbient = "reason" in lighting ? null : lighting.ambient;
        const placementMaterialFor = (mesh: AbstractMesh, inheritsNoCulling: boolean) =>
          nativeMaterialFor(slots.get(mesh)!.programMaterialId!, litAmbient === null ? "unlit" : "vertex-modulate2x", litAmbient, inheritsNoCulling);
        const sectionMaterialOf: StaticMeshSectionMaterialOf = async (mesh, inheritsNoCulling) => (await placementMaterialFor(mesh, inheritsNoCulling)).material;
        const sortedSectionsPromise = staticMeshSortedSectionMaterials(culls, sectionMaterialOf);
        if ("reason" in lighting) {
          const farMeshes = [...culls.far.meshesInheritingNoCulling];
          const [sortedSections, farMaterials] = await settlePairInOrder(sortedSectionsPromise, settleAllInOrder(farMeshes.map(mesh => sectionMaterialOf(mesh, true))));
          return { placement: surfaces.placement, culls, sortedSections, unlitReason: lighting.reason,
            farDraws: farMeshes.map((mesh, index) => [mesh, farMaterials[index]!] as const), lit: null };
        }
        const meshVertices = [...lighting.meshVertices];
        const [sortedSections, materials] = await settlePairInOrder(sortedSectionsPromise,
          settleAllInOrder(meshVertices.map(([mesh]) => placementMaterialFor(mesh, culls.far.meshesInheritingNoCulling.has(mesh)))));
        return { placement: surfaces.placement, culls, sortedSections, unlitReason: null, farDraws: null, lit: { lighting, meshVertices, materials } };
      }));
      lifetime.signal.throwIfAborted();
      if (pendingChunkTokens.get(chunkId) !== chunkToken) return;
      pendingChunkTokens.delete(chunkId);
      const litPlacements: LitStaticMeshPlacement[] = [], unlitPlacementReasons: string[] = [], placementCulls: PlacementCulls[] = [];
      const drawnMaterials = new Map<AbstractMesh, Material>();
      for (const prepared of preparedPlacements) {
        placementCulls.push({ placement: prepared.placement, culls: prepared.culls, sortedSections: prepared.sortedSections, withinSortedDistance: false });
        if (prepared.lit === null) {
          unlitPlacementReasons.push(prepared.unlitReason!);
          for (const [mesh, material] of prepared.farDraws!) drawnMaterials.set(mesh, material);
          continue;
        }
        const { lighting, meshVertices, materials } = prepared.lit;
        const geometries = meshVertices.map(([mesh, vertices], index) => {
          drawnMaterials.set(mesh, materials[index]!.material);
          return createStaticMeshInstanceColourGeometry(mesh, vertices);
        });
        const hardware = settings.hardwareLighting.placement(lighting.placement.exportIndex, lighting.lit !== null, lighting.streams,
          bake => { for (const geometry of geometries) geometry.writeHardwareLighting(bake); });
        const lit: LitStaticMeshPlacement = { placement: lighting.placement, lit: lighting.lit, ambient: lighting.ambient, streams: lighting.streams, geometries,
          materials, hardware, vertexZeroRgb: [0, 0, 0] };
        colourPlacement(lit);
        litPlacements.push(lit);
      }
      for (const slot of slots.values()) {
        const material = drawnMaterials.get(slot.mesh) ?? slot.libraryMaterial;
        if (material !== null) slot.mesh.material = material;
      }
      chunks.set(chunkId, { slots: [...slots.values()], litPlacements, unlitPlacementReasons, placementCulls,
        sortedPlacementCulls: placementCulls.filter(followed => followed.culls.sorted !== null) });
    },
    removeChunk(chunkId) { pendingChunkTokens.delete(chunkId); chunks.delete(chunkId); },
    update(lightingDirty) {
      settings.hardwareLighting.refresh(everyHardwarePlacement);
      if (!lightingDirty && latchedFrame !== null) return;
      latchFrame();
      for (const chunk of chunks.values()) for (const lit of chunk.litPlacements) colourPlacement(lit);
    },
    inspection() {
      const boundChunks = [...chunks.values()];
      const slots = boundChunks.flatMap(chunk => chunk.slots);
      const litPlacements = boundChunks.flatMap(chunk => chunk.litPlacements);
      const statusCounts = { "library-compiled": 0, "library-diagnostic": 0, "program-gap": 0 }, sceneDeterminant = cameraSceneDeterminant(scene);
      for (const slot of slots) statusCounts[slot.status] += 1;
      const lighting: StaticMeshPlacementLightingInspection = { litPlacements: litPlacements.length,
        litMeshes: litPlacements.reduce((sum, lit) => sum + lit.geometries.length, 0),
        unlitPlacementReasons: countReasons(boundChunks.flatMap(chunk => chunk.unlitPlacementReasons)), rebuildCount,
        lastRebuildHour: latchedFrame?.status === "resolved" ? latchedFrame.sun.hour : null, heldReason,
        ambient: latchedAmbient(),
        rebuildTrigger: { status: "unresolved", reason: staticMeshRebuildTriggerUnresolvedReason }, composition: staticMeshDrawnComposition,
        hardwareDynamicLeafSet: settings.hardwareLighting.dynamicLeafSet(), hardwareRegathers: settings.hardwareLighting.regatherCount(),
        hardwareSun: boundSun === null ? null : hardwareSunInspection(boundSun),
        probes: litPlacements.map(lit => ({ sourceActor: lit.placement.sourceActor, exportIndex: lit.placement.exportIndex, hasInstance: lit.lit !== null,
          ambientSource: lit.ambient.source, ambient: lit.ambient.source === "render-data" ? lit.ambient.ambient : latchedAmbient(), vertexZeroRgb: lit.vertexZeroRgb,
          hardware: settings.hardwareLighting.probe(lit.hardware),
          boundHardwareSuns: lit.materials.map(material => material.inspect().hardwareSun) }))
          .sort((left, right) => left.exportIndex - right.exportIndex) };
      const placementCulls = boundChunks.flatMap(chunk => chunk.placementCulls).map(({ placement, culls, withinSortedDistance }): StaticMeshPlacementCullInspection => ({
        sourceActor: placement.sourceActor, exportIndex: placement.exportIndex, reason: culls.reason,
        withinSortedDistance: culls.sorted === null ? null : withinSortedDistance,
        sectionCulls: sceneDeterminant === null ? null
          : staticMeshPlacementSectionCullModes(staticMeshPlacementCullOrder(culls, withinSortedDistance), placement.matrix, sceneDeterminant) }));
      return { gap: load.gap, lighting, meshCount: slots.length, statusCounts, slots: slotInspections(slots),
        sectionCullReasons: countReasons(placementCulls.flatMap(entry => entry.reason === null ? [] : [entry.reason])), placementCulls };
    },
    dispose() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      scene.onBeforeRenderObservable.remove(observer);
      chunks.clear(); pendingChunkTokens.clear();
      for (const nativeMaterial of readyMaterials.values()) nativeMaterial.dispose();
      readyMaterials.clear(); hourlyAmbientMaterials.clear(); hardwareLitMaterials.clear(); drawCulls.clear();
    },
  };
}
