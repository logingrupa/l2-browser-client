import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { StaticMeshVertexStreams } from "./loadStaticMeshVertexStreams";

export interface GltfPrimitive {
  readonly mesh: number;
  readonly primitive: number;
}

const gltfPrimitivePointerPattern = /^\/meshes\/(\d+)\/primitives\/(\d+)$/;

export function gltfPrimitiveOf(mesh: AbstractMesh): GltfPrimitive | null {
  const pointers: unknown = mesh._internalMetadata?.gltf?.pointers;
  const matches = (Array.isArray(pointers) ? pointers : []).flatMap(pointer => {
    const match = typeof pointer === "string" ? gltfPrimitivePointerPattern.exec(pointer) : null;
    return match ? [{ mesh: Number(match[1]), primitive: Number(match[2]) }] : [];
  });
  return matches.length === 1 ? matches[0]! : null;
}

export function primitiveVerticesOf(mesh: AbstractMesh, streams: StaticMeshVertexStreams): Uint32Array | null {
  const primitive = gltfPrimitiveOf(mesh);
  if (primitive === null || !(mesh instanceof Mesh)) return null;
  const joined = streams.primitives.find(entry => entry.mesh === primitive.mesh && entry.primitive === primitive.primitive);
  return joined !== undefined && joined.nativeVertices.length === mesh.getTotalVertices() ? joined.nativeVertices : null;
}
