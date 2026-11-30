import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";
import { nativeResourceUrl } from "../../assets/native/nativeResourceUrl";
import { readAssetPackage, sha256 } from "../../assets/package/readAssetPackage";
import type { NativeSection } from "./nativeWorldGeometry";
import {
  nativeFlameModelId, nativeFlameSlotRoots, nativeFlameSourceMesh, prepareNativeFlameGraph,
} from "./nativeMaterialGraph";
import {
  createNativeFlameMaterials, evaluateNativeFlameFade, selectNativeFlameFrame, type NativeFlameMaterialBinding, type NativeFlameMaterialInspection,
  type NativeFlameMaterials, type NativeFlameReplayTime,
} from "./nativeFlameMaterials";
import {
  createNativeFlameBillboards, type NativeFlameBillboardInspection, type NativeFlameBillboards, type NativeFlamePosition,
} from "./nativeFlameBillboards";
import {
  prepareNativeTileFlamePlan, resolveTileFlameSlotProgramIds, type NativeTileFlameChunk,
} from "./nativeTileFlamePlan";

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

const authoredSectionFlamePlacementIds = [1922, 1923, 1924, 1925, 1926, 1927, 1928, 1930, 1932, 1934, 1936, 1938].map(index => `interlude:20_20.StaticMeshActor${index}`);
const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
function requireValue(value: unknown, message: string): asserts value { if (!value) throw new Error(`Native flame presentation: ${message}`); }

function exactPlacement(value: unknown, expected: FlamePlacementIdentity): boolean {
  return object(value) && value.id === expected.id && value.modelId === expected.modelId && value.sourceMesh === expected.sourceMesh
    && Array.isArray(value.matrix) && value.matrix.length === 16 && value.matrix.every((item, index) => item === expected.matrix[index])
    && Array.isArray(value.materialOverrides) && value.materialOverrides.length === 0;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}

function surface(material: PBRMaterial): string {
  const value: unknown = material.serialize(); requireValue(object(value), "material cannot be serialized.");
  const data = { ...value };
  for (const key of ["id", "uniqueId", "name", "metadata", "tags", "state"]) delete data[key];
  if (data.maxSimultaneousLights === 8) data.maxSimultaneousLights = 4;
  return canonical(data);
}

function diagnosticSurface(scene: Scene): string {
  const baseline = new PBRMaterial("Native flame diagnostic validation", scene);
  try {
    baseline.albedoColor = new Color3(1, 0, 1); baseline.metallic = 0; baseline.roughness = 1;
    baseline.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE; baseline.enableSpecularAntiAliasing = true;
    return surface(baseline);
  } finally { baseline.dispose(false, false); }
}

function slotOf(mesh: AbstractMesh, requirePreservedGraphExtras: boolean): 0 | 1 | null {
  const extras: unknown = mesh.material?.metadata?.gltf?.extras;
  if (!object(extras)) return null;
  const slot = extras.nativeSectionIndex;
  if (slot !== 0 && slot !== 1 || extras.nativeSourceReference !== nativeFlameSlotRoots[slot]) return null;
  if (requirePreservedGraphExtras) {
    if (extras.nativeMaterialGraph !== "native-materials/graph.json" || extras.nativeRuntimeStatus !== "unsupported-diagnostic"
      || extras.nativeMaterialRoot !== nativeFlameSlotRoots[slot]) return null;
  }
  const properties = extras.nativeSlotProperties;
  if (!object(properties) || !object(properties.Material) || properties.Material.object !== nativeFlameSlotRoots[slot]) return null;
  return slot;
}

function buildPlacementRecord(
  source: FlamePlacementIdentity, root: TransformNode, expectedDiagnosticSurface: string | null,
): PlacementRecord {
  const entry: PlacementRecord = { source, root, parent: root.parent, bindings: [], removers: [], owned: [], status: "pending", reason: null, billboard: null };
  const meshes = root.getChildMeshes().filter(mesh => mesh.getTotalVertices() > 0);
  let reason: string | null = meshes.length === 2 ? null : "placement-render-mesh-count-changed";
  for (const mesh of meshes) {
    const slot = slotOf(mesh, expectedDiagnosticSurface !== null), material = mesh.material;
    if (slot === null) { reason ??= "native-material-slot-provenance-missing"; continue; }
    if (entry.bindings.some(binding => binding.slot === slot)) { reason ??= "native-material-slot-duplicated"; continue; }
    if (!(material instanceof PBRMaterial) || material.getClassName() !== "PBRMaterial") { reason ??= "authored-material-edits-retained"; continue; }
    if (expectedDiagnosticSurface !== null && (material.getActiveTextures().length || surface(material) !== expectedDiagnosticSurface)) {
      reason ??= "authored-material-edits-retained"; continue;
    }
    entry.bindings.push({ mesh, slot, expectedMaterial: material });
  }
  if (reason || entry.bindings.length !== 2) { entry.status = "skipped"; entry.reason = reason ?? "native-material-slot-missing"; }
  return entry;
}

export async function createNativeFlamePresentation(scene: Scene, section: NativeSection, signal: AbortSignal): Promise<NativeFlamePresentation> {
  const lifetime = new AbortController(), records: PlacementRecord[] = [], removers: (() => void)[] = [];
  const chunkEntries = new Map<string, PlacementRecord[]>(), chunkTokens = new Map<string, object>(), pendingTileChecks = new Map<string, object>();
  const rejectedTileIds = new Set<string>();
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
    chunkTokens.clear(); pendingTileChecks.clear(); chunkEntries.clear();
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
    status, disposed, modelId: nativeFlameModelId, manifestSha256: section.manifestSha256, archiveSha256, graphSha256, slotGraphSha256s, gap, failure,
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
  const activateEntries = (entries: readonly PlacementRecord[], expectedDiagnosticSurface: string | null, containBillboardGap: boolean) => {
    for (const entry of entries) {
      entry.owned = entry.bindings.map(binding => binding.mesh.material);
      const invalidMaterial = entry.bindings.some(binding => !(binding.expectedMaterial instanceof PBRMaterial)
        || (expectedDiagnosticSurface !== null && surface(binding.expectedMaterial) !== expectedDiagnosticSurface)
        || binding.mesh.material === binding.expectedMaterial);
      if (invalidMaterial) {
        releasePlacement(entry, "authored-material-changed-during-preparation"); continue;
      }
      try {
        entry.billboard = createNativeFlameBillboards(scene, [{ placementId: entry.source.id, root: entry.root, sourceMesh: entry.source.sourceMesh, sourceMatrix: entry.source.matrix }], lifetime.signal);
      } catch (error) {
        if (!containBillboardGap) throw error;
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
      const candidateTileIds = new Set<string>();
      if (section.manifest.kind === "native-tile-runtime") candidateTileIds.add(section.manifest.tileId);
      for (const chunk of tileFlames.residentChunks()) candidateTileIds.add(chunk.tileId);
      const initialTileSource = [...candidateTileIds].map(tid => tileFlames.tileSource(tid)).find(source => source !== null) ?? null;
      if (initialTileSource === null) { tileFlames.releaseToStaticMeshMaterials(); return result; }
      requireValue(scene.useRightHandedSystem, "requires an attached right-handed native section.");
      archiveSha256 = initialTileSource.flameModelArchive.archiveSha256;
      const planResult = await wait(() => prepareNativeTileFlamePlan(initialTileSource.tileManifest, initialTileSource.flameModelArchive, lifetime.signal));
      if (planResult.kind === "gap") {
        gap = planResult.reason;
        status = "gap";
        tileFlames.releaseToStaticMeshMaterials();
        return result;
      }
      const { plan, slotProgramIds } = planResult;
      requireValue(plan.modelId === nativeFlameModelId && plan.sourceMesh === nativeFlameSourceMesh && plan.billboard, "prepared source identity or billboard contract differs.");
      graphSha256 = plan.graph?.sha256 ?? null;
      slotGraphSha256s = plan.slotGraphSha256s;
      validateTime = time => {
        selectNativeFlameFrame(time.textureSeconds, plan.animation);
        evaluateNativeFlameFade(time.fadeSeconds, plan.fade);
      };
      materials = await createNativeFlameMaterials(scene, plan, [], lifetime.signal);
      alive();
      const tileCompatibility = new Map<string, Promise<boolean>>([[initialTileSource.tileId, Promise.resolve(true)]]);
      const verifyTileCompatible = (tileId: string): Promise<boolean> => {
        let pendingCheck = tileCompatibility.get(tileId);
        if (pendingCheck === undefined) {
          pendingCheck = (async () => {
            const tileSource = tileFlames.tileSource(tileId);
            if (tileSource === null || tileSource.flameModelArchive.archiveSha256 !== archiveSha256) return false;
            if (slotProgramIds === null) return true;
            const resolved = await resolveTileFlameSlotProgramIds(tileSource.tileManifest, lifetime.signal);
            return resolved.kind === "programs" && resolved.slotProgramIds[0] === slotProgramIds[0] && resolved.slotProgramIds[1] === slotProgramIds[1];
          })().catch(() => false).then(compatible => {
            if (!compatible && !disposed) {
              rejectedTileIds.add(tileId);
              tileFlames.releaseToStaticMeshMaterials(tileId);
            }
            return compatible;
          });
          tileCompatibility.set(tileId, pendingCheck);
        }
        return pendingCheck;
      };
      const collectChunkRecords = (chunk: NativeTileFlameChunk): PlacementRecord[] => chunk.instances.map(instance => {
        requireValue(instance.root instanceof TransformNode && instance.root.getClassName() === "TransformNode"
          && exactPlacement(instance.root.metadata?.nativePlacement, instance.source), `placement source differs: ${instance.source.id}.`);
        return buildPlacementRecord(instance.source, instance.root, null);
      });
      const removeTileChunk = (cellId: string) => {
        pendingTileChecks.delete(cellId);
        chunkTokens.delete(cellId);
        const entries = chunkEntries.get(cellId);
        if (!entries) return;
        chunkEntries.delete(cellId);
        const entrySet = new Set(entries);
        for (const entry of [...entries].reverse()) { detachEntryObservers(entry); entry.billboard?.dispose(); }
        materials?.removeBindings(entries.flatMap(entry => entry.bindings.map(binding => binding.mesh)));
        for (let index = records.length - 1; index >= 0; index -= 1) if (entrySet.has(records[index]!)) records.splice(index, 1);
      };
      const bindVerifiedChunk = (chunk: NativeTileFlameChunk): Promise<void> | null => {
        if (disposed || chunk.instances.length === 0 || chunkEntries.has(chunk.cellId)
          || chunk.instances.some(instance => instance.root.isDisposed())) return null;
        const entries = collectChunkRecords(chunk);
        records.push(...entries);
        chunkEntries.set(chunk.cellId, entries);
        const accepted = entries.filter(entry => entry.status === "pending");
        if (accepted.length === 0) return null;
        const chunkToken = {};
        chunkTokens.set(chunk.cellId, chunkToken);
        const pending = materials!.addBindings(accepted.flatMap(entry => entry.bindings));
        const commitChunk = () => {
          if (disposed || chunkTokens.get(chunk.cellId) !== chunkToken) return;
          chunkTokens.delete(chunk.cellId);
          activateEntries(accepted, null, true);
        };
        if (pending === null) { commitChunk(); return null; }
        return pending.then(() => { commitChunk(); }, error => { if (!disposed) fail(error); });
      };
      const addTileChunk = (chunk: NativeTileFlameChunk): Promise<void> | null => {
        if (disposed || chunk.instances.length === 0 || chunkEntries.has(chunk.cellId)
          || pendingTileChecks.has(chunk.cellId) || rejectedTileIds.has(chunk.tileId)
          || chunk.instances.some(instance => instance.root.isDisposed())) return null;
        if (chunk.tileId === initialTileSource.tileId) return bindVerifiedChunk(chunk);
        const checkToken = {};
        pendingTileChecks.set(chunk.cellId, checkToken);
        return verifyTileCompatible(chunk.tileId).then(compatible => {
          if (disposed || pendingTileChecks.get(chunk.cellId) !== checkToken) return;
          pendingTileChecks.delete(chunk.cellId);
          if (!compatible) return;
          return bindVerifiedChunk(chunk) ?? undefined;
        });
      };
      const stopChunkSubscription = tileFlames.subscribeChunkEvents({
        chunkLoaded: chunk => {
          try { void addTileChunk(chunk); }
          catch (error) { fail(error); }
        },
        chunkDisposed: removeTileChunk,
      });
      removers.push(stopChunkSubscription);
      while (!disposed) {
        const nextChunk = tileFlames.residentChunks().find(chunk =>
          chunk.instances.length > 0 && !chunkEntries.has(chunk.cellId) && !pendingTileChecks.has(chunk.cellId) && !rejectedTileIds.has(chunk.tileId));
        if (nextChunk === undefined) break;
        const pending = addTileChunk(nextChunk);
        if (pending !== null) await wait(() => pending);
        alive();
      }
      alive();
      requireValue(materials.inspect().errors.length === 0, "material ownership changed during preparation; original assignments retained.");
      status = "ready";
      return result;
    }

    const models = section.manifest.models.filter(model => model.id === nativeFlameModelId || model.sourceObject === nativeFlameSourceMesh);
    if (!models.length) return result;
    requireValue(models.length === 1 && models[0]!.id === nativeFlameModelId && models[0]!.sourceObject === nativeFlameSourceMesh, "model identity is missing or duplicated.");
    requireValue(scene.useRightHandedSystem, "requires an attached right-handed native section.");
    const model = models[0]!, archive = model.archive;
    requireValue(/^[a-f0-9]{64}$/.test(section.manifestSha256) && /^[a-f0-9]{64}$/.test(archive.sha256) && archive.file === `${archive.sha256}/asset.l2asset`
      && Number.isSafeInteger(archive.bytes) && archive.bytes > 0 && archive.bytes <= 128 * 1024 * 1024 && model.model.file === `${archive.sha256}/model.glb`, "archive identity/path is invalid.");
    archiveSha256 = archive.sha256;
    const sources = section.manifest.placements.filter(source => source.modelId === nativeFlameModelId);
    requireValue(sources.length === 12 && new Set(sources.map(source => source.id)).size === 12 && sources.every(source => authoredSectionFlamePlacementIds.includes(source.id) && source.sourceMesh === nativeFlameSourceMesh && source.materialOverrides.length === 0), "expected the twelve declared flame placements.");
    const response = await wait(() => fetch(nativeResourceUrl(`/l2/maps/${section.manifestSha256}/map-section-models/${archive.file}`), { signal: lifetime.signal }));
    requireValue(response.ok, `archive returned HTTP ${response.status}.`);
    const bytes = new Uint8Array(await wait(() => response.arrayBuffer()));
    requireValue(bytes.length === archive.bytes && await wait(() => sha256(bytes)) === archive.sha256, "archive hash/length differs.");
    const asset = await wait(() => readAssetPackage(bytes));
    const geometry = asset.manifest.files.find(file => file.path === "model.glb");
    requireValue(asset.manifest.id === nativeFlameModelId && asset.manifest.source.object === nativeFlameSourceMesh && geometry?.sha256 === model.model.sha256 && geometry.bytes === model.model.bytes, "archive model differs from the loaded section.");
    const plan = await wait(() => prepareNativeFlameGraph(asset));
    requireValue(plan.modelId === nativeFlameModelId && plan.sourceMesh === nativeFlameSourceMesh && plan.billboard, "prepared source identity or billboard contract differs.");
    graphSha256 = plan.graph.sha256; slotGraphSha256s = plan.slotGraphSha256s;
    validateTime = time => {
      selectNativeFlameFrame(time.textureSeconds, plan.animation);
      evaluateNativeFlameFade(time.fadeSeconds, plan.fade);
    };
    const expected = diagnosticSurface(scene), candidates = scene.getNodes().filter(node => {
      const value: unknown = node.metadata?.nativePlacement; return object(value) && (value.modelId === nativeFlameModelId || sources.some(source => source.id === value.id));
    });
    requireValue(candidates.length === sources.length, "placement roots are missing or duplicated.");
    for (const source of sources) {
      const matches = candidates.filter(node => node.metadata?.nativePlacement?.id === source.id), root = matches[0];
      requireValue(matches.length === 1 && root instanceof TransformNode && root.getClassName() === "TransformNode" && exactPlacement(root.metadata?.nativePlacement, source), `placement source differs: ${source.id}.`);
      records.push(buildPlacementRecord(source, root, expected));
    }
    const accepted = records.filter(entry => entry.status === "pending");
    if (!accepted.length) { status = "ready"; return result; }
    materials = await createNativeFlameMaterials(scene, plan, accepted.flatMap(entry => entry.bindings), lifetime.signal);
    alive();
    requireValue(materials.inspect().errors.length === 0, "material ownership changed during preparation; original assignments retained.");
    activateEntries(accepted, expected, false);
    alive(); status = "ready";
  } catch (error) { fail(error); }
  return result;
}
