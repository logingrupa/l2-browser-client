import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { GLTFLoaderAnimationStartMode } from "@babylonjs/loaders/glTF/glTFFileLoader";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF";
import { decodeUtf8Json } from "../../assets/native/decodeUtf8Json";
import type { NativeSectionManifest } from "./nativeSectionManifest";
import type { UnsupportedRuntimeMaterial } from "./nativeTileSectionViewFields";
import type { NativeTileSectionView } from "./loadNativeTileChunks";
import type { StreamedResidencyInspection, StreamedTileInspection } from "./streamNativeTileChunks";
import type { TileChunkFailure } from "./attachNativeTileSystems";
import type { NativeModelInstance } from "./nativeModelPlacements";
import type { NativeMover } from "./nativeMovers";
import type { NativeMovers } from "./loadNativeTileMovers";
import type { TileVisibilityRuntimeInspection } from "./bspVisibility/attachTileVisibility";
import type { TileVisibilityBinding } from "./bspVisibility/bindTileVisibility";
import type { TileLightingGapInspection, TileLightingRuntimeInspection } from "./lighting/attachTileLighting";
import type { MapEmitterPlacementInspection } from "./tileMapEmitterPlacements";
import type { NativeTileFlameSource } from "./nativeTileFlamePlan";
import type { StaticPlacementIdOfExport } from "./nativeTileStaticPlacements";
import type { NativeMaterialUniforms } from "../../materials/ue2/babylon/material";

export interface NativeSection {
  readonly manifest: NativeSectionManifest | NativeTileSectionView;
  readonly manifestSha256: string;
  readonly terrainMeshes: readonly AbstractMesh[];
  readonly supportMeshes?: readonly AbstractMesh[];
  readonly minimum: Vector3;
  readonly maximum: Vector3;
  readonly spawnCandidate: Vector3 | null;
  readonly tileMovers?: NativeMovers | null;
  readonly tileVisibility?: TileVisibilityBinding | null;
  readonly tileFlames?: NativeTileFlameSource | null;
  readonly skyMaterialUniforms?: (() => NativeMaterialUniforms) | null;
  readonly staticPlacementIdOf?: StaticPlacementIdOfExport;
  inspection(): NativeWorldSceneInspection;
  dispose(): void;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function decodeNativeJsonResource(bytes: Uint8Array, label: string): unknown {
  return decodeUtf8Json(bytes, () => new Error(`${label} is not UTF-8 JSON.`));
}

export function validateSectionGlb(bytes: Uint8Array<ArrayBuffer>): Record<string, unknown> {
  if (bytes.byteLength < 20) throw new Error("Native section resource is not a GLB.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.byteLength ||
    view.getUint32(16, true) !== 0x4e4f534a || jsonLength > bytes.byteLength - 20) throw new Error("Native section GLB header is invalid.");
  const document: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  if (!isRecord(document)) throw new Error("Native section GLB document is invalid.");
  for (const key of ["buffers", "images"] as const) {
    const entries = document[key];
    if (entries !== undefined && (!Array.isArray(entries) || entries.some(entry => !isRecord(entry) || "uri" in entry))) throw new Error("Native section GLB has an unpinned external dependency.");
  }
  return document;
}

export function nativeMeshBounds(meshes: readonly AbstractMesh[]) {
  const minimum = new Vector3(Infinity, Infinity, Infinity), maximum = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const mesh of meshes) {
    mesh.computeWorldMatrix(true);
    const box = mesh.getBoundingInfo().boundingBox;
    minimum.minimizeInPlace(box.minimumWorld); maximum.maximizeInPlace(box.maximumWorld);
  }
  if (![...minimum.asArray(), ...maximum.asArray()].every(Number.isFinite)) throw new Error("Native section has no finite geometry bounds.");
  return { minimum, maximum };
}
type NativeSectionWindow =
  | { readonly basis: "hand-chosen-presentation-window"; readonly status: "unresolved" }
  | { readonly basis: "terrain-info-chunk-plan"; readonly status: "source-derived" };
export const handChosenPresentationWindow: NativeSectionWindow = Object.freeze({ basis: "hand-chosen-presentation-window", status: "unresolved" });
const terrainInfoChunkPlanWindow: NativeSectionWindow = Object.freeze({ basis: "terrain-info-chunk-plan", status: "source-derived" });

interface NativeTileSceneInspectionInput {
  readonly terrainMeshes: readonly AbstractMesh[];
  readonly instances: readonly NativeModelInstance[];
  readonly modelCount: number;
  readonly disposed: boolean;
  readonly bspMeshes: readonly AbstractMesh[];
}

export function inspectNativeTileScene(input: NativeTileSceneInspectionInput) {
  const { terrainMeshes: terrain, instances, modelCount, disposed, bspMeshes: bsp } = input;
  const meshes = [...terrain, ...bsp, ...instances.flatMap(instance => instance.root.getChildMeshes().filter(mesh => mesh.getTotalVertices() > 0))];
  const textures = new Set(meshes.flatMap(mesh => mesh.material?.getActiveTextures() ?? []));
  const unsupportedRuntimeMaterials: readonly UnsupportedRuntimeMaterial[] = [];
  const materialPreviewDetails: readonly string[] = [];
  return {
    disposed, modelCount, placementCount: instances.length, terrainTriangles: terrain.reduce((sum, mesh) => sum + mesh.getTotalIndices()/3, 0),
    terrainBounds: disposed ? null : (() => { const value = nativeMeshBounds(terrain); return { minimum: value.minimum.asArray(), maximum: value.maximum.asArray() }; })(),
    placements: instances.map(instance => ({ id: instance.source.id, sourceMesh: instance.source.sourceMesh, modelId: instance.source.modelId,
      sourceMatrix: [...instance.source.matrix], worldMatrix: [...instance.root.getWorldMatrix().asArray()],
      meshes: instance.root.getChildMeshes().filter(mesh => mesh.getTotalVertices() > 0).map(mesh => ({ name: mesh.name, material: mesh.material?.name ?? null })) })),
    finiteBounds: disposed ? false : meshes.every(mesh => { const value = nativeMeshBounds([mesh]); return [...value.minimum.asArray(), ...value.maximum.asArray()].every(Number.isFinite); }),
    textureCount: textures.size, texturesReady: [...textures].every(texture => texture.isReady()),
    collisionVerified: false, visualParity: "unverified",
    materialFailure: null as string | null, materialPreviewDetails,
    unsupportedRuntimeMaterials,
    bspMeshes: bsp.length, bspTriangles: bsp.reduce((sum, mesh) => sum + mesh.getTotalIndices() / 3, 0),
    sectionWindow: terrainInfoChunkPlanWindow,
  };
}

export type NativeWorldSceneInspection = ReturnType<typeof inspectNativeTileScene> & {
  readonly tileId?: string;
  readonly chunkCount?: number;
  readonly loadedChunkCount?: number;
  readonly meshCount?: number;
  readonly vertexCount?: number;
  readonly collisionMeshCount?: number;
  readonly residency?: StreamedResidencyInspection;
  readonly streamedTiles?: readonly StreamedTileInspection[];
  readonly terrainChunks?: NativeTileSectionView["terrainChunks"];
  readonly tileAnchor?: NativeTileSectionView["anchor"];
  readonly meshGapCount?: number;
  readonly moverCount?: number;
  readonly moverGap?: string | null;
  readonly moverCollisionMeshCount?: number;
  readonly movers?: readonly ReturnType<NativeMover["inspection"]>[];
  readonly bspSections?: number;
  readonly bspResources?: readonly string[];
  readonly bspVisibility?: TileVisibilityRuntimeInspection;
  readonly lighting?: TileLightingRuntimeInspection | TileLightingGapInspection;
  readonly chunkFailures?: readonly TileChunkFailure[];
  readonly mapEmitterPlacements?: { readonly gap: string | null; readonly placements: readonly MapEmitterPlacementInspection[] };
};

export async function loadNativeGlbContainer(scene: Scene, url: string, bytes: Uint8Array<ArrayBuffer>): Promise<AssetContainer> {
  const document = validateSectionGlb(bytes);
  const container = await LoadAssetContainerAsync(bytes, scene, { pluginExtension: ".glb", rootUrl: url.slice(0, url.lastIndexOf("/")+1),
    name: url.split("/").at(-1) ?? "section.glb", pluginOptions: { gltf: { animationStartMode: GLTFLoaderAnimationStartMode.NONE } } });
  bindMeshExtrasByGltfPrimitivePointer(container, document);
  return container;
}

function bindMeshExtrasByGltfPrimitivePointer(container: AssetContainer, document: Record<string, unknown>): void {
  const sourceMeshes: unknown[] = Array.isArray(document.meshes) ? document.meshes : [];
  for (const mesh of container.meshes) {
    const pointers: unknown = mesh._internalMetadata?.gltf?.pointers;
    if (!Array.isArray(pointers)) continue;
    const pointer = pointers.find((value: unknown) => typeof value === "string" && /^\/meshes\/\d+\/primitives\//.test(value));
    if (typeof pointer !== "string") continue;
    const source = sourceMeshes[Number(pointer.split("/")[2])];
    if (isRecord(source) && isRecord(source.extras)) mesh.metadata = { ...mesh.metadata,
      gltf: { ...mesh.metadata?.gltf, extras: { ...mesh.metadata?.gltf?.extras, ...source.extras } } };
  }
}
