import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import type { AssetPackage } from "../package/readAssetPackage";
import { readActorModelProvenanceMetadata } from "./actorModelProvenanceMetadata";
import type { SourceVector } from "./nativeWeaponAttachTransform";

export interface WeaponArchiveMeshTransform {
  readonly meshOrigin: SourceVector;
  readonly meshScale: SourceVector;
  readonly rotOrigin: SourceVector;
  readonly bakedParentMatrix: readonly number[];
}

export type WeaponArchiveMeshTransformRead =
  | { readonly status: "read"; readonly transform: WeaponArchiveMeshTransform }
  | { readonly status: "gap"; readonly reason: string };

const meshTransformField = "nativeMeshTransform";
const gltfMatrixLength = 16;

function finiteVector(value: unknown): SourceVector | null {
  return Array.isArray(value) && value.length === 3 && value.every(component => typeof component === "number" && Number.isFinite(component))
    ? [value[0] as number, value[1] as number, value[2] as number] : null;
}

function finiteMatrix(value: unknown): readonly number[] | null {
  return Array.isArray(value) && value.length === gltfMatrixLength && value.every(component => typeof component === "number" && Number.isFinite(component))
    ? value as number[] : null;
}

export function readWeaponArchiveMeshTransform(asset: AssetPackage): WeaponArchiveMeshTransformRead {
  const transform = readActorModelProvenanceMetadata(asset)?.[meshTransformField];
  if (!isPlainRecord(transform)) return { status: "gap", reason: `weapon-archive-mesh-transform-missing:${asset.manifest.id}` };
  const meshOrigin = finiteVector(transform.MeshOrigin), meshScale = finiteVector(transform.MeshScale), rotOrigin = finiteVector(transform.RotOrigin);
  const bakedParentMatrix = finiteMatrix(transform.gltfParentMatrix);
  if (!meshOrigin || !meshScale || !rotOrigin || !bakedParentMatrix) return { status: "gap", reason: `weapon-archive-mesh-transform-invalid:${asset.manifest.id}` };
  if (meshScale.some(component => component <= 0)) return { status: "gap", reason: `weapon-archive-mesh-scale-not-positive:${asset.manifest.id}` };
  if (meshScale[1] !== meshScale[0] || meshScale[2] !== meshScale[0]) return { status: "gap", reason: `weapon-archive-mesh-scale-non-uniform:${asset.manifest.id}` };
  return { status: "read", transform: { meshOrigin, meshScale, rotOrigin, bakedParentMatrix } };
}
