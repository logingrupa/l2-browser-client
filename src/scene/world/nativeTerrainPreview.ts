import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { sha256 } from "../../assets/package/readAssetPackage";
import { nativeResourceUrl } from "../../assets/native/nativeResourceUrl";
import { terrainMaterialBindingKey } from "./nativeTerrainPatch";
import { decodeNativeStorePng, type NativeStorePngPixels } from "../../assets/native/decodeNativeStorePng";
import { createTerrainLayerMaterial, createTerrainLayerTextures, type TerrainLayerMaterial } from "../../materials/ue2/babylon/terrainLayerMaterial";
import { packTerrainMasks, terrainLayerSamplerCount } from "../../materials/ue2/model/terrainLayers";
import { worldToTextureUvRowPair } from "./terrainLayerMaterials";

interface Layer { index: number; texture: string; alphaMap: string; worldToTextureRowMajor: number[][]; }
interface TextureRecord { id: string; assetId: string; image: string; imageSha256: string; imageBytes: number; archiveSha256: string; }
export interface NativeTerrainPreview {
  readonly status: "candidate-source-textures";
  readonly samplerCount: number;
  readonly details: readonly string[];
  setEnabled(enabled: boolean): void;
  dispose(): void;
}
const HASH = /^[a-f0-9]{64}$/;
const previewLayerCount = 9;
const everyPreviewLayerBit = (1 << previewLayerCount) - 1;
export const sectionTerrainQuadLayerBitsAbsentReason = "section-terrain-quad-layer-bits-absent";
export const sectionTerrainDiffuseTransparencyUnresolvedReason = "section-terrain-diffuse-transparency-unresolved";
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown, length: number): value is number[] => Array.isArray(value) && value.length === length && value.every(item => typeof item === "number" && Number.isFinite(item));

function layersFor(mesh: AbstractMesh): Layer[] {
  const metadata: unknown = mesh.metadata;
  const extras = isObject(metadata) && isObject(metadata.gltf) ? metadata.gltf.extras : null;
  const layers = isObject(extras) ? extras.nativeLayers : null;
  if (!Array.isArray(layers) || layers.length !== previewLayerCount || !mesh.isVerticesDataPresent("uv")) throw new Error("Native preview requires the nine retained terrain layers and mask UVs.");
  for (const [index, layer] of layers.entries()) {
    if (!isObject(layer) || layer.index !== index || typeof layer.texture !== "string" || typeof layer.alphaMap !== "string" ||
      !Array.isArray(layer.worldToTextureRowMajor) || layer.worldToTextureRowMajor.length !== 4 || !layer.worldToTextureRowMajor.every(row => finite(row, 4))) {
      throw new Error("Native preview layer identity or source UV matrix is invalid.");
    }
  }
  return layers as Layer[];
}

function ownedTextureRecords(catalog: unknown, ownedTextureIdPrefix: string): Map<string, TextureRecord> {
  if (!isObject(catalog) || catalog.schemaVersion !== 1 || !Array.isArray(catalog.textures)) throw new Error("Native preview textures are not staged.");
  const records = new Map<string, TextureRecord>();
  for (const record of catalog.textures as unknown[]) {
    if (!isObject(record) || typeof record.id !== "string") throw new Error("Native preview texture catalog identity/hash/path is invalid.");
    if (!record.id.startsWith(ownedTextureIdPrefix)) continue;
    if (typeof record.assetId !== "string" || !record.assetId.startsWith("interlude:") ||
      typeof record.archiveSha256 !== "string" || !HASH.test(record.archiveSha256) || typeof record.imageSha256 !== "string" || !HASH.test(record.imageSha256) ||
      typeof record.image !== "string" || !new RegExp(`^/l2/${record.archiveSha256}/[A-Za-z0-9._-]+\\.png$`).test(record.image) ||
      !Number.isSafeInteger(record.imageBytes) || typeof record.imageBytes !== "number" || record.imageBytes <= 0 || record.imageBytes > 32 * 1024 * 1024 ||
      records.has(record.assetId.toLowerCase())) throw new Error("Native preview texture catalog identity/hash/path is invalid.");
    records.set(record.assetId.toLowerCase(), record as unknown as TextureRecord);
  }
  return records;
}

export async function applyNativeTerrainPreview(scene: Scene, meshes: readonly AbstractMesh[], catalog: unknown, ownedTextureIdPrefix: string, signal: AbortSignal): Promise<NativeTerrainPreview> {
  signal.throwIfAborted();
  if (!meshes.length || scene.isDisposed || !scene.useRightHandedSystem) throw new Error("Native preview requires live right-handed terrain.");
  const layers = layersFor(meshes[0]!);
  if (meshes.some(mesh => terrainMaterialBindingKey(layersFor(mesh)) !== terrainMaterialBindingKey(layers))) throw new Error("Native preview terrain layer bindings differ between meshes.");
  const records = ownedTextureRecords(catalog, ownedTextureIdPrefix), textures: BaseTexture[] = [], original = meshes.map(mesh => ({ mesh, material: mesh.material }));
  const lifetime = new AbortController();
  let layerMaterial: TerrainLayerMaterial | undefined, disposed = false, committed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true; lifetime.abort();
    signal.removeEventListener("abort", dispose); scene.onDisposeObservable.remove(observer);
    for (const entry of original) if (!entry.mesh.isDisposed() && entry.mesh.material === layerMaterial?.material) entry.mesh.material = entry.material;
    layerMaterial?.dispose(); textures.forEach(texture => texture.dispose());
  };
  const observer = scene.onDisposeObservable.addOnce(dispose);
  signal.addEventListener("abort", dispose, { once: true });
  const alive = () => { signal.throwIfAborted(); if (disposed || scene.isDisposed) throw new Error("Native preview was disposed during loading."); };
  const compile = async (candidate: ShaderMaterial, mesh: AbstractMesh) => {
    alive();
    let cancel!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException("Native preview compilation was aborted.", "AbortError"));
      lifetime.signal.addEventListener("abort", cancel, { once: true });
    });
    try { await Promise.race([candidate.forceCompilationAsync(mesh), aborted]); alive(); }
    finally { lifetime.signal.removeEventListener("abort", cancel); }
  };
  const decoded = new Map<string, NativeStorePngPixels>();
  const load = async (reference: string) => {
    const key = `interlude:${reference}`.toLowerCase(), existing = decoded.get(key);
    if (existing) return existing;
    const record = records.get(key);
    if (!record) throw new Error(`Native preview texture is unstaged: ${reference}`);
    const response = await fetch(nativeResourceUrl(record.image), { signal: lifetime.signal });
    if (!response.ok) throw new Error(`Native preview texture returned HTTP ${response.status}.`);
    const bytes = new Uint8Array(await response.arrayBuffer()); alive();
    if (bytes.length !== record.imageBytes || await sha256(bytes) !== record.imageSha256) throw new Error(`Native preview texture hash/length differs: ${reference}`);
    const pixels = await decodeNativeStorePng(bytes, lifetime.signal); alive(); decoded.set(key, pixels); return pixels;
  };
  const wrappedDiffuseTexture = (pixels: NativeStorePngPixels, name: string) => {
    alive();
    const value = RawTexture.CreateRGBATexture(pixels.rgba, pixels.width, pixels.height, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    value.name = name; value.gammaSpace = false; value.wrapU = value.wrapV = Texture.WRAP_ADDRESSMODE;
    textures.push(value); return value;
  };
  try {
    const diffuse: NativeStorePngPixels[] = [], masks: NativeStorePngPixels[] = [];
    for (const layer of layers) { diffuse.push(await load(layer.texture)); masks.push(await load(layer.alphaMap)); }
    if (diffuse.some(image => image.width !== 256 || image.height !== 256) || masks.some((image, index) => image.width !== (index === 0 ? 256 : index === 6 ? 512 : 1024) || image.height !== image.width)) {
      throw new Error("Native preview texture dimensions differ from the reviewed map layers.");
    }
    if (masks[0]!.rgba.some(value => value !== 255)) throw new Error("Native preview base mask is not constant white.");
    const quadGridSize = [masks[0]!.width, masks[0]!.height] as const;
    const quadLayerWords = { width: quadGridSize[0], height: quadGridSize[1], words: new Uint16Array(quadGridSize[0] * quadGridSize[1]).fill(everyPreviewLayerBit) };
    const packing = packTerrainMasks(masks.slice(1).map(pixels => ({ pixels, clampU: true, clampV: true })), quadLayerWords, previewLayerCount - 1);
    const samplerCount = terrainLayerSamplerCount(layers.length, packing);
    if (scene.getEngine().getCaps().maxTexturesImageUnits < samplerCount) throw new Error(`Native preview requires ${samplerCount} fragment texture samplers.`);
    const positions = layers.map(layer => ({ authoredIndex: layer.index, diffuseIsTransparent: false, diffuse: wrappedDiffuseTexture(diffuse[layer.index]!, layer.texture) }));
    const layerTextures = createTerrainLayerTextures(scene, "Native terrain source-texture candidate", positions, packing, quadGridSize);
    textures.push(...layerTextures.masks);
    layerMaterial = createTerrainLayerMaterial(scene, "Native terrain source-texture candidate · unverified blending", layerTextures,
      layers.map(layer => worldToTextureUvRowPair(layer.worldToTextureRowMajor)), "unlit");
    const material = layerMaterial.material;
    for (const mesh of meshes) await compile(material, mesh);
    const setEnabled = (enabled: boolean) => {
      if (disposed || !committed) return;
      for (const entry of original) if (!entry.mesh.isDisposed()) {
        if (enabled && entry.mesh.material === entry.material) entry.mesh.material = material;
        else if (!enabled && entry.mesh.material === material) entry.mesh.material = entry.material;
      }
    };
    committed = true; setEnabled(true);
    return { status: "candidate-source-textures", samplerCount, details: [
      "Exact source diffuse UV matrices and PNG pixel bytes through the UE2 terrain layer material; no geometry edits or resampling.",
      `${sectionTerrainQuadLayerBitsAbsentReason}: the section has no quad layer bits, so every layer draws on every quad; unlit, mip0 only.`,
      `${sectionTerrainDiffuseTransparencyUnresolvedReason}: the section has no layer texture programs, so each later layer weight is its AlphaMap alpha alone.`,
    ], setEnabled, dispose };
  } catch (error) { dispose(); throw error; }
}
