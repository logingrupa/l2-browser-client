import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { syntheticPngBytes } from "./syntheticPngBytes";

export const syntheticEffectModelGeometry = {
  positions: [-1, 0, 0, 1, 0, 0, 0, 1, 0],
  uv: [0, 0, 1, 0, .5, 1],
  rootTranslation: [2, 3, 4],
  rootRotation: Quaternion.FromEulerAngles(.2, .3, .1),
  rootScale: [1, 2, .5],
  meshTranslation: [.25, -.5, 1],
} as const;

export interface SyntheticEffectGlbOptions {
  primitiveCount?: number; skin?: boolean; animation?: boolean; external?: boolean; wrongSource?: boolean; invalidTextureIndex?: boolean;
}

export function syntheticEffectPng(red: number): Uint8Array<ArrayBuffer> {
  return syntheticPngBytes(1, 1, 4, Uint8Array.of(red, 23, 45, 128));
}

export function syntheticEffectGlb(image: Uint8Array, textureObject: string, options: SyntheticEffectGlbOptions = {}): Uint8Array<ArrayBuffer> {
  const binaryChunkBytes: number[] = [], bufferViews: Record<string, unknown>[] = [];
  const appendBufferView = (value: Uint8Array) => {
    while (binaryChunkBytes.length % 4) binaryChunkBytes.push(0);
    const index = bufferViews.length; bufferViews.push({ buffer: 0, byteOffset: binaryChunkBytes.length, byteLength: value.length }); binaryChunkBytes.push(...value); return index;
  };
  const positionView = appendBufferView(new Uint8Array(new Float32Array(syntheticEffectModelGeometry.positions).buffer));
  const uvView = appendBufferView(new Uint8Array(new Float32Array(syntheticEffectModelGeometry.uv).buffer));
  const indexView = appendBufferView(new Uint8Array(new Uint16Array([0, 1, 2]).buffer)), imageView = appendBufferView(image);
  const primitiveCount = options.primitiveCount ?? 1;
  const gltfDocument = { asset: { version: "2.0" }, buffers: [{ byteLength: binaryChunkBytes.length, ...options.external ? { uri: "https://forbidden.invalid/asset.bin" } : {} }], bufferViews,
    accessors: [{ bufferView: positionView, componentType: 5126, count: 3, type: "VEC3", min: [-1, 0, 0], max: [1, 1, 0] },
      { bufferView: uvView, componentType: 5126, count: 3, type: "VEC2" }, { bufferView: indexView, componentType: 5123, count: 3, type: "SCALAR" }],
    meshes: [{ name: "SyntheticMesh", primitives: Array.from({ length: primitiveCount }, (_, material) => ({ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material })) }],
    materials: Array.from({ length: primitiveCount }, () => ({ extras: { nativeSourceReference: options.wrongSource ? "Textures.Wrong" : textureObject },
      pbrMetallicRoughness: { baseColorTexture: { index: options.invalidTextureIndex ? null : 0 } } })),
    textures: [{ source: 0 }], images: [{ name: textureObject, bufferView: imageView, mimeType: "image/png" }],
    nodes: [{ name: "SyntheticSourceTransform", translation: syntheticEffectModelGeometry.rootTranslation, rotation: syntheticEffectModelGeometry.rootRotation.asArray(),
      scale: syntheticEffectModelGeometry.rootScale, children: [1] }, { name: "SyntheticMesh", mesh: 0, translation: syntheticEffectModelGeometry.meshTranslation }],
    scenes: [{ nodes: [0] }], scene: 0,
    ...options.skin ? { skins: [{ joints: [0] }] } : {},
    ...options.animation ? { animations: [{ name: "NotStatic", extras: { nativeDurationSeconds: 1, nativeFrames: 1 }, samplers: [], channels: [] }] } : {},
  };
  const gltfJsonBytes = new TextEncoder().encode(JSON.stringify(gltfDocument)), paddedJsonLength = Math.ceil(gltfJsonBytes.length / 4) * 4;
  while (binaryChunkBytes.length % 4) binaryChunkBytes.push(0);
  const bytes = new Uint8Array(28 + paddedJsonLength + binaryChunkBytes.length), header = new DataView(bytes.buffer);
  header.setUint32(0, 0x46546c67, true); header.setUint32(4, 2, true); header.setUint32(8, bytes.length, true);
  header.setUint32(12, paddedJsonLength, true); header.setUint32(16, 0x4e4f534a, true); bytes.fill(32, 20, 20 + paddedJsonLength); bytes.set(gltfJsonBytes, 20);
  header.setUint32(20 + paddedJsonLength, binaryChunkBytes.length, true); header.setUint32(24 + paddedJsonLength, 0x004e4942, true); bytes.set(binaryChunkBytes, 28 + paddedJsonLength); return bytes;
}
