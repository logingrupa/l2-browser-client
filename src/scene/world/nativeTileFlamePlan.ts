import { fetchVerifiedNativeResource } from "../../assets/native/fetchVerifiedNativeResource";
import { assetPackageLimits, readAssetPackage, sha256, type AssetPackage, type AssetPackageFile } from "../../assets/package/readAssetPackage";
import { nativeMaterialProgramPath } from "../../materials/ue2/babylon/loadNativeMaterial";
import {
  readBooleanField, readColourField, readEnumOrdinal, readNumberField, readReferenceField,
} from "../../materials/ue2/model/materialFieldValues";
import {
  parseMaterialProgram, programField, programNode, type MaterialProgram, type MaterialProgramNode,
} from "../../materials/ue2/model/materialProgram";
import { isPlainRecord } from "./nativeManifestRecordGuards";
import {
  prepareNativeFlameGraph, type NativeFlameColor, type NativeFlamePlan, type NativeFlameShader, type NativeFlameTexture,
} from "./nativeMaterialGraph";
import type { NativeModelInstance, NativeModelPlacement } from "./nativeModelPlacements";
import type { NativeTileChunkManifest, NativeTileChunkPlacement } from "./nativeTileChunkManifest";
import type { NativeTileManifest } from "./nativeTileManifest";
import { decodeNativeJsonResource } from "./nativeWorldGeometry";
import { joinStaticMeshSlot, loadStaticMeshMaterialsListing } from "./staticMeshLibraryMaterials";

export const nativeFlameSourceMesh = "FX_E_S.Flameset.Default_Flame01";
export const nativeFlameModelId = `interlude:${nativeFlameSourceMesh}`;
export const nativeFlameSlotRoots = ["FX_E_T.Flameset.Default_Flame_Final", "FX_E_T.Flameset.de_fire_glow_shader"] as const;
export const nativeFlameBillboardTagMissingReason = "native-flame-billboard-tag-missing";

const flameTexturePrefix = "FX_E_T.Flameset.";
const flameFirstFrameObject = `${flameTexturePrefix}de_fire_0000`;
const flameGlowCombinerObject = `${flameTexturePrefix}de_fire_glow_s`;
const flameGlowTextureObject = `${flameTexturePrefix}de_fire_glow`;
const flameGlowFadeObject = `${flameTexturePrefix}FadeColor0`;
const maximumAnimationFrames = 64;
const maximumProgramBytes = 4 * 1024 * 1024;
const booleanPropertyTagType = 3;

export interface NativeTileFlameModelArchive {
  readonly archive: string;
  readonly archiveSha256: string;
}

export interface NativeTileFlameChunk {
  readonly cellId: string;
  readonly tileId: string;
  readonly chunkId: string;
  readonly tileManifest: NativeTileManifest;
  readonly tileManifestSha256: string;
  readonly modelArchive: NativeTileFlameModelArchive | null;
  readonly instances: readonly NativeModelInstance<NativeTileChunkPlacement>[];
}

export interface NativeTileFlameChunkListener {
  chunkLoaded(chunk: NativeTileFlameChunk): void;
  chunkDisposed(cellId: string): void;
}

export interface NativeTileFlameSource {
  readonly tileId: string;
  readonly manifestSha256: string;
  readonly declaredPlacementIds: readonly string[];
  readonly tileManifest: NativeTileManifest;
  readonly flameModelArchive: NativeTileFlameModelArchive | null;
  residentChunks(): readonly NativeTileFlameChunk[];
  subscribeChunkEvents(listener: NativeTileFlameChunkListener): () => void;
}

export function isNativeFlamePlacement(placement: Pick<NativeModelPlacement, "modelId" | "sourceMesh">): boolean {
  return placement.modelId === nativeFlameModelId || placement.sourceMesh === nativeFlameSourceMesh;
}

export function tileFlameDeclarations(chunks: readonly Partial<Pick<NativeTileChunkManifest, "models">>[]): {
  readonly flameModelArchive: NativeTileFlameModelArchive | null;
  readonly declaredPlacementIds: readonly string[];
} {
  let flameModelArchive: NativeTileFlameModelArchive | null = null;
  const declaredPlacementIds: string[] = [];
  for (const chunk of chunks) {
    for (const model of chunk.models ?? []) {
      if (model.id !== nativeFlameModelId) continue;
      if (flameModelArchive !== null && flameModelArchive.archiveSha256 !== model.archiveSha256) {
        throw new Error(`Native tile lists flame model ${model.id} with two archives.`);
      }
      flameModelArchive ??= { archive: model.archive, archiveSha256: model.archiveSha256 };
      for (const placement of model.placements) declaredPlacementIds.push(placement.id);
    }
  }
  return { flameModelArchive, declaredPlacementIds };
}

export function chunkFlameModelArchive(chunkManifest: Partial<Pick<NativeTileChunkManifest, "models">> | undefined): NativeTileFlameModelArchive | null {
  const model = (chunkManifest?.models ?? []).find(entry => entry.id === nativeFlameModelId);
  return model === undefined ? null : { archive: model.archive, archiveSha256: model.archiveSha256 };
}

function requireTileFlame(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Native tile flame plan: ${message}`);
}

function readArchiveBillboardFlag(asset: AssetPackage): boolean {
  const provenanceBytes = asset.files.get("provenance.json");
  requireTileFlame(provenanceBytes !== undefined, `${nativeFlameBillboardTagMissingReason}: provenance.json is absent from ${asset.manifest.id}.`);
  const provenance = decodeNativeJsonResource(provenanceBytes, "Native flame provenance");
  const metadata = isPlainRecord(provenance) && isPlainRecord(provenance.metadata) ? provenance.metadata : null;
  const staticMaterials = metadata !== null && isPlainRecord(metadata.nativeStaticMaterials) ? metadata.nativeStaticMaterials : null;
  const propertyTags = staticMaterials !== null && Array.isArray(staticMaterials.meshPropertyTags) ? staticMaterials.meshPropertyTags : null;
  requireTileFlame(propertyTags !== null, `${nativeFlameBillboardTagMissingReason}: provenance holds no nativeStaticMaterials.meshPropertyTags.`);
  const billboardTags = propertyTags.filter(tag => isPlainRecord(tag) && tag.name === "bUseBillBoard");
  requireTileFlame(
    billboardTags.length === 1 && isPlainRecord(billboardTags[0]) && billboardTags[0].type === booleanPropertyTagType
      && billboardTags[0].status === "decoded" && typeof billboardTags[0].value === "boolean",
    `${nativeFlameBillboardTagMissingReason}: bUseBillBoard tag is missing or ambiguous in provenance.json.`,
  );
  return billboardTags[0].value;
}

function readNodeReference(node: MaterialProgramNode, fieldName: string): string | null {
  const reference = readReferenceField(node, fieldName);
  if (reference.kind === "none") return null;
  if (reference.kind === "external") throw new Error(`Native tile flame plan: ${node.id}.${fieldName} is an unresolved external reference ${reference.object}.`);
  return reference.nodeId;
}

function requireInactiveShaderFields(node: MaterialProgramNode): void {
  const inactiveReferences = ["FallbackMaterial", "Opacity", "Specular", "SpecularityMask", "SelfIllumination", "SelfIlluminationMask", "Detail", "NormalMap"] as const;
  for (const fieldName of inactiveReferences) {
    requireTileFlame(readNodeReference(node, fieldName) === null, `${node.id}.${fieldName} is active and unsupported.`);
  }
  const inactiveFlags = ["Wireframe", "ModulateStaticLighting2X", "PerformLightingOnSpecularPass", "TreatAsTwoSided", "ZWrite", "AlphaTest"] as const;
  for (const fieldName of inactiveFlags) {
    requireTileFlame(!readBooleanField(node, fieldName), `${node.id}.${fieldName} is active and unsupported.`);
  }
}

function readFlameShaderNode(program: MaterialProgram, slot: 0 | 1, expectedDiffuse: string): NativeFlameShader {
  const rootName = nativeFlameSlotRoots[slot];
  requireTileFlame(program.root === rootName, `program root ${program.root} does not match ${rootName}.`);
  requireTileFlame(program.gapReasons.length === 0, `program ${rootName} has gap reasons: ${program.gapReasons.join(", ")}.`);
  const node = programNode(program, rootName);
  requireTileFlame(node.class === "Engine.Shader" && node.status === "reviewed", `${rootName} is not a reviewed Engine.Shader.`);
  requireInactiveShaderFields(node);
  const diffuse = readNodeReference(node, "Diffuse");
  requireTileFlame(diffuse === expectedDiffuse, `${rootName}.Diffuse is ${String(diffuse)}, expected ${expectedDiffuse}.`);
  const outputBlending = readEnumOrdinal(node, "OutputBlending");
  const expectedBlending = slot === 0 ? 5 : 3;
  requireTileFlame(outputBlending === expectedBlending, `${rootName}.OutputBlending is ${outputBlending}, expected ${expectedBlending}.`);
  const alphaRef = readNumberField(node, "AlphaRef");
  requireTileFlame(Number.isInteger(alphaRef) && alphaRef >= 0 && alphaRef <= 255, `${rootName}.AlphaRef is out of range.`);
  return {
    slot, object: rootName, diffuse, outputBlending, twoSided: readBooleanField(node, "TwoSided"),
    zWrite: readBooleanField(node, "ZWrite"), alphaTest: readBooleanField(node, "AlphaTest"), alphaRef,
  };
}

function readFlameTextureNode(program: MaterialProgram, nodeId: string, expectedFormat: number): { readonly texture: NativeFlameTexture; readonly node: MaterialProgramNode } {
  const node = programNode(program, nodeId);
  requireTileFlame(node.class === "Engine.Texture" && node.status === "reviewed", `${nodeId} is not a reviewed Engine.Texture.`);
  requireTileFlame(node.image !== null, `${nodeId} pins no PNG texture image.`);
  requireTileFlame(readNodeReference(node, "FallbackMaterial") === null && readNodeReference(node, "Detail") === null, `${nodeId} has an unsupported fallback or detail reference.`);
  requireTileFlame(!readBooleanField(node, "bMasked") && !readBooleanField(node, "bAlphaTexture") && !readBooleanField(node, "bTwoSided"), `${nodeId} has an unsupported texture flag.`);
  const width = readNumberField(node, "USize"), height = readNumberField(node, "VSize"), format = readEnumOrdinal(node, "Format");
  const uClampMode = readEnumOrdinal(node, "UClampMode"), vClampMode = readEnumOrdinal(node, "VClampMode");
  requireTileFlame(
    Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 && format === expectedFormat
      && (uClampMode === 0 || uClampMode === 1) && (vClampMode === 0 || vClampMode === 1),
    `${nodeId} texture dimensions, format or clamp mode is unsupported.`,
  );
  const image: AssetPackageFile = { path: node.image.path, sha256: node.image.sha256, bytes: node.image.bytes, mime: "image/png" };
  return { texture: { object: nodeId, width, height, format, uClampMode, vClampMode, image, rawExport: image, dds: null, mips: [] }, node };
}

function readFadeColor(node: MaterialProgramNode, fieldName: string): NativeFlameColor {
  const units = readColourField(node, fieldName);
  const rgbaBytes: readonly [number, number, number, number] = [
    Math.round(units[0] * 255), Math.round(units[1] * 255), Math.round(units[2] * 255), Math.round(units[3] * 255),
  ];
  const rawField = programField(node, fieldName)?.value;
  const bgraHex = isPlainRecord(rawField) && typeof rawField.rawHex === "string"
    ? rawField.rawHex
    : [rgbaBytes[2], rgbaBytes[1], rgbaBytes[0], rgbaBytes[3]].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return { bgraHex, rgbaBytes };
}

async function fetchTileMaterialProgram(programMaterialId: string, signal: AbortSignal): Promise<MaterialProgram> {
  const resourcePath = nativeMaterialProgramPath(programMaterialId);
  const bytes = await fetchVerifiedNativeResource(resourcePath, programMaterialId, signal);
  requireTileFlame(bytes.byteLength <= maximumProgramBytes, `Material program ${resourcePath} exceeds ${maximumProgramBytes} bytes.`);
  return parseMaterialProgram(decodeNativeJsonResource(bytes, `Material program ${resourcePath}`));
}

export async function prepareNativeTileFlamePlan(
  tileManifest: NativeTileManifest, flameModelArchive: NativeTileFlameModelArchive, signal: AbortSignal,
): Promise<NativeFlamePlan> {
  const archiveBytes = await fetchVerifiedNativeResource(flameModelArchive.archive, flameModelArchive.archiveSha256, signal);
  requireTileFlame(archiveBytes.byteLength <= assetPackageLimits.archiveBytes, `Flame model archive exceeds ${assetPackageLimits.archiveBytes} bytes.`);
  const asset = await readAssetPackage(archiveBytes);
  signal.throwIfAborted();
  requireTileFlame(asset.manifest.id === nativeFlameModelId && asset.manifest.source.object === nativeFlameSourceMesh, `Archive ${flameModelArchive.archive} is not ${nativeFlameModelId}.`);
  if (asset.files.has("native-materials/graph.json")) return prepareNativeFlameGraph(asset);
  const billboard = readArchiveBillboardFlag(asset);
  const staticMeshMaterials = await loadStaticMeshMaterialsListing(tileManifest, signal);
  requireTileFlame(staticMeshMaterials.listing !== null, staticMeshMaterials.gap ?? "static-mesh-materials-resource-absent");
  const slotZeroJoin = joinStaticMeshSlot(staticMeshMaterials.listing, nativeFlameSlotRoots[0]);
  requireTileFlame(slotZeroJoin.kind === "program", `${nativeFlameSlotRoots[0]}: ${slotZeroJoin.kind === "gap" ? slotZeroJoin.reasons.join(", ") : ""}`);
  const slotOneJoin = joinStaticMeshSlot(staticMeshMaterials.listing, nativeFlameSlotRoots[1]);
  requireTileFlame(slotOneJoin.kind === "program", `${nativeFlameSlotRoots[1]}: ${slotOneJoin.kind === "gap" ? slotOneJoin.reasons.join(", ") : ""}`);
  const [slotZeroProgram, slotOneProgram] = await Promise.all([
    fetchTileMaterialProgram(slotZeroJoin.programMaterialId, signal),
    fetchTileMaterialProgram(slotOneJoin.programMaterialId, signal),
  ]);
  const slotZeroShader = readFlameShaderNode(slotZeroProgram, 0, flameFirstFrameObject);
  const slotOneShader = readFlameShaderNode(slotOneProgram, 1, flameGlowCombinerObject);
  const frames: NativeFlameTexture[] = [];
  const visitedFrames = new Set<string>();
  let nextFrame: string | null = flameFirstFrameObject;
  let firstFrameNode: MaterialProgramNode | null = null;
  while (nextFrame !== null) {
    const expectedFrame = `${flameTexturePrefix}de_fire_${String(frames.length).padStart(4, "0")}`;
    requireTileFlame(frames.length < maximumAnimationFrames && !visitedFrames.has(nextFrame) && nextFrame === expectedFrame, `AnimNext chain differs at ${nextFrame}.`);
    visitedFrames.add(nextFrame);
    const frame = readFlameTextureNode(slotZeroProgram, nextFrame, 3);
    firstFrameNode ??= frame.node;
    if (frames.length > 0) requireTileFlame(frame.texture.width === frames[0]!.width && frame.texture.height === frames[0]!.height, "Animation frame dimensions differ.");
    frames.push(frame.texture);
    nextFrame = readNodeReference(frame.node, "AnimNext");
  }
  requireTileFlame(firstFrameNode !== null, "Flame animation chain holds no frames.");
  const totalFrameNum = readNumberField(firstFrameNode, "TotalFrameNum");
  requireTileFlame(Number.isInteger(totalFrameNum) && frames.length === totalFrameNum, `AnimNext count ${frames.length} differs from TotalFrameNum ${totalFrameNum}.`);
  const animation = { frames, minFrameRate: readNumberField(firstFrameNode, "MinFrameRate"), maxFrameRate: readNumberField(firstFrameNode, "MaxFrameRate"), totalFrameNum };
  const combinerNode = programNode(slotOneProgram, flameGlowCombinerObject);
  requireTileFlame(combinerNode.class === "Engine.Combiner" && combinerNode.status === "reviewed", `${flameGlowCombinerObject} is not a reviewed Engine.Combiner.`);
  requireTileFlame(
    readNodeReference(combinerNode, "Material1") === flameGlowTextureObject
      && readNodeReference(combinerNode, "Material2") === flameGlowFadeObject
      && readNodeReference(combinerNode, "Mask") === null
      && readNodeReference(combinerNode, "FallbackMaterial") === null,
    `${flameGlowCombinerObject} dependencies differ from the flame combiner graph.`,
  );
  const combiner = {
    object: flameGlowCombinerObject, material1: flameGlowTextureObject, material2: flameGlowFadeObject, mask: null,
    combineOperation: readEnumOrdinal(combinerNode, "CombineOperation"), alphaOperation: readEnumOrdinal(combinerNode, "AlphaOperation"),
    modulate2X: readBooleanField(combinerNode, "Modulate2X"), modulate4X: readBooleanField(combinerNode, "Modulate4X"),
    invertMask: readBooleanField(combinerNode, "InvertMask"),
  };
  const fadeNode = programNode(slotOneProgram, flameGlowFadeObject);
  requireTileFlame(fadeNode.class === "Engine.FadeColor" && fadeNode.status === "reviewed", `${flameGlowFadeObject} is not a reviewed Engine.FadeColor.`);
  const fade = {
    object: flameGlowFadeObject, color1: readFadeColor(fadeNode, "Color1"), color2: readFadeColor(fadeNode, "Color2"),
    colorFadeType: readEnumOrdinal(fadeNode, "ColorFadeType"), fadePeriod: readNumberField(fadeNode, "FadePeriod"),
    fadePhase: readNumberField(fadeNode, "FadePhase"),
  };
  const glow = readFlameTextureNode(slotOneProgram, flameGlowTextureObject, 8);
  requireTileFlame(readNodeReference(glow.node, "AnimNext") === null, "Glow texture must not animate.");
  const resources = new Map<string, Uint8Array>();
  for (const texture of [...frames, glow.texture]) {
    if (resources.has(texture.image.path)) continue;
    const pngBytes = await fetchVerifiedNativeResource(texture.image.path, texture.image.sha256, signal, texture.image.bytes);
    resources.set(texture.image.path, pngBytes);
  }
  const graphIdentityBytes = new TextEncoder().encode(`${slotZeroJoin.programMaterialId}:${slotOneJoin.programMaterialId}`);
  const graphSha256 = await sha256(graphIdentityBytes);
  const graph: AssetPackageFile = {
    path: `${nativeMaterialProgramPath(slotZeroJoin.programMaterialId)}+${nativeMaterialProgramPath(slotOneJoin.programMaterialId)}`,
    bytes: graphIdentityBytes.byteLength, sha256: graphSha256, mime: "application/json",
  };
  return {
    modelId: nativeFlameModelId, sourceMesh: nativeFlameSourceMesh, graph, billboard,
    shaders: [slotZeroShader, slotOneShader], animation, glow: glow.texture, fade, combiner, resources,
    provenance: { graph: { slotZeroProgram: slotZeroJoin.programMaterialId, slotOneProgram: slotOneJoin.programMaterialId }, classes: new Map(), nodes: new Map() },
  };
}
