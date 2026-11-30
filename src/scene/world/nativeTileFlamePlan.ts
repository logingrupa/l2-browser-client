import { fetchVerifiedNativeResource } from "../../assets/native/fetchVerifiedNativeResource";
import { assetPackageLimits, readAssetPackage, type AssetPackage, type AssetPackageFile } from "../../assets/package/readAssetPackage";
import { nativeMaterialProgramPath } from "../../materials/ue2/babylon/loadNativeMaterial";
import {
  readBooleanField, readColourField, readEnumOrdinal, readNumberField, readReferenceField,
} from "../../materials/ue2/model/materialFieldValues";
import {
  parseMaterialProgram, programField, programNode, type MaterialProgram, type MaterialProgramNode,
} from "../../materials/ue2/model/materialProgram";
import { isPlainRecord } from "./nativeManifestRecordGuards";
import {
  nativeFlameExpectedDefaultMaterial, nativeFlameExpectedShaderBlending, nativeFlameExpectedTextureFormat, nativeFlameFirstFrameObject,
  nativeFlameGlowCombinerObject, nativeFlameGlowFadeObject, nativeFlameGlowTextureObject, nativeFlameInactiveShaderFlags,
  nativeFlameInactiveShaderReferences, nativeFlameMaximumAnimationFrames, nativeFlameModelId, nativeFlameSlotRoots, nativeFlameSourceMesh,
  nativeFlameTexturePrefix, prepareNativeFlameGraph, validateNativeFlamePlanContract, validateNativeFlamePngHeader,
  type NativeFlameColor, type NativeFlamePlan, type NativeFlameShader, type NativeFlameTexture,
} from "./nativeMaterialGraph";
import type { NativeModelInstance, NativeModelPlacement } from "./nativeModelPlacements";
import type { NativeTileChunkManifest, NativeTileChunkPlacement } from "./nativeTileChunkManifest";
import type { NativeTileManifest } from "./nativeTileManifest";
import { decodeNativeJsonResource } from "./nativeWorldGeometry";
import { joinStaticMeshSlot, loadStaticMeshMaterialsListing } from "./staticMeshLibraryMaterials";

export const nativeFlameBillboardTagMissingReason = "native-flame-billboard-tag-missing";

const maximumProgramBytes = 4 * 1024 * 1024;
const booleanPropertyTagType = 3;

export interface NativeTileFlameModelArchive {
  readonly archive: string;
  readonly archiveSha256: string;
}

export interface NativeTileFlameChunk {
  readonly cellId: string;
  readonly tileId: string;
  readonly instances: readonly NativeModelInstance<NativeTileChunkPlacement>[];
}

export interface NativeTileFlameTileSource {
  readonly tileId: string;
  readonly tileManifest: NativeTileManifest;
  readonly flameModelArchive: NativeTileFlameModelArchive;
}

export interface NativeTileFlameChunkListener {
  chunkLoaded(chunk: NativeTileFlameChunk): void;
  chunkDisposed(cellId: string): void;
}

export interface NativeTileFlameSource {
  declaredPlacementIds(): readonly string[];
  tileSource(tileId: string): NativeTileFlameTileSource | null;
  residentChunks(): readonly NativeTileFlameChunk[];
  subscribeChunkEvents(listener: NativeTileFlameChunkListener): () => void;
  releaseToStaticMeshMaterials(tileId?: string): void;
}

export type NativeTileFlamePlanResult =
  | { readonly kind: "plan"; readonly plan: NativeFlamePlan; readonly slotProgramIds: readonly [string, string] | null }
  | { readonly kind: "gap"; readonly reason: string };

export type NativeTileFlameSlotProgramIdsResult =
  | { readonly kind: "programs"; readonly slotProgramIds: readonly [string, string] }
  | { readonly kind: "gap"; readonly reason: string };

class TileFlamePlanGapError extends Error {
  constructor(readonly gapReason: string) {
    super(gapReason);
  }
}

function failTileFlameGap(reason: string): never {
  throw new TileFlamePlanGapError(reason);
}

function requireTileFlameGap(condition: unknown, reason: string): asserts condition {
  if (!condition) failTileFlameGap(reason);
}

function requireTileFlameIntegrity(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Native tile flame plan: ${message}`);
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

function readArchiveBillboardFlag(asset: AssetPackage): boolean {
  const provenanceBytes = asset.files.get("provenance.json");
  requireTileFlameGap(provenanceBytes !== undefined, `${nativeFlameBillboardTagMissingReason}: provenance.json is absent from ${asset.manifest.id}.`);
  const provenance = decodeNativeJsonResource(provenanceBytes, "Native flame provenance");
  const metadata = isPlainRecord(provenance) && isPlainRecord(provenance.metadata) ? provenance.metadata : null;
  const staticMaterials = metadata !== null && isPlainRecord(metadata.nativeStaticMaterials) ? metadata.nativeStaticMaterials : null;
  const propertyTags = staticMaterials !== null && Array.isArray(staticMaterials.meshPropertyTags) ? staticMaterials.meshPropertyTags : null;
  requireTileFlameGap(propertyTags !== null, `${nativeFlameBillboardTagMissingReason}: provenance holds no nativeStaticMaterials.meshPropertyTags.`);
  const billboardTags = propertyTags.filter(tag => isPlainRecord(tag) && tag.name === "bUseBillBoard");
  requireTileFlameGap(
    billboardTags.length === 1 && isPlainRecord(billboardTags[0]) && billboardTags[0].type === booleanPropertyTagType
      && billboardTags[0].status === "decoded" && typeof billboardTags[0].value === "boolean",
    `${nativeFlameBillboardTagMissingReason}: bUseBillBoard tag is missing or ambiguous in provenance.json.`,
  );
  return billboardTags[0].value;
}

function readNodeReference(node: MaterialProgramNode, fieldName: string): string | null {
  const reference = readReferenceField(node, fieldName);
  if (reference.kind === "none") return null;
  if (reference.kind === "external") failTileFlameGap(`${node.id}.${fieldName} is an unresolved external reference ${reference.object}.`);
  return reference.nodeId;
}

function requireExpectedDefaultMaterial(node: MaterialProgramNode): void {
  const value = programField(node, "DefaultMaterial")?.value;
  const isExpectedObject = isPlainRecord(value)
    && (value.object === nativeFlameExpectedDefaultMaterial || value.externalObject === nativeFlameExpectedDefaultMaterial);
  requireTileFlameGap(isExpectedObject, `${node.id}.DefaultMaterial differs from ${nativeFlameExpectedDefaultMaterial}.`);
}

function requireInactiveShaderFields(node: MaterialProgramNode): void {
  for (const fieldName of nativeFlameInactiveShaderReferences) {
    requireTileFlameGap(readNodeReference(node, fieldName) === null, `${node.id}.${fieldName} is active and unsupported.`);
  }
  for (const fieldName of nativeFlameInactiveShaderFlags) {
    requireTileFlameGap(!readBooleanField(node, fieldName), `${node.id}.${fieldName} is active and unsupported.`);
  }
}

function readFlameShaderNode(program: MaterialProgram, slot: 0 | 1, expectedDiffuse: string): NativeFlameShader {
  const rootName = nativeFlameSlotRoots[slot];
  requireTileFlameGap(program.root === rootName, `program root ${program.root} does not match ${rootName}.`);
  requireTileFlameGap(program.gapReasons.length === 0, `program ${rootName} has gap reasons: ${program.gapReasons.join(", ")}.`);
  const node = programNode(program, rootName);
  requireTileFlameGap(node.class === "Engine.Shader" && node.status === "reviewed", `${rootName} is not a reviewed Engine.Shader.`);
  requireExpectedDefaultMaterial(node);
  requireInactiveShaderFields(node);
  const diffuse = readNodeReference(node, "Diffuse");
  requireTileFlameGap(diffuse === expectedDiffuse, `${rootName}.Diffuse is ${String(diffuse)}, expected ${expectedDiffuse}.`);
  const outputBlending = readEnumOrdinal(node, "OutputBlending");
  const expectedBlending = nativeFlameExpectedShaderBlending[slot];
  requireTileFlameGap(outputBlending === expectedBlending, `${rootName}.OutputBlending is ${outputBlending}, expected ${expectedBlending}.`);
  const alphaRef = readNumberField(node, "AlphaRef");
  requireTileFlameGap(Number.isInteger(alphaRef) && alphaRef >= 0 && alphaRef <= 255, `${rootName}.AlphaRef is out of range.`);
  return {
    slot, object: rootName, diffuse, outputBlending, twoSided: readBooleanField(node, "TwoSided"),
    zWrite: readBooleanField(node, "ZWrite"), alphaTest: readBooleanField(node, "AlphaTest"), alphaRef,
  };
}

function readFlameTextureNode(program: MaterialProgram, nodeId: string, expectedFormat: number): { readonly texture: NativeFlameTexture; readonly node: MaterialProgramNode } {
  const node = programNode(program, nodeId);
  requireTileFlameGap(node.class === "Engine.Texture" && node.status === "reviewed", `${nodeId} is not a reviewed Engine.Texture.`);
  requireTileFlameGap(node.image !== null, `${nodeId} pins no PNG texture image.`);
  requireExpectedDefaultMaterial(node);
  requireTileFlameGap(readNodeReference(node, "FallbackMaterial") === null && readNodeReference(node, "Detail") === null, `${nodeId} has an unsupported fallback or detail reference.`);
  requireTileFlameGap(!readBooleanField(node, "bMasked") && !readBooleanField(node, "bAlphaTexture") && !readBooleanField(node, "bTwoSided"), `${nodeId} has an unsupported texture flag.`);
  const width = readNumberField(node, "USize"), height = readNumberField(node, "VSize");
  const uBits = readNumberField(node, "UBits"), vBits = readNumberField(node, "VBits");
  const uClamp = readNumberField(node, "UClamp"), vClamp = readNumberField(node, "VClamp");
  const format = readEnumOrdinal(node, "Format");
  const uClampMode = readEnumOrdinal(node, "UClampMode"), vClampMode = readEnumOrdinal(node, "VClampMode");
  requireTileFlameGap(
    Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0
      && Number.isInteger(uBits) && uBits >= 0 && uBits <= 13 && 2 ** uBits === width
      && Number.isInteger(vBits) && vBits >= 0 && vBits <= 13 && 2 ** vBits === height
      && uClamp === width && vClamp === height && format === expectedFormat
      && (uClampMode === 0 || uClampMode === 1) && (vClampMode === 0 || vClampMode === 1),
    `${nodeId} texture dimensions, format or clamp mode is unsupported.`,
  );
  const image: AssetPackageFile = { path: node.image.path, sha256: node.image.sha256, bytes: node.image.bytes, mime: "image/png" };
  return { texture: { object: nodeId, width, height, format, uClampMode, vClampMode, image }, node };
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
  requireTileFlameIntegrity(bytes.byteLength <= maximumProgramBytes, `Material program ${resourcePath} exceeds ${maximumProgramBytes} bytes.`);
  return parseMaterialProgram(decodeNativeJsonResource(bytes, `Material program ${resourcePath}`));
}

export async function resolveTileFlameSlotProgramIds(
  tileManifest: NativeTileManifest, signal: AbortSignal,
): Promise<NativeTileFlameSlotProgramIdsResult> {
  const staticMeshMaterials = await loadStaticMeshMaterialsListing(tileManifest, signal);
  if (staticMeshMaterials.listing === null) {
    return { kind: "gap", reason: staticMeshMaterials.gap ?? "static-mesh-materials-resource-absent" };
  }
  const slotZeroJoin = joinStaticMeshSlot(staticMeshMaterials.listing, nativeFlameSlotRoots[0]);
  if (slotZeroJoin.kind === "gap") {
    return { kind: "gap", reason: `${nativeFlameSlotRoots[0]}: ${slotZeroJoin.reasons.join(", ")}` };
  }
  const slotOneJoin = joinStaticMeshSlot(staticMeshMaterials.listing, nativeFlameSlotRoots[1]);
  if (slotOneJoin.kind === "gap") {
    return { kind: "gap", reason: `${nativeFlameSlotRoots[1]}: ${slotOneJoin.reasons.join(", ")}` };
  }
  return { kind: "programs", slotProgramIds: [slotZeroJoin.programMaterialId, slotOneJoin.programMaterialId] };
}

export async function prepareNativeTileFlamePlan(
  tileManifest: NativeTileManifest, flameModelArchive: NativeTileFlameModelArchive, signal: AbortSignal,
): Promise<NativeTileFlamePlanResult> {
  const archiveBytes = await fetchVerifiedNativeResource(flameModelArchive.archive, flameModelArchive.archiveSha256, signal);
  requireTileFlameIntegrity(archiveBytes.byteLength <= assetPackageLimits.archiveBytes, `Flame model archive exceeds ${assetPackageLimits.archiveBytes} bytes.`);
  const asset = await readAssetPackage(archiveBytes);
  signal.throwIfAborted();
  requireTileFlameIntegrity(asset.manifest.id === nativeFlameModelId && asset.manifest.source.object === nativeFlameSourceMesh, `Archive ${flameModelArchive.archive} is not ${nativeFlameModelId}.`);
  if (asset.files.has("native-materials/graph.json")) {
    return { kind: "plan", plan: await prepareNativeFlameGraph(asset), slotProgramIds: null };
  }
  try {
    const billboard = readArchiveBillboardFlag(asset);
    requireTileFlameGap(billboard, "bUseBillBoard is false for tile flame model.");
    const slotPrograms = await resolveTileFlameSlotProgramIds(tileManifest, signal);
    if (slotPrograms.kind === "gap") return slotPrograms;
    const [slotZeroProgramId, slotOneProgramId] = slotPrograms.slotProgramIds;
    const [slotZeroProgram, slotOneProgram] = await Promise.all([
      fetchTileMaterialProgram(slotZeroProgramId, signal),
      fetchTileMaterialProgram(slotOneProgramId, signal),
    ]);
    const slotZeroShader = readFlameShaderNode(slotZeroProgram, 0, nativeFlameFirstFrameObject);
    const slotOneShader = readFlameShaderNode(slotOneProgram, 1, nativeFlameGlowCombinerObject);
    const frames: NativeFlameTexture[] = [];
    const visitedFrames = new Set<string>();
    let nextFrame: string | null = nativeFlameFirstFrameObject;
    let firstFrameNode: MaterialProgramNode | null = null;
    while (nextFrame !== null) {
      const expectedFrame = `${nativeFlameTexturePrefix}de_fire_${String(frames.length).padStart(4, "0")}`;
      requireTileFlameGap(frames.length < nativeFlameMaximumAnimationFrames && !visitedFrames.has(nextFrame) && nextFrame === expectedFrame, `AnimNext chain differs at ${nextFrame}.`);
      visitedFrames.add(nextFrame);
      const frame = readFlameTextureNode(slotZeroProgram, nextFrame, nativeFlameExpectedTextureFormat.animation);
      firstFrameNode ??= frame.node;
      if (frames.length > 0) requireTileFlameGap(frame.texture.width === frames[0]!.width && frame.texture.height === frames[0]!.height, "Animation frame dimensions differ.");
      frames.push(frame.texture);
      nextFrame = readNodeReference(frame.node, "AnimNext");
    }
    requireTileFlameGap(firstFrameNode !== null, "Flame animation chain holds no frames.");
    const totalFrameNum = readNumberField(firstFrameNode, "TotalFrameNum");
    requireTileFlameGap(
      Number.isInteger(totalFrameNum) && totalFrameNum >= 1 && totalFrameNum <= nativeFlameMaximumAnimationFrames && frames.length === totalFrameNum,
      `AnimNext count ${frames.length} differs from TotalFrameNum ${totalFrameNum}.`,
    );
    const animation = { frames, minFrameRate: readNumberField(firstFrameNode, "MinFrameRate"), maxFrameRate: readNumberField(firstFrameNode, "MaxFrameRate"), totalFrameNum };
    const combinerNode = programNode(slotOneProgram, nativeFlameGlowCombinerObject);
    requireTileFlameGap(combinerNode.class === "Engine.Combiner" && combinerNode.status === "reviewed", `${nativeFlameGlowCombinerObject} is not a reviewed Engine.Combiner.`);
    requireExpectedDefaultMaterial(combinerNode);
    requireTileFlameGap(
      readNodeReference(combinerNode, "Material1") === nativeFlameGlowTextureObject
        && readNodeReference(combinerNode, "Material2") === nativeFlameGlowFadeObject
        && readNodeReference(combinerNode, "Mask") === null
        && readNodeReference(combinerNode, "FallbackMaterial") === null,
      `${nativeFlameGlowCombinerObject} dependencies differ from the flame combiner graph.`,
    );
    const combiner = {
      object: nativeFlameGlowCombinerObject, material1: nativeFlameGlowTextureObject, material2: nativeFlameGlowFadeObject, mask: null,
      combineOperation: readEnumOrdinal(combinerNode, "CombineOperation"), alphaOperation: readEnumOrdinal(combinerNode, "AlphaOperation"),
      modulate2X: readBooleanField(combinerNode, "Modulate2X"), modulate4X: readBooleanField(combinerNode, "Modulate4X"),
      invertMask: readBooleanField(combinerNode, "InvertMask"),
    };
    const fadeNode = programNode(slotOneProgram, nativeFlameGlowFadeObject);
    requireTileFlameGap(fadeNode.class === "Engine.FadeColor" && fadeNode.status === "reviewed", `${nativeFlameGlowFadeObject} is not a reviewed Engine.FadeColor.`);
    requireExpectedDefaultMaterial(fadeNode);
    requireTileFlameGap(readNodeReference(fadeNode, "FallbackMaterial") === nativeFlameGlowTextureObject, `${nativeFlameGlowFadeObject}.FallbackMaterial differs from ${nativeFlameGlowTextureObject}.`);
    const fade = {
      object: nativeFlameGlowFadeObject, color1: readFadeColor(fadeNode, "Color1"), color2: readFadeColor(fadeNode, "Color2"),
      colorFadeType: readEnumOrdinal(fadeNode, "ColorFadeType"), fadePeriod: readNumberField(fadeNode, "FadePeriod"),
      fadePhase: readNumberField(fadeNode, "FadePhase"),
    };
    const glow = readFlameTextureNode(slotOneProgram, nativeFlameGlowTextureObject, nativeFlameExpectedTextureFormat.glow);
    requireTileFlameGap(readNodeReference(glow.node, "AnimNext") === null, "Glow texture must not animate.");
    const uniqueTextures = new Map<string, NativeFlameTexture>();
    for (const texture of [...frames, glow.texture]) {
      if (!uniqueTextures.has(texture.image.path)) uniqueTextures.set(texture.image.path, texture);
    }
    const fetchedEntries = await Promise.all([...uniqueTextures.values()].map(async texture => {
      const pngBytes = await fetchVerifiedNativeResource(texture.image.path, texture.image.sha256, signal, texture.image.bytes);
      validateNativeFlamePngHeader(pngBytes, texture.width, texture.height, message => {
        throw new Error(`Native tile flame plan: ${texture.object}: ${message}`);
      });
      return [texture.image.path, pngBytes] as const;
    }));
    const resources = new Map<string, Uint8Array>(fetchedEntries);
    const plan: NativeFlamePlan = {
      modelId: nativeFlameModelId, sourceMesh: nativeFlameSourceMesh, graph: null,
      slotGraphSha256s: [slotZeroProgram.graphSha256, slotOneProgram.graphSha256], billboard,
      shaders: [slotZeroShader, slotOneShader], animation, glow: glow.texture, fade, combiner, resources,
      provenance: {
        graph: {
          slotZeroProgram: slotZeroProgramId, slotOneProgram: slotOneProgramId,
          slotZeroGraphSha256: slotZeroProgram.graphSha256, slotOneGraphSha256: slotOneProgram.graphSha256,
        },
        classes: new Map(), nodes: new Map(),
      },
    };
    validateNativeFlamePlanContract(plan, failTileFlameGap);
    return { kind: "plan", plan, slotProgramIds: [slotZeroProgramId, slotOneProgramId] };
  } catch (error) {
    if (error instanceof TileFlamePlanGapError) return { kind: "gap", reason: error.gapReason };
    throw error;
  }
}
