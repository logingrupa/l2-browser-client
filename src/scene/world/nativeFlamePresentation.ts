import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";
import type { NativeSection } from "./nativeWorldGeometry";
import { nativeFlameModelId, nativeFlameSlotRoots } from "./nativeFlameGraphContract";
import {
  createNativeFlameMaterials, evaluateNativeFlameFade, selectNativeFlameFrame, type NativeFlameMaterialBinding, type NativeFlameMaterialInspection,
  type NativeFlameMaterials, type NativeFlameReplayTime,
} from "./nativeFlameMaterials";
import {
  createNativeFlameBillboards, type NativeFlameBillboardInspection, type NativeFlameBillboards, type NativeFlamePosition,
} from "./nativeFlameBillboards";
import { prepareNativeTileFlamePlan, type NativeTileFlameChunk } from "./nativeTileFlamePlan";
import {
  createTileFlameStreamingController, type TileFlameStreamingController,
} from "./nativeTileFlameStreaming";

interface FlamePlacementIdentity {
  readonly id: string;
  readonly modelId: string;
  readonly sourceMesh: string;
  readonly matrix: readonly number[];
  readonly materialOverrides: readonly unknown[];
}

type PlacementStatus = "pending" | "active" | "skipped" | "released";

export interface NativeFlamePresentationInspection {
  status: "not-present" | "gap" | "ready" | "failed" | "aborted";
  disposed: boolean;
  modelId: string;
  manifestSha256: string;
  archiveSha256: string | null;
  graphSha256: string | null;
  slotGraphSha256s: readonly [string, string] | null;
  gap: string | null;
  tileGaps: { tileId: string; reason: string }[];
  pendingTileCheckCount: number;
  failure: string | null;
  placementCounts: { declared: number; eligible: number; active: number; skipped: number; released: number };
  placements: { placementId: string; status: PlacementStatus; reason: string | null; meshIds: string[] }[];
  materials: NativeFlameMaterialInspection | null;
  billboards: NativeFlameBillboardInspection[];
  nativeBillboard: "unverified"; nativeLighting: "unverified"; nativeClocks: "unverified"; nativeParity: "unverified";
}

export interface NativeFlamePresentation {
  validateReplayTime(time: NativeFlameReplayTime): void;
  update(time: NativeFlameReplayTime, nativeViewportActorLocation: NativeFlamePosition): void;
  inspect(): NativeFlamePresentationInspection;
  dispose(): void;
}

interface PlacementRecord {
  readonly source: FlamePlacementIdentity;
  readonly root: TransformNode;
  readonly parent: TransformNode["parent"];
  readonly bindings: NativeFlameMaterialBinding[];
  readonly removers: (() => void)[];
  owned: (Material | null)[];
  status: PlacementStatus;
  reason: string | null;
  billboard: NativeFlameBillboards | null;
}

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
function requireValue(value: unknown, message: string): asserts value { if (!value) throw new Error(`Native flame presentation: ${message}`); }

function exactPlacement(value: unknown, expected: FlamePlacementIdentity): boolean {
  return object(value) && value.id === expected.id && value.modelId === expected.modelId && value.sourceMesh === expected.sourceMesh
    && Array.isArray(value.matrix) && value.matrix.length === 16 && value.matrix.every((item, index) => item === expected.matrix[index])
    && Array.isArray(value.materialOverrides) && value.materialOverrides.length === 0;
}

function slotOf(mesh: AbstractMesh): 0 | 1 | null {
  const extras: unknown = mesh.material?.metadata?.gltf?.extras;
  if (!object(extras)) return null;
  const slot = extras.nativeSectionIndex;
  if (slot !== 0 && slot !== 1 || extras.nativeSourceReference !== nativeFlameSlotRoots[slot]) return null;
  const properties = extras.nativeSlotProperties;
  if (!object(properties) || !object(properties.Material) || properties.Material.object !== nativeFlameSlotRoots[slot]) return null;
  return slot;
}

function buildPlacementRecord(source: FlamePlacementIdentity, root: TransformNode): PlacementRecord {
  const entry: PlacementRecord = { source, root, parent: root.parent, bindings: [], removers: [], owned: [], status: "pending", reason: null, billboard: null };
  const meshes = root.getChildMeshes().filter(mesh => mesh.getTotalVertices() > 0);
  let reason: string | null = meshes.length === 2 ? null : "placement-render-mesh-count-changed";
  for (const mesh of meshes) {
    const slot = slotOf(mesh), material = mesh.material;
    if (slot === null) { reason ??= "native-material-slot-provenance-missing"; continue; }
    if (entry.bindings.some(binding => binding.slot === slot)) { reason ??= "native-material-slot-duplicated"; continue; }
    if (!(material instanceof PBRMaterial) || material.getClassName() !== "PBRMaterial") { reason ??= "authored-material-edits-retained"; continue; }
    entry.bindings.push({ mesh, slot, expectedMaterial: material });
  }
  if (reason || entry.bindings.length !== 2) { entry.status = "skipped"; entry.reason = reason ?? "native-material-slot-missing"; }
  return entry;
}

export async function createNativeFlamePresentation(scene: Scene, section: NativeSection, signal: AbortSignal): Promise<NativeFlamePresentation> {
  const lifetime = new AbortController(), records: PlacementRecord[] = [], removers: (() => void)[] = [];
  let tileStreaming: TileFlameStreamingController | null = null;
  let materials: NativeFlameMaterials | null = null, disposed = false, status: NativeFlamePresentationInspection["status"] = "not-present";
  let archiveSha256: string | null = null, graphSha256: string | null = null, slotGraphSha256s: readonly [string, string] | null = null;
  let gap: string | null = null, failure: string | null = null;
  let lastBillboardTarget: NativeFlamePosition | null = null;
  let validateTime: ((time: NativeFlameReplayTime) => void) | undefined;
  const detachEntryObservers = (entry: PlacementRecord) => {
    for (const remove of entry.removers.splice(0)) remove();
  };
  const releasePlacement = (entry: PlacementRecord, reason: string) => {
    if (entry.status === "released" || entry.status === "skipped") return;
    entry.status = "released"; entry.reason = reason;
    detachEntryObservers(entry);
    entry.billboard?.dispose();
    for (const [index, binding] of entry.bindings.entries()) {
      if (!binding.mesh.isDisposed() && entry.owned[index] && binding.mesh.material === entry.owned[index]) binding.mesh.material = binding.expectedMaterial;
    }
  };
  const releaseOwners = () => {
    tileStreaming?.dispose();
    for (const entry of [...records].reverse()) { detachEntryObservers(entry); entry.billboard?.dispose(); }
    materials?.dispose();
    for (const entry of records) if (entry.status === "active" || entry.status === "pending") { entry.status = "released"; entry.reason ??= "presentation-disposed"; }
  };
  const dispose = () => {
    if (disposed) return; disposed = true;
    for (const remove of removers.splice(0)) remove();
    releaseOwners(); lifetime.abort();
  };
  const abort = () => { status = "aborted"; dispose(); };
  signal.addEventListener("abort", abort, { once: true }); removers.push(() => signal.removeEventListener("abort", abort));
  const sceneObserver = scene.onDisposeObservable.addOnce(dispose); removers.push(() => scene.onDisposeObservable.remove(sceneObserver));
  const alive = () => { signal.throwIfAborted(); lifetime.signal.throwIfAborted(); requireValue(!disposed && !scene.isDisposed, "scene lifetime ended."); };
  const wait = async <T>(operation: () => Promise<T>): Promise<T> => {
    alive(); let cancel!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException("Native flame preparation aborted.", "AbortError"));
      lifetime.signal.addEventListener("abort", cancel, { once: true });
    });
    try { const value = await Promise.race([operation(), aborted]); alive(); return value; }
    finally { lifetime.signal.removeEventListener("abort", cancel); }
  };
  const inspect = (): NativeFlamePresentationInspection => ({
    status, disposed, modelId: nativeFlameModelId, manifestSha256: section.manifestSha256, archiveSha256, graphSha256, slotGraphSha256s,
    gap, tileGaps: tileStreaming?.tileGaps() ?? [], pendingTileCheckCount: tileStreaming?.pendingTileCheckCount() ?? 0, failure,
    placementCounts: {
      declared: section.tileFlames ? section.tileFlames.declaredPlacementIds().length : records.length,
      eligible: records.filter(entry => entry.status !== "skipped").length,
      active: records.filter(entry => entry.status === "active").length,
      skipped: records.filter(entry => entry.status === "skipped").length,
      released: records.filter(entry => entry.status === "released").length,
    },
    placements: records.map(entry => ({ placementId: entry.source.id, status: entry.status, reason: entry.reason, meshIds: entry.bindings.map(binding => binding.mesh.id) })),
    materials: materials?.inspect() ?? null, billboards: records.flatMap(entry => entry.billboard ? [entry.billboard.inspect()] : []),
    nativeBillboard: "unverified", nativeLighting: "unverified", nativeClocks: "unverified", nativeParity: "unverified",
  });
  const fail = (error: unknown) => {
    if (status === "failed" || status === "aborted") return;
    failure = error instanceof Error ? error.message : String(error);
    status = signal.aborted ? "aborted" : "failed";
    dispose();
    section.tileFlames?.releaseToStaticMeshMaterials();
  };
  const activateEntries = (entries: readonly PlacementRecord[]) => {
    for (const entry of entries) {
      entry.owned = entry.bindings.map(binding => binding.mesh.material);
      const invalidMaterial = entry.bindings.some(binding => !(binding.expectedMaterial instanceof PBRMaterial)
        || binding.mesh.material === binding.expectedMaterial);
      if (invalidMaterial) {
        releasePlacement(entry, "authored-material-changed-during-preparation"); continue;
      }
      try {
        entry.billboard = createNativeFlameBillboards(scene, [{ placementId: entry.source.id, root: entry.root, sourceMesh: entry.source.sourceMesh, sourceMatrix: entry.source.matrix }], lifetime.signal);
      } catch (error) {
        materials?.removeBindings(entry.bindings.map(binding => binding.mesh));
        entry.status = "skipped";
        entry.reason = `tile-flame-billboard-unsupported: ${error instanceof Error ? error.message : String(error)}`;
        continue;
      }
      if (lastBillboardTarget !== null) entry.billboard.update(lastBillboardTarget);
      entry.status = "active";
      for (const binding of entry.bindings) {
        const changed = binding.mesh.onMaterialChangedObservable.add(() => { if (entry.status === "active") releasePlacement(entry, "authored-material-assignment-changed"); });
        const removed = binding.mesh.onDisposeObservable.add(() => { if (entry.status === "active") releasePlacement(entry, "render-mesh-disposed"); });
        entry.removers.push(() => binding.mesh.onMaterialChangedObservable.remove(changed), () => binding.mesh.onDisposeObservable.remove(removed));
      }
    }
  };
  const update = (time: NativeFlameReplayTime, target: NativeFlamePosition) => {
    if (disposed || status !== "ready") return;
    try {
      requireValue(target.length === 3 && target.every(Number.isFinite), "billboard target must be finite native XYZ.");
      lastBillboardTarget = target;
      for (const entry of records) if (entry.status === "active") {
        if (entry.root.isDisposed() || entry.root.parent !== entry.parent || !exactPlacement(entry.root.metadata?.nativePlacement, entry.source)
          || entry.bindings.some((binding, index) => binding.mesh.isDisposed() || binding.mesh.material !== entry.owned[index] || !binding.mesh.isDescendantOf(entry.root))) {
          releasePlacement(entry, "placement-or-material-ownership-changed"); continue;
        }
        entry.billboard?.update(target);
        if (entry.billboard?.inspect().bindingCounts.active !== 1) releasePlacement(entry, "billboard-ownership-released");
      }
      materials?.update(time);
    } catch (error) { fail(error); }
  };
  const validateReplayTime = (time: NativeFlameReplayTime) => {
    requireValue(!disposed && status === "ready" && validateTime, "replay is unavailable.");
    validateTime(time);
  };
  const result: NativeFlamePresentation = { validateReplayTime, update, inspect, dispose };
  try {
    alive();
    if (section.tileFlames) {
      const tileFlames = section.tileFlames;
      const candidateTileIds = new Set<string>([section.manifest.tileId]);
      for (const chunk of tileFlames.residentChunks()) candidateTileIds.add(chunk.tileId);
      const tileSourceResults = [...candidateTileIds].map(candidateTileId => tileFlames.tileSource(candidateTileId));
      const initialTileSource = tileSourceResults.find(entry => entry.kind === "source") ?? null;
      if (initialTileSource === null) {
        const firstGap = tileSourceResults.find(entry => entry.kind === "gap");
        if (firstGap !== undefined) { gap = firstGap.reason; status = "gap"; }
        tileFlames.releaseToStaticMeshMaterials();
        return result;
      }
      requireValue(scene.useRightHandedSystem, "requires an attached right-handed native section.");
      archiveSha256 = initialTileSource.flameModelArchive.archiveSha256;
      const planResult = await wait(() => prepareNativeTileFlamePlan(initialTileSource.tileManifest, initialTileSource.flameModelArchive, lifetime.signal));
      if (planResult.kind === "gap") {
        gap = planResult.reason; status = "gap";
        tileFlames.releaseToStaticMeshMaterials();
        return result;
      }
      const { plan, slotProgramIds } = planResult;
      graphSha256 = plan.graph?.sha256 ?? null; slotGraphSha256s = plan.slotGraphSha256s;
      validateTime = time => { selectNativeFlameFrame(time.textureSeconds, plan.animation); evaluateNativeFlameFade(time.fadeSeconds, plan.fade); };
      materials = await createNativeFlameMaterials(scene, plan, [], lifetime.signal);
      alive();
      const skippedRecord = (source: FlamePlacementIdentity, root: TransformNode, reason: string): PlacementRecord => ({
        source, root, parent: root.parent, bindings: [], removers: [], owned: [], status: "skipped", reason, billboard: null,
      });
      const buildChunkRecords = (chunk: NativeTileFlameChunk): PlacementRecord[] => chunk.instances.map(instance => {
        if (instance.root.isDisposed()) return skippedRecord(instance.source, instance.root, "placement-root-disposed");
        if (!(instance.root instanceof TransformNode) || instance.root.getClassName() !== "TransformNode") {
          return skippedRecord(instance.source, instance.root, "placement-root-class-unsupported");
        }
        if (!exactPlacement(instance.root.metadata?.nativePlacement, instance.source)) {
          return skippedRecord(instance.source, instance.root, "placement-source-metadata-differs");
        }
        return buildPlacementRecord(instance.source, instance.root);
      });
      tileStreaming = createTileFlameStreamingController({
        tileFlames, initialTileId: initialTileSource.tileId, activeArchiveSha256: archiveSha256, slotProgramIds,
        materials, records, lifetimeSignal: lifetime.signal, isDisposed: () => disposed, alive, wait, fail,
        buildChunkRecords, activateChunkEntries: activateEntries, detachEntryObservers,
      });
      await tileStreaming.start();
      requireValue(materials.inspect().errors.length === 0, "material ownership changed during preparation; original assignments retained.");
      status = "ready";
    }
  } catch (error) { fail(error); }
  return result;
}
