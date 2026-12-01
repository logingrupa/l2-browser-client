import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { fetchVerifiedNativeResource } from "../../assets/native/fetchVerifiedNativeResource";
import { decodeNativeJsonResource } from "./nativeWorldGeometry";
import { hasExactKeys, isPlainRecord, nativeTileSha256Pattern } from "./nativeManifestRecordGuards";
import type { TerrainLayerUvRow, TerrainLayerUvRowPair } from "../../materials/ue2/babylon/terrainLayerMaterial";
import type { NativeTileManifest } from "./nativeTileManifest";
import { parseListedProgramPin } from "./staticMeshLibraryMaterials";
import { terrainMaterialsResourceKind } from "./terrainMaterialsResourceKind";

export interface TerrainLayerListingEntry {
  readonly index: number;
  readonly texture: string;
  readonly textureProgramId: string | null;
  readonly alphaMap: string;
  readonly alphaMapProgramId: string | null;
  readonly rootsPorted: boolean;
  readonly gapReasons: readonly string[];
  readonly drawnQuads: number;
  readonly unresolvedQuads: number;
}

export interface TerrainQuadLayerBitsResource {
  readonly resource: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
}

export interface TerrainMaterialsListing {
  readonly tileId: string;
  readonly layers: readonly TerrainLayerListingEntry[];
  readonly quadLayerBits: TerrainQuadLayerBitsResource;
  readonly unresolvedQuadLayerBits: TerrainQuadLayerBitsResource;
  readonly quadsWithoutLayer: number;
}

export interface TerrainQuadLayerBits {
  readonly width: number;
  readonly height: number;
  readonly drawn: Uint16Array;
  readonly unresolved: Uint16Array;
}

export type TerrainMaterialsLoad =
  | { readonly listing: TerrainMaterialsListing; readonly gap: null }
  | { readonly listing: null; readonly gap: string };

export interface TerrainLayerUvRows {
  readonly index: number;
  readonly texture: string;
  readonly alphaMap: string;
  readonly rowU: TerrainLayerUvRow;
  readonly rowV: TerrainLayerUvRow;
}

export const terrainMaterialsResourceAbsentReason = "terrain-materials-resource-absent";
const listingInvalidReasonPrefix = "terrain-materials-invalid:";
const listingKind = "native-tile-terrain-materials";
const listingSchemaVersion = 2;
const listingFields = ["kind", "schemaVersion", "tileId", "layers", "quadLayerBits", "unresolvedQuadLayerBits", "quadsWithoutLayer", "files"];
const layerFields = ["index", "texture", "textureProgram", "alphaMap", "alphaMapProgram", "useAlpha", "rootsPorted", "gapReasons", "drawnQuads",
  "unresolvedQuads"];
const quadLayerBitsFields = ["resource", "sha256", "bytes", "width", "height"];
const quadLayerBitsResourcePattern = /^\/l2\/native-materials\/terrain-(?:unresolved-)?quad-layer-bits-[a-f0-9]{64}\.bin$/;
const quadLayerBitsBytesPerQuad = 2;
const quadLayerBitCapacity = 16;
const maximumQuadGridSide = 4096;
const maximumTerrainLayers = 32;
const uvRowsMetadataField = "nativeTerrainLayerUvRows";
const matrixRowCount = 4;

function listingError(label: string, problem: string): never {
  throw new Error(`${label} ${problem}`);
}

const isLayerIndex = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < maximumTerrainLayers;
const isObjectName = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isGridSide = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= maximumQuadGridSide;

function parseQuadLayerBitsResource(value: unknown, label: string): TerrainQuadLayerBitsResource {
  if (!hasExactKeys(value, quadLayerBitsFields) || typeof value.resource !== "string" || !quadLayerBitsResourcePattern.test(value.resource) ||
    typeof value.sha256 !== "string" || !nativeTileSha256Pattern.test(value.sha256) || !value.resource.includes(value.sha256) ||
    !isGridSide(value.width) || !isGridSide(value.height) || value.bytes !== value.width * value.height * quadLayerBitsBytesPerQuad) {
    listingError(label, `must hold exactly ${quadLayerBitsFields.join(", ")} for a hash-addressed uint16 quad grid.`);
  }
  return { resource: value.resource, sha256: value.sha256, bytes: value.bytes as number, width: value.width, height: value.height };
}

function parseLayerEntry(value: unknown, label: string): TerrainLayerListingEntry {
  if (!hasExactKeys(value, layerFields) || !isLayerIndex(value.index) || !isObjectName(value.texture) || !isObjectName(value.alphaMap)) {
    listingError(label, `layers must hold exactly ${layerFields.join(", ")} with a layer index and two object names.`);
  }
  const entryLabel = `${label} layer ${value.index}`;
  if (typeof value.useAlpha !== "boolean" || typeof value.rootsPorted !== "boolean") listingError(entryLabel, "useAlpha and rootsPorted must be booleans.");
  if (!Array.isArray(value.gapReasons) || !value.gapReasons.every(reason => typeof reason === "string" && reason)) {
    listingError(entryLabel, "gapReasons must be a list of reasons.");
  }
  const textureProgramId = parseListedProgramPin(value.textureProgram, entryLabel);
  const alphaMapProgramId = parseListedProgramPin(value.alphaMapProgram, entryLabel);
  if (value.rootsPorted && (textureProgramId === null || alphaMapProgramId === null)) listingError(entryLabel, "names ported roots without both programs.");
  if (!value.rootsPorted && value.gapReasons.length === 0) listingError(entryLabel, "names unported roots without a gap reason.");
  if (!isCount(value.drawnQuads) || !isCount(value.unresolvedQuads) || value.drawnQuads + value.unresolvedQuads === 0) {
    listingError(entryLabel, "drawnQuads and unresolvedQuads must be counts of which at least one is above 0.");
  }
  return { index: value.index, texture: value.texture, textureProgramId, alphaMap: value.alphaMap, alphaMapProgramId, rootsPorted: value.rootsPorted, gapReasons: [...value.gapReasons as string[]], drawnQuads: value.drawnQuads, unresolvedQuads: value.unresolvedQuads };
}

export function parseTerrainMaterialsListing(input: unknown, expectedTileId: string): TerrainMaterialsListing {
  const label = `Native tile ${expectedTileId} terrain materials`;
  if (!hasExactKeys(input, listingFields) || input.kind !== listingKind || input.schemaVersion !== listingSchemaVersion) {
    listingError(label, `must be a ${listingKind} schema ${listingSchemaVersion} listing holding exactly ${listingFields.join(", ")}.`);
  }
  if (input.tileId !== expectedTileId) listingError(label, `names tile ${JSON.stringify(input.tileId)}.`);
  if (!isPlainRecord(input.files)) listingError(label, "files must be an object.");
  if (!Array.isArray(input.layers) || input.layers.length === 0 || input.layers.length > maximumTerrainLayers) {
    listingError(label, `layers must list 1 to ${maximumTerrainLayers} drawn layers.`);
  }
  const layers = input.layers.map(value => parseLayerEntry(value, label));
  if (layers.some((layer, position) => position > 0 && layer.index <= layers[position - 1]!.index)) listingError(label, "layers must be in increasing layer order.");
  const quadLayerBits = parseQuadLayerBitsResource(input.quadLayerBits, `${label} quadLayerBits`);
  const unresolvedQuadLayerBits = parseQuadLayerBitsResource(input.unresolvedQuadLayerBits, `${label} unresolvedQuadLayerBits`);
  if (unresolvedQuadLayerBits.width !== quadLayerBits.width || unresolvedQuadLayerBits.height !== quadLayerBits.height) {
    listingError(label, "quadLayerBits and unresolvedQuadLayerBits must cover the same quad grid.");
  }
  if (!isCount(input.quadsWithoutLayer)) listingError(label, "quadsWithoutLayer must be a count.");
  return { tileId: expectedTileId, layers, quadLayerBits, unresolvedQuadLayerBits, quadsWithoutLayer: input.quadsWithoutLayer };
}

export async function loadTerrainMaterialsListing(manifest: NativeTileManifest, signal: AbortSignal): Promise<TerrainMaterialsLoad> {
  const resource = manifest.resources.find(entry => entry.kind === terrainMaterialsResourceKind);
  if (resource === undefined) return { listing: null, gap: terrainMaterialsResourceAbsentReason };
  try {
    const bytes = await fetchVerifiedNativeResource(resource.manifest, resource.manifestSha256, signal, resource.manifestBytes);
    const label = `Native tile ${manifest.tileId} terrain materials`;
    return { listing: parseTerrainMaterialsListing(decodeNativeJsonResource(bytes, label), manifest.tileId), gap: null };
  } catch (error) {
    signal.throwIfAborted();
    return { listing: null, gap: `${listingInvalidReasonPrefix}${error instanceof Error ? error.message : String(error)}` };
  }
}

async function fetchQuadLayerWords(resource: TerrainQuadLayerBitsResource, signal: AbortSignal): Promise<Uint16Array> {
  const bytes = await fetchVerifiedNativeResource(resource.resource, resource.sha256, signal, resource.bytes);
  const quadCount = resource.width * resource.height;
  return bytes.byteOffset % quadLayerBitsBytesPerQuad === 0 ? new Uint16Array(bytes.buffer, bytes.byteOffset, quadCount)
    : new Uint16Array(bytes.slice().buffer, 0, quadCount);
}

const highestBitPosition = 31;

function countQuadsPerLayerBit(words: Uint16Array): number[] {
  const counts = new Array<number>(quadLayerBitCapacity).fill(0);
  for (let quad = 0; quad < words.length; quad++) {
    for (let remaining = words[quad]!; remaining !== 0; remaining &= remaining - 1) counts[highestBitPosition - Math.clz32(remaining & -remaining)]! += 1;
  }
  return counts;
}

export function validateTerrainQuadLayerBits(listing: TerrainMaterialsListing, bits: TerrainQuadLayerBits): TerrainQuadLayerBits {
  const layerBeyondBitCapacity = listing.layers.find(layer => layer.index >= quadLayerBitCapacity);
  if (layerBeyondBitCapacity !== undefined) {
    throw new Error(`the listing lists layer ${layerBeyondBitCapacity.index}, but the uint16 quad layer bits hold layers 0 to ${quadLayerBitCapacity - 1} only.`);
  }
  const listedLayers = new Map(listing.layers.map(layer => [layer.index, layer]));
  for (let quad = 0; quad < bits.drawn.length; quad++) {
    if ((bits.drawn[quad]! & bits.unresolved[quad]!) !== 0) throw new Error(`quad ${quad} marks one layer both drawn and unresolved.`);
  }
  for (const [plane, words, countOf] of [["drawn", bits.drawn, (layer: TerrainLayerListingEntry) => layer.drawnQuads],
    ["unresolved", bits.unresolved, (layer: TerrainLayerListingEntry) => layer.unresolvedQuads]] as const) {
    countQuadsPerLayerBit(words).forEach((count, layerIndex) => {
      const layer = listedLayers.get(layerIndex);
      if (layer === undefined && count > 0) throw new Error(`${plane} bits set layer ${layerIndex} on ${count} quads, but the listing does not list it.`);
      if (layer !== undefined && count !== countOf(layer)) throw new Error(`${plane} bits set layer ${layerIndex} on ${count} quads, but the listing counts ${countOf(layer)}.`);
    });
  }
  return bits;
}

export async function loadTerrainQuadLayerBits(listing: TerrainMaterialsListing, signal: AbortSignal): Promise<TerrainQuadLayerBits> {
  const [drawn, unresolved] = await Promise.all([fetchQuadLayerWords(listing.quadLayerBits, signal), fetchQuadLayerWords(listing.unresolvedQuadLayerBits, signal)]);
  return validateTerrainQuadLayerBits(listing, { width: listing.quadLayerBits.width, height: listing.quadLayerBits.height, drawn, unresolved });
}

function matrixColumn(rows: readonly (readonly number[])[], column: number): TerrainLayerUvRow {
  return [rows[0]![column]!, rows[1]![column]!, rows[2]![column]!, rows[3]![column]!];
}

function worldToTextureUvRowPair(worldToTextureRowMajor: readonly (readonly number[])[]): TerrainLayerUvRowPair {
  return { rowU: matrixColumn(worldToTextureRowMajor, 0), rowV: matrixColumn(worldToTextureRowMajor, 1) };
}

function parseLayerUvRows(value: unknown, position: number): TerrainLayerUvRows {
  const label = `Native terrain GLB nativeLayers[${position}]`;
  if (!isPlainRecord(value) || !isLayerIndex(value.index) || !isObjectName(value.texture) || !isObjectName(value.alphaMap)) {
    throw new Error(`${label} needs a layer index, texture and alphaMap.`);
  }
  const rows = value.worldToTextureRowMajor;
  if (!Array.isArray(rows) || rows.length !== matrixRowCount ||
    !rows.every(row => Array.isArray(row) && row.length === matrixRowCount && row.every(entry => typeof entry === "number" && Number.isFinite(entry)))) {
    throw new Error(`${label} worldToTextureRowMajor must be four rows of four finite numbers.`);
  }
  const matrix = rows as number[][];
  return { index: value.index, texture: value.texture, alphaMap: value.alphaMap, ...worldToTextureUvRowPair(matrix) };
}

export function parseTerrainLayerUvExtras(glbDocument: Record<string, unknown>): TerrainLayerUvRows[] {
  const meshes = glbDocument.meshes;
  const extras = Array.isArray(meshes) && meshes.length === 1 && isPlainRecord(meshes[0]) ? meshes[0].extras : undefined;
  if (!isPlainRecord(extras) || !Array.isArray(extras.nativeLayers) || extras.nativeLayers.length > maximumTerrainLayers) {
    throw new Error("Native terrain GLB must hold one mesh whose extras list nativeLayers.");
  }
  return extras.nativeLayers.map(parseLayerUvRows);
}

export function attachTerrainLayerUvRows(mesh: AbstractMesh, rows: readonly TerrainLayerUvRows[]): void {
  mesh.metadata = { ...mesh.metadata, [uvRowsMetadataField]: rows };
}

export function readTerrainLayerUvRows(mesh: AbstractMesh): readonly TerrainLayerUvRows[] | null {
  const metadata: unknown = mesh.metadata;
  const rows = isPlainRecord(metadata) ? metadata[uvRowsMetadataField] : undefined;
  return Array.isArray(rows) ? rows as TerrainLayerUvRows[] : null;
}
