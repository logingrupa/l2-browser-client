import type { AssetPackage } from "../../../src/assets/package/readAssetPackage";

export interface VerticalBounds {
  readonly minimumY: number;
  readonly maximumY: number;
}

type ColumnMajorMatrix = readonly number[];

interface GltfNode {
  readonly children?: readonly number[];
  readonly matrix?: readonly number[];
  readonly rotation?: readonly number[];
  readonly translation?: readonly number[];
  readonly scale?: readonly number[];
  readonly mesh?: number;
  readonly skin?: number;
}

interface GltfAccessor {
  readonly bufferView?: number;
  readonly byteOffset?: number;
  readonly componentType: number;
  readonly normalized?: boolean;
  readonly count: number;
  readonly type: string;
  readonly sparse?: unknown;
}

interface GltfDocument {
  readonly nodes?: readonly GltfNode[];
  readonly meshes?: readonly { readonly primitives: readonly { readonly attributes: Readonly<Record<string, number>> }[] }[];
  readonly skins?: readonly { readonly joints: readonly number[]; readonly inverseBindMatrices?: number }[];
  readonly accessors?: readonly GltfAccessor[];
  readonly bufferViews?: readonly { readonly byteOffset?: number; readonly byteLength: number; readonly byteStride?: number }[];
}

interface GlbChunks {
  readonly document: GltfDocument;
  readonly binary: Uint8Array;
}

const glbMagic = 0x46546c67, glbJsonChunkType = 0x4e4f534a, glbBinaryChunkType = 0x004e4942;
const glbHeaderBytes = 12, glbChunkHeaderBytes = 8;
const componentBytesOfType: Readonly<Record<number, number>> = { 5121: 1, 5123: 2, 5126: 4 };
const componentCountOfAccessorType: Readonly<Record<string, number>> = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 };
const nativeJointsAttribute = "_L2_NATIVE_JOINTS", nativeWeightsAttribute = "_L2_NATIVE_WEIGHTS";
const unsupportedSecondInfluenceAttributes = ["JOINTS_1", "WEIGHTS_1"];
const identityMatrix: ColumnMajorMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function readGlbChunks(asset: AssetPackage): GlbChunks {
  const modelFile = asset.manifest.model?.file;
  const bytes = modelFile === undefined ? undefined : asset.files.get(modelFile);
  if (bytes === undefined) throw new Error(`The served archive ${asset.manifest.id} holds no model file.`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== glbMagic || view.getUint32(8, true) !== bytes.length) throw new Error(`${asset.manifest.id}: the model is not a whole GLB.`);
  const jsonLength = view.getUint32(glbHeaderBytes, true);
  if (view.getUint32(glbHeaderBytes + 4, true) !== glbJsonChunkType) throw new Error(`${asset.manifest.id}: the GLB has no leading JSON chunk.`);
  const jsonStart = glbHeaderBytes + glbChunkHeaderBytes, binaryHeader = jsonStart + jsonLength;
  if (view.getUint32(binaryHeader + 4, true) !== glbBinaryChunkType) throw new Error(`${asset.manifest.id}: the GLB has no binary chunk after its JSON.`);
  const binaryStart = binaryHeader + glbChunkHeaderBytes;
  return { document: JSON.parse(new TextDecoder().decode(bytes.subarray(jsonStart, binaryHeader))) as GltfDocument,
    binary: bytes.subarray(binaryStart, binaryStart + view.getUint32(binaryHeader, true)) };
}

function readAccessorComponents({ document, binary }: GlbChunks, accessorIndex: number, expectedType: string): Float64Array {
  const accessor = document.accessors?.[accessorIndex];
  const componentBytes = accessor === undefined ? undefined : componentBytesOfType[accessor.componentType];
  if (accessor === undefined || accessor.type !== expectedType || componentBytes === undefined || accessor.normalized || accessor.sparse !== undefined
    || accessor.bufferView === undefined) throw new Error(`Accessor ${accessorIndex} is not a dense unnormalized ${expectedType} accessor.`);
  const bufferView = document.bufferViews?.[accessor.bufferView];
  if (bufferView === undefined) throw new Error(`Accessor ${accessorIndex} names a missing buffer view.`);
  const componentCount = componentCountOfAccessorType[expectedType]!, elementStride = bufferView.byteStride ?? componentCount * componentBytes;
  const firstByte = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  if (firstByte + (accessor.count - 1) * elementStride + componentCount * componentBytes > binary.byteLength) throw new Error(`Accessor ${accessorIndex} runs past the binary chunk.`);
  const view = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  const components = new Float64Array(accessor.count * componentCount);
  for (let element = 0; element < accessor.count; element++) {
    for (let component = 0; component < componentCount; component++) {
      const byte = firstByte + element * elementStride + component * componentBytes;
      components[element * componentCount + component] = accessor.componentType === 5126 ? view.getFloat32(byte, true)
        : accessor.componentType === 5123 ? view.getUint16(byte, true) : view.getUint8(byte);
    }
  }
  return components;
}

function multiplyMatrices(left: ColumnMajorMatrix, right: ColumnMajorMatrix): ColumnMajorMatrix {
  return Array.from({ length: 16 }, (_, index) => {
    const column = Math.floor(index / 4), row = index % 4;
    let sum = 0;
    for (let inner = 0; inner < 4; inner++) sum += left[inner * 4 + row]! * right[column * 4 + inner]!;
    return sum;
  });
}

function localMatrixOfNode(node: GltfNode): ColumnMajorMatrix {
  if (node.matrix !== undefined) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1], [translationX, translationY, translationZ] = node.translation ?? [0, 0, 0];
  const [scaleX, scaleY, scaleZ] = node.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y! * y! + z! * z!)) * scaleX!, 2 * (x! * y! + z! * w!) * scaleX!, 2 * (x! * z! - y! * w!) * scaleX!, 0,
    2 * (x! * y! - z! * w!) * scaleY!, (1 - 2 * (x! * x! + z! * z!)) * scaleY!, 2 * (y! * z! + x! * w!) * scaleY!, 0,
    2 * (x! * z! + y! * w!) * scaleZ!, 2 * (y! * z! - x! * w!) * scaleZ!, (1 - 2 * (x! * x! + y! * y!)) * scaleZ!, 0,
    translationX!, translationY!, translationZ!, 1,
  ];
}

function sceneMatrixOfNode(nodes: readonly GltfNode[], parentOfNode: ReadonlyMap<number, number>, nodeIndex: number): ColumnMajorMatrix {
  const node = nodes[nodeIndex];
  if (node === undefined) throw new Error(`Node ${nodeIndex} is missing.`);
  const parentIndex = parentOfNode.get(nodeIndex);
  return multiplyMatrices(parentIndex === undefined ? identityMatrix : sceneMatrixOfNode(nodes, parentOfNode, parentIndex), localMatrixOfNode(node));
}

function skinningAttributesOf(attributes: Readonly<Record<string, number>>): { readonly joints: number; readonly weights: number } {
  if (unsupportedSecondInfluenceAttributes.some(name => attributes[name] !== undefined)) throw new Error("A primitive with a second set of skin influences is unsupported.");
  const joints = attributes[nativeJointsAttribute] ?? attributes.JOINTS_0, weights = attributes[nativeWeightsAttribute] ?? attributes.WEIGHTS_0;
  if (joints === undefined || weights === undefined) throw new Error("A skinned primitive has no joints or weights.");
  return { joints, weights };
}

export function bindPoseVerticalBoundsAtUnitActorScale(asset: AssetPackage): VerticalBounds {
  const chunks = readGlbChunks(asset), { nodes = [], meshes = [], skins = [] } = chunks.document;
  const parentOfNode = new Map(nodes.flatMap((node, parentIndex) => (node.children ?? []).map(child => [child, parentIndex] as const)));
  let minimumY = Infinity, maximumY = -Infinity;
  for (const node of nodes.filter(candidate => candidate.mesh !== undefined)) {
    const skin = node.skin === undefined ? undefined : skins[node.skin];
    if (skin === undefined || skin.inverseBindMatrices === undefined) throw new Error(`${asset.manifest.id}: every mesh node must carry a skin with inverse bind matrices.`);
    const inverseBindMatrices = readAccessorComponents(chunks, skin.inverseBindMatrices, "MAT4");
    const skinningMatrices = skin.joints.map((jointNode, joint) =>
      multiplyMatrices(sceneMatrixOfNode(nodes, parentOfNode, jointNode), Array.from(inverseBindMatrices.subarray(joint * 16, joint * 16 + 16))));
    const mesh = meshes[node.mesh!];
    if (mesh === undefined) throw new Error(`${asset.manifest.id}: mesh ${node.mesh} is missing.`);
    for (const { attributes } of mesh.primitives) {
      if (attributes.POSITION === undefined) throw new Error(`${asset.manifest.id}: a primitive has no POSITION.`);
      const positions = readAccessorComponents(chunks, attributes.POSITION, "VEC3"), influenceAttributes = skinningAttributesOf(attributes);
      const joints = readAccessorComponents(chunks, influenceAttributes.joints, "VEC4"), weights = readAccessorComponents(chunks, influenceAttributes.weights, "VEC4");
      if (joints.length / 4 !== positions.length / 3 || weights.length !== joints.length) throw new Error(`${asset.manifest.id}: skin influences differ from the vertex count.`);
      for (let vertex = 0; vertex < positions.length / 3; vertex++) {
        let skinnedY = 0;
        for (let influence = 0; influence < 4; influence++) {
          const matrix = skinningMatrices[joints[vertex * 4 + influence]!];
          if (matrix === undefined) throw new Error(`${asset.manifest.id}: vertex ${vertex} names a joint outside its skin.`);
          skinnedY += weights[vertex * 4 + influence]! * (matrix[1]! * positions[vertex * 3]! + matrix[5]! * positions[vertex * 3 + 1]!
            + matrix[9]! * positions[vertex * 3 + 2]! + matrix[13]!);
        }
        minimumY = Math.min(minimumY, skinnedY); maximumY = Math.max(maximumY, skinnedY);
      }
    }
  }
  if (!(minimumY < maximumY)) throw new Error(`${asset.manifest.id}: the bind pose has no vertical extent.`);
  return { minimumY, maximumY };
}
