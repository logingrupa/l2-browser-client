import { fetchVerifiedNativeResource } from "../../assets/native/fetchVerifiedNativeResource";
import { assetPackageLimits, readAssetPackage, type AssetPackage, type AssetPackageFile } from "../../assets/package/readAssetPackage";
import { nativeMaterialProgramPath } from "../../materials/ue2/babylon/loadNativeMaterial";
import {
  readBooleanField, readColourField, readEnumOrdinal, readNumberField, readReferenceField,
} from "../../materials/ue2/model/materialFieldValues";
import {
  MaterialProgramError, parseMaterialProgram, programField, programNode, type MaterialProgram, type MaterialProgramNode,
} from "../../materials/ue2/model/materialProgram";
import { isPlainRecord } from "./nativeManifestRecordGuards";
import {
  assembleValidatedNativeFlamePlan, buildValidatedNativeFlameGraph, bytesToHex, NativeFlameContractError,
  nativeFlameGlowTextureObject, nativeFlameInactiveShaderFlags, nativeFlameInactiveShaderReferences, nativeFlameModelId,
  nativeFlameSlotRoots, nativeFlameSourceMesh, readNativeFlameBillboardPropertyTag, validateNativeFlamePngHeader,
  type NativeFlameColor, type NativeFlameNodeReader, type NativeFlamePlan, type NativeFlameTexture,
} from "./nativeFlameGraphContract";
import { prepareNativeFlameGraph } from "./nativeMaterialGraph";
import type { NativeModelInstance, NativeModelPlacement } from "./nativeModelPlacements";
import type { NativeTileChunkManifest, NativeTileChunkPlacement } from "./nativeTileChunkManifest";
import type { NativeTileManifest } from "./nativeTileManifest";
import { decodeNativeJsonResource } from "./nativeWorldGeometry";
import { fetchStaticMeshMaterialsListing, joinStaticMeshSlot } from "./staticMeshLibraryMaterials";

export const nativeFlameBillboardTagMissingReason = "native-flame-billboard-tag-missing";

const maximumProgramBytes = 4 * 1024 * 1024;

interface NativeTileFlameModelArchive {
  readonly archive: string;
  readonly archiveSha256: string;
}

export interface NativeTileFlameChunk {
  readonly cellId: string;
  readonly tileId: string;
  readonly instances: readonly NativeModelInstance<NativeTileChunkPlacement>[];
}

type NativeTileFlameTileSourceResult =
  | { readonly kind: "source"; readonly tileId: string; readonly tileManifest: NativeTileManifest; readonly flameModelArchive: NativeTileFlameModelArchive }
  | { readonly kind: "gap"; readonly reason: string }
  | { readonly kind: "absent" };

interface NativeTileFlameChunkListener {
  chunkLoaded(chunk: NativeTileFlameChunk): void;
  chunkDisposed(cellId: string): void;
}

export interface NativeTileFlameSource {
  declaredPlacementIds(): readonly string[];
  tileSource(tileId: string): NativeTileFlameTileSourceResult;
  residentChunks(): readonly NativeTileFlameChunk[];
  subscribeChunkEvents(listener: NativeTileFlameChunkListener): () => void;
  releaseToStaticMeshMaterials(tileId?: string): void;
}

type TileFlamePlanResult =
  | { readonly kind: "plan"; readonly plan: NativeFlamePlan; readonly slotProgramIds: readonly [string, string] | null }
  | { readonly kind: "gap"; readonly reason: string };

type TileFlameSlotProgramIdsResult =
  | { readonly kind: "programs"; readonly slotProgramIds: readonly [string, string] }
  | { readonly kind: "gap"; readonly reason: string };

type TileFlameDeclarationsResult =
  | { readonly kind: "ok"; readonly flameModelArchive: NativeTileFlameModelArchive | null; readonly declaredPlacementIds: readonly string[] }
  | { readonly kind: "gap"; readonly reason: string };

function failTileFlameGap(reason: string): never {
  throw new NativeFlameContractError(reason);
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

export function tileFlameDeclarations(chunks: readonly Partial<Pick<NativeTileChunkManifest, "models">>[]): TileFlameDeclarationsResult {
  let flameModelArchive: NativeTileFlameModelArchive | null = null;
  const declaredPlacementIds: string[] = [];
  for (const chunk of chunks) {
    for (const model of chunk.models ?? []) {
      if (model.id !== nativeFlameModelId) continue;
      if (flameModelArchive !== null && flameModelArchive.archiveSha256 !== model.archiveSha256) {
        return { kind: "gap", reason: `Native tile lists flame model ${model.id} with two archives.` };
      }
      flameModelArchive ??= { archive: model.archive, archiveSha256: model.archiveSha256 };
      for (const placement of model.placements) declaredPlacementIds.push(placement.id);
    }
  }
  return { kind: "ok", flameModelArchive, declaredPlacementIds };
}

function readArchiveBillboardFlag(asset: AssetPackage): boolean {
  const provenanceBytes = asset.files.get("provenance.json");
  requireTileFlameGap(provenanceBytes !== undefined, `${nativeFlameBillboardTagMissingReason}: provenance.json is absent from ${asset.manifest.id}.`);
  let provenance: unknown;
  try {
    provenance = decodeNativeJsonResource(provenanceBytes, "Native flame provenance");
  } catch (error) {
    failTileFlameGap(`${nativeFlameBillboardTagMissingReason}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const metadata = isPlainRecord(provenance) && isPlainRecord(provenance.metadata) ? provenance.metadata : null;
  const staticMaterials = metadata !== null && isPlainRecord(metadata.nativeStaticMaterials) ? metadata.nativeStaticMaterials : null;
  const propertyTags = staticMaterials !== null && Array.isArray(staticMaterials.meshPropertyTags) ? staticMaterials.meshPropertyTags : null;
  requireTileFlameGap(propertyTags !== null, `${nativeFlameBillboardTagMissingReason}: provenance holds no nativeStaticMaterials.meshPropertyTags.`);
  return readNativeFlameBillboardPropertyTag(propertyTags, failTileFlameGap, `${nativeFlameBillboardTagMissingReason}: `);
}

function readNodeReference(node: MaterialProgramNode, fieldName: string): string | null {
  const reference = readReferenceField(node, fieldName);
  if (reference.kind === "none") return null;
  if (reference.kind === "external") failTileFlameGap(`${node.id}.${fieldName} is an unresolved external reference ${reference.object}.`);
  return reference.nodeId;
}

function readDefaultMaterialObject(node: MaterialProgramNode): string | null {
  const value = programField(node, "DefaultMaterial")?.value;
  if (!isPlainRecord(value)) return null;
  if (typeof value.object === "string") return value.object;
  if (typeof value.externalObject === "string") return value.externalObject;
  return null;
}

function readFadeColor(node: MaterialProgramNode, fieldName: string): NativeFlameColor {
  const units = readColourField(node, fieldName);
  const rgbaBytes: readonly [number, number, number, number] = [
    Math.round(units[0] * 255), Math.round(units[1] * 255), Math.round(units[2] * 255), Math.round(units[3] * 255),
  ];
  const rawField = programField(node, fieldName)?.value;
  const bgraHex = isPlainRecord(rawField) && typeof rawField.rawHex === "string"
    ? rawField.rawHex
    : bytesToHex(Uint8Array.of(rgbaBytes[2], rgbaBytes[1], rgbaBytes[0], rgbaBytes[3]));
  return { bgraHex, rgbaBytes };
}

function reviewedProgramNode(program: MaterialProgram, nodeId: string, expectedClass: string): MaterialProgramNode {
  const node = programNode(program, nodeId);
  requireTileFlameGap(node.class === expectedClass && node.status === "reviewed", `${nodeId} is not a reviewed ${expectedClass}.`);
  return node;
}

async function fetchTileMaterialProgram(programMaterialId: string, signal: AbortSignal): Promise<MaterialProgram> {
  const resourcePath = nativeMaterialProgramPath(programMaterialId);
  const bytes = await fetchVerifiedNativeResource(resourcePath, programMaterialId, signal);
  requireTileFlameIntegrity(bytes.byteLength <= maximumProgramBytes, `Material program ${resourcePath} exceeds ${maximumProgramBytes} bytes.`);
  try {
    return parseMaterialProgram(decodeNativeJsonResource(bytes, `Material program ${resourcePath}`));
  } catch (error) {
    failTileFlameGap(error instanceof Error ? error.message : String(error));
  }
}

export async function resolveTileFlameSlotProgramIds(
  tileManifest: NativeTileManifest, signal: AbortSignal,
): Promise<TileFlameSlotProgramIdsResult> {
  const loaded = await fetchStaticMeshMaterialsListing(tileManifest, signal);
  if (loaded.listing === null) return { kind: "gap", reason: loaded.gap };
  const slotZeroJoin = joinStaticMeshSlot(loaded.listing, nativeFlameSlotRoots[0]);
  if (slotZeroJoin.kind === "gap") return { kind: "gap", reason: `${nativeFlameSlotRoots[0]}: ${slotZeroJoin.reasons.join(", ")}` };
  const slotOneJoin = joinStaticMeshSlot(loaded.listing, nativeFlameSlotRoots[1]);
  if (slotOneJoin.kind === "gap") return { kind: "gap", reason: `${nativeFlameSlotRoots[1]}: ${slotOneJoin.reasons.join(", ")}` };
  return { kind: "programs", slotProgramIds: [slotZeroJoin.programMaterialId, slotOneJoin.programMaterialId] };
}

export async function prepareNativeTileFlamePlan(
  tileManifest: NativeTileManifest, flameModelArchive: NativeTileFlameModelArchive, signal: AbortSignal,
): Promise<TileFlamePlanResult> {
  const archiveBytes = await fetchVerifiedNativeResource(flameModelArchive.archive, flameModelArchive.archiveSha256, signal);
  requireTileFlameIntegrity(archiveBytes.byteLength <= assetPackageLimits.archiveBytes, `Flame model archive exceeds ${assetPackageLimits.archiveBytes} bytes.`);
  const asset = await readAssetPackage(archiveBytes);
  signal.throwIfAborted();
  requireTileFlameIntegrity(asset.manifest.id === nativeFlameModelId && asset.manifest.source.object === nativeFlameSourceMesh, `Archive ${flameModelArchive.archive} is not ${nativeFlameModelId}.`);
  try {
    if (asset.files.has("native-materials/graph.json")) {
      const plan = await prepareNativeFlameGraph(asset);
      requireTileFlameGap(plan.billboard, "bUseBillBoard is false for tile flame model.");
      return { kind: "plan", plan, slotProgramIds: null };
    }
    const billboard = readArchiveBillboardFlag(asset);
    requireTileFlameGap(billboard, "bUseBillBoard is false for tile flame model.");
    const slotPrograms = await resolveTileFlameSlotProgramIds(tileManifest, signal);
    if (slotPrograms.kind === "gap") return slotPrograms;
    const [slotZeroProgramId, slotOneProgramId] = slotPrograms.slotProgramIds;
    const [slotZeroProgram, slotOneProgram] = await Promise.all([
      fetchTileMaterialProgram(slotZeroProgramId, signal),
      fetchTileMaterialProgram(slotOneProgramId, signal),
    ]);
    for (const [slot, program] of [[0, slotZeroProgram], [1, slotOneProgram]] as const) {
      const rootName = nativeFlameSlotRoots[slot];
      requireTileFlameGap(program.root === rootName, `program root ${program.root} does not match ${rootName}.`);
      requireTileFlameGap(program.gapReasons.length === 0, `program ${rootName} has gap reasons: ${program.gapReasons.join(", ")}.`);
    }
    const reader: NativeFlameNodeReader<NativeFlameTexture> = {
      readShaderNode(slot, rootName) {
        const node = reviewedProgramNode(slot === 0 ? slotZeroProgram : slotOneProgram, rootName, "Engine.Shader");
        return {
          defaultMaterial: readDefaultMaterialObject(node),
          diffuse: readNodeReference(node, "Diffuse"),
          inactiveReferences: Object.fromEntries(nativeFlameInactiveShaderReferences.map(fieldName => [fieldName, readNodeReference(node, fieldName)])),
          inactiveFlags: Object.fromEntries(nativeFlameInactiveShaderFlags.map(fieldName => [fieldName, readBooleanField(node, fieldName)])),
          outputBlending: readEnumOrdinal(node, "OutputBlending"),
          twoSided: readBooleanField(node, "TwoSided"),
          zWrite: readBooleanField(node, "ZWrite"),
          alphaTest: readBooleanField(node, "AlphaTest"),
          alphaRef: readNumberField(node, "AlphaRef"),
        };
      },
      readCombinerNode(objectName) {
        const node = reviewedProgramNode(slotOneProgram, objectName, "Engine.Combiner");
        return {
          defaultMaterial: readDefaultMaterialObject(node),
          material1: readNodeReference(node, "Material1"),
          material2: readNodeReference(node, "Material2"),
          mask: readNodeReference(node, "Mask"),
          fallbackMaterial: readNodeReference(node, "FallbackMaterial"),
          combineOperation: readEnumOrdinal(node, "CombineOperation"),
          alphaOperation: readEnumOrdinal(node, "AlphaOperation"),
          modulate2X: readBooleanField(node, "Modulate2X"),
          modulate4X: readBooleanField(node, "Modulate4X"),
          invertMask: readBooleanField(node, "InvertMask"),
        };
      },
      readFadeNode(objectName) {
        const node = reviewedProgramNode(slotOneProgram, objectName, "Engine.FadeColor");
        return {
          defaultMaterial: readDefaultMaterialObject(node),
          fallbackMaterial: readNodeReference(node, "FallbackMaterial"),
          color1: readFadeColor(node, "Color1"),
          color2: readFadeColor(node, "Color2"),
          colorFadeType: readEnumOrdinal(node, "ColorFadeType"),
          fadePeriod: readNumberField(node, "FadePeriod"),
          fadePhase: readNumberField(node, "FadePhase"),
        };
      },
      readTextureNode(objectName) {
        const program = objectName === nativeFlameGlowTextureObject ? slotOneProgram : slotZeroProgram;
        const node = reviewedProgramNode(program, objectName, "Engine.Texture");
        requireTileFlameGap(node.image !== null, `${objectName} pins no PNG texture image.`);
        const image: AssetPackageFile = { path: node.image.path, sha256: node.image.sha256, bytes: node.image.bytes, mime: "image/png" };
        return {
          defaultMaterial: readDefaultMaterialObject(node),
          fallbackMaterial: readNodeReference(node, "FallbackMaterial"),
          detail: readNodeReference(node, "Detail"),
          masked: readBooleanField(node, "bMasked"),
          alphaTexture: readBooleanField(node, "bAlphaTexture"),
          twoSided: readBooleanField(node, "bTwoSided"),
          uBits: readNumberField(node, "UBits"),
          vBits: readNumberField(node, "VBits"),
          uClamp: readNumberField(node, "UClamp"),
          vClamp: readNumberField(node, "VClamp"),
          animNext: readNodeReference(node, "AnimNext"),
          minFrameRate: programField(node, "MinFrameRate") !== null ? readNumberField(node, "MinFrameRate") : 0,
          maxFrameRate: programField(node, "MaxFrameRate") !== null ? readNumberField(node, "MaxFrameRate") : 0,
          totalFrameNum: programField(node, "TotalFrameNum") !== null ? readNumberField(node, "TotalFrameNum") : 0,
          texture: {
            object: objectName, width: readNumberField(node, "USize"), height: readNumberField(node, "VSize"),
            format: readEnumOrdinal(node, "Format"), uClampMode: readEnumOrdinal(node, "UClampMode"),
            vClampMode: readEnumOrdinal(node, "VClampMode"), image,
          },
        };
      },
    };
    const built = buildValidatedNativeFlameGraph(reader, failTileFlameGap);
    const uniqueTextures = new Map<string, NativeFlameTexture>();
    for (const texture of [...built.animation.frames, built.glow]) {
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
    const plan = assembleValidatedNativeFlamePlan(built, {
      graph: null,
      slotGraphSha256s: [slotZeroProgram.graphSha256, slotOneProgram.graphSha256],
      billboard,
      resources,
      provenance: {
        graph: {
          slotZeroProgram: slotZeroProgramId, slotOneProgram: slotOneProgramId,
          slotZeroGraphSha256: slotZeroProgram.graphSha256, slotOneGraphSha256: slotOneProgram.graphSha256,
        },
        classes: new Map(), nodes: new Map(),
      },
    });
    return { kind: "plan", plan, slotProgramIds: [slotZeroProgramId, slotOneProgramId] };
  } catch (error) {
    if (error instanceof NativeFlameContractError || error instanceof MaterialProgramError) {
      return { kind: "gap", reason: error.message };
    }
    throw error;
  }
}
