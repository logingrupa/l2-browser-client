import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NativeArmorMeshTypeCell } from "../../src/assets/native/nativeArmorMeshType";
import type { NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import { readAssetPackage, sha256, type AssetPackage, type AssetPackageManifest } from "../../src/assets/package/readAssetPackage";
import { storedPackage } from "./assetPackageFixture";

export const armorRawBoneIndexFixturePath = "tests/fixtures/armor-raw-bone-index-mfighter.json";
const servedCharacterBodyMeshPartsPath = "tests/fixtures/players/served-character-body-mesh-parts.json";

export interface ServedArmorRawBoneIndexItem {
  readonly itemId: number;
  readonly catalogId: string;
  readonly archive: string;
  readonly sourceObject: string;
  readonly jointNames: readonly string[];
  readonly nativeJoints: readonly number[];
  readonly nativeWeights: readonly number[];
}

interface ServedBodyPartSkin {
  readonly skin: number;
  readonly mesh: string;
  readonly jointNames: readonly string[];
}

interface ServedBootsCell {
  readonly itemId: number;
  readonly catalogId: string;
  readonly armorMeshType: { readonly meshType: number; readonly matrix: "primary"; readonly cells: readonly NativeArmorMeshTypeCell[] };
  readonly materialSlotZero: Readonly<Record<string, unknown>>;
}

interface ServedArmorRawBoneIndexFixture {
  readonly source: string;
  readonly body: { readonly catalogId: string; readonly archive: string; readonly sourceObject: string; readonly partSkins: readonly ServedBodyPartSkin[] };
  readonly items: readonly ServedArmorRawBoneIndexItem[];
  readonly bootsCell: ServedBootsCell;
}

export const servedArmorRawBoneIndex = JSON.parse(readFileSync(resolve(armorRawBoneIndexFixturePath), "utf8")) as ServedArmorRawBoneIndexFixture;

const servedCharacterZeroBodyMeshParts = (JSON.parse(readFileSync(resolve(servedCharacterBodyMeshPartsPath), "utf8")) as {
  readonly characters: Readonly<Record<string, { readonly parts: readonly unknown[] }>>;
}).characters["character-model:0"]!.parts;

export const servedMFighterBodyParts = ["Fighter.MFighter_m001_u", "Fighter.MFighter_m001_l", "Fighter.MFighter_m001_g", "Fighter.MFighter_m001_b"] as const;

export function servedBodyPartSkin(skin: number): ServedBodyPartSkin {
  const partSkin = servedArmorRawBoneIndex.body.partSkins.find(candidate => candidate.skin === skin);
  if (!partSkin) throw new Error(`${armorRawBoneIndexFixturePath} has no body skin ${skin}`);
  return partSkin;
}

export function servedArmorItem(itemId: number): ServedArmorRawBoneIndexItem {
  const item = servedArmorRawBoneIndex.items.find(candidate => candidate.itemId === itemId);
  if (!item) throw new Error(`${armorRawBoneIndexFixturePath} has no item ${itemId}`);
  return item;
}

interface SkinnedMeshInput {
  readonly name: string;
  readonly jointNames: readonly string[];
  readonly nativeJoints: readonly number[];
  readonly nativeWeights: readonly number[];
}

function skinnedGlb(meshes: readonly SkinnedMeshInput[]): Uint8Array {
  const bytes: number[] = [], bufferViews: Record<string, unknown>[] = [], accessors: Record<string, unknown>[] = [];
  const accessor = (values: Float32Array | Uint16Array, type: string, width: number, extra: Record<string, unknown> = {}) => {
    while (bytes.length % 4) bytes.push(0);
    bufferViews.push({ buffer: 0, byteOffset: bytes.length, byteLength: values.byteLength });
    bytes.push(...new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
    accessors.push({ bufferView: bufferViews.length - 1, componentType: values instanceof Float32Array ? 5126 : 5123, count: values.length / width, type, ...extra });
    return accessors.length - 1;
  };
  const nodes: Record<string, unknown>[] = meshes.map((mesh, index) => ({ name: mesh.name, mesh: index, skin: index }));
  const skins = meshes.map(mesh => {
    const jointRoot = nodes.length;
    nodes.push(...mesh.jointNames.map((name, index) => ({ name, ...index === 0 ? { children: mesh.jointNames.slice(1).map((_, child) => jointRoot + child + 1) } : {} })));
    return { joints: mesh.jointNames.map((_, index) => jointRoot + index), skeleton: jointRoot };
  });
  const gltfMeshes = meshes.map((mesh, index) => {
    const vertexCount = mesh.nativeJoints.length / 4;
    return { name: mesh.name, primitives: [{ material: index, attributes: {
      POSITION: accessor(new Float32Array(vertexCount * 3), "VEC3", 3, { min: [0, 0, 0], max: [0, 0, 0] }),
      JOINTS_0: accessor(new Uint16Array(vertexCount * 4), "VEC4", 4),
      WEIGHTS_0: accessor(new Float32Array(Array.from({ length: vertexCount }, () => [1, 0, 0, 0]).flat()), "VEC4", 4),
      _L2_NATIVE_JOINTS: accessor(new Uint16Array(mesh.nativeJoints), "VEC4", 4),
      _L2_NATIVE_WEIGHTS: accessor(new Float32Array(mesh.nativeWeights), "VEC4", 4),
    } }] };
  });
  const document = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [...meshes.map((_, index) => index), ...skins.map(skin => skin.skeleton)] }], nodes,
    meshes: gltfMeshes, skins, materials: meshes.map(mesh => ({ name: mesh.name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } })),
    buffers: [{ byteLength: bytes.length }], bufferViews, accessors };
  const json = new TextEncoder().encode(JSON.stringify(document)), padded = Math.ceil(json.length / 4) * 4;
  const glb = new Uint8Array(28 + padded + bytes.length), view = new DataView(glb.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, glb.length, true);
  view.setUint32(12, padded, true); view.setUint32(16, 0x4e4f534a, true); glb.fill(32, 20, 20 + padded); glb.set(json, 20);
  view.setUint32(20 + padded, bytes.length, true); view.setUint32(24 + padded, 0x004e4942, true); glb.set(new Uint8Array(bytes), 28 + padded);
  return glb;
}

interface ModelPackageInput {
  readonly id: string;
  readonly sourceObject: string;
  readonly assembly: readonly string[] | null;
  readonly provenanceMetadata: Readonly<Record<string, unknown>> | null;
  readonly glb: Uint8Array;
}

async function modelPackage({ id, sourceObject, assembly, provenanceMetadata, glb }: ModelPackageInput): Promise<AssetPackage> {
  const provenance = provenanceMetadata ? new TextEncoder().encode(JSON.stringify({ metadata: provenanceMetadata })) : null;
  const manifest: AssetPackageManifest = { schemaVersion: 1, id, name: id, kind: "model",
    source: { edition: "interlude", package: "Fighter", object: sourceObject, sha256: "a".repeat(64), ...assembly ? { assembly: [...assembly] } : {} },
    model: { file: "model.glb", unit: "metre", sourceUnitsPerMetre: 100, sourceToGltf: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
    files: [{ path: "model.glb", bytes: glb.length, sha256: await sha256(glb), mime: "model/gltf-binary" },
      ...provenance ? [{ path: "provenance.json", bytes: provenance.length, sha256: await sha256(provenance), mime: "application/json" }] : []],
    limitations: [`Synthetic geometry carrying the served joint names, _L2_NATIVE_JOINTS and _L2_NATIVE_WEIGHTS of ${armorRawBoneIndexFixturePath}.`] };
  return readAssetPackage(storedPackage([{ name: "asset.json", bytes: new TextEncoder().encode(JSON.stringify(manifest)) }, { name: "model.glb", bytes: glb },
    ...provenance ? [{ name: "provenance.json", bytes: provenance }] : []]));
}

const singleBoneVertex = { nativeJoints: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], nativeWeights: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] };

export function servedMFighterBodyPackage(): Promise<AssetPackage> {
  const { body } = servedArmorRawBoneIndex;
  const meshes = body.partSkins.map(partSkin => ({ name: partSkin.mesh, jointNames: partSkin.jointNames, ...singleBoneVertex }));
  return modelPackage({ id: body.catalogId, sourceObject: body.sourceObject, assembly: servedMFighterBodyParts,
    provenanceMetadata: { parts: servedCharacterZeroBodyMeshParts }, glb: skinnedGlb(meshes) });
}

export function servedArmorPackage(item: ServedArmorRawBoneIndexItem): Promise<AssetPackage> {
  const { bootsCell } = servedArmorRawBoneIndex;
  return modelPackage({ id: item.catalogId, sourceObject: item.sourceObject, assembly: null,
    provenanceMetadata: item.itemId === bootsCell.itemId ? { materialSlots: [bootsCell.materialSlotZero] } : null,
    glb: skinnedGlb([{ name: item.sourceObject.split(".").at(-1)!, jointNames: item.jointNames, nativeJoints: item.nativeJoints, nativeWeights: item.nativeWeights }]) });
}

export function servedBootsLookup(): NativeCatalogLookup {
  const { bootsCell } = servedArmorRawBoneIndex;
  return { status: "converted", key: `item:${bootsCell.itemId}`, namedGaps: [], record: { itemId: bootsCell.itemId, slot: "body-part:12",
    catalogIds: [bootsCell.catalogId], armorMeshTypeByCatalogId: { [bootsCell.catalogId]: { status: "served",
      armorMeshType: { ...bootsCell.armorMeshType, source: armorRawBoneIndexFixturePath } } } } };
}
