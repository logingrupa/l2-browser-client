import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { syntheticPngBytes } from "./syntheticPngBytes";

export const syntheticEffectTriangle = {
  positions: [-1, 0, 0, 1, 0, 0, 0, 1, 0],
  uv: [0, 0, 1, 0, .5, 1],
  rootTranslation: [2, 3, 4],
  rootRotation: Quaternion.FromEulerAngles(.2, .3, .1),
  rootScale: [1, 2, .5],
  meshTranslation: [.25, -.5, 1],
} as const;

export interface SyntheticEffectGlbOptions {
  primitives?: number; skin?: boolean; animation?: boolean; external?: boolean; wrongSource?: boolean; invalidTextureIndex?: boolean;
}

export function syntheticEffectPng(red: number): Uint8Array<ArrayBuffer> {
  return syntheticPngBytes(1, 1, 4, Uint8Array.of(red, 23, 45, 128));
}

export function syntheticEffectGlb(image: Uint8Array, textureObject: string, options: SyntheticEffectGlbOptions = {}): Uint8Array<ArrayBuffer> {
  const binary: number[] = [], bufferViews: Record<string, unknown>[] = [];
  const append = (value: Uint8Array) => {
    while (binary.length % 4) binary.push(0);
    const index = bufferViews.length; bufferViews.push({ buffer: 0, byteOffset: binary.length, byteLength: value.length }); binary.push(...value); return index;
  };
  const positionView = append(new Uint8Array(new Float32Array(syntheticEffectTriangle.positions).buffer));
  const uvView = append(new Uint8Array(new Float32Array(syntheticEffectTriangle.uv).buffer));
  const indexView = append(new Uint8Array(new Uint16Array([0, 1, 2]).buffer)), imageView = append(image);
  const primitiveCount = options.primitives ?? 1;
  const doc = { asset: { version: "2.0" }, buffers: [{ byteLength: binary.length, ...options.external ? { uri: "https://forbidden.invalid/asset.bin" } : {} }], bufferViews,
    accessors: [{ bufferView: positionView, componentType: 5126, count: 3, type: "VEC3", min: [-1, 0, 0], max: [1, 1, 0] },
      { bufferView: uvView, componentType: 5126, count: 3, type: "VEC2" }, { bufferView: indexView, componentType: 5123, count: 3, type: "SCALAR" }],
    meshes: [{ name: "SyntheticMesh", primitives: Array.from({ length: primitiveCount }, (_, material) => ({ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material })) }],
    materials: Array.from({ length: primitiveCount }, () => ({ extras: { nativeSourceReference: options.wrongSource ? "Textures.Wrong" : textureObject },
      pbrMetallicRoughness: { baseColorTexture: { index: options.invalidTextureIndex ? null : 0 } } })),
    textures: [{ source: 0 }], images: [{ name: textureObject, bufferView: imageView, mimeType: "image/png" }],
    nodes: [{ name: "SyntheticSourceTransform", translation: syntheticEffectTriangle.rootTranslation, rotation: syntheticEffectTriangle.rootRotation.asArray(),
      scale: syntheticEffectTriangle.rootScale, children: [1] }, { name: "SyntheticMesh", mesh: 0, translation: syntheticEffectTriangle.meshTranslation }],
    scenes: [{ nodes: [0] }], scene: 0,
    ...options.skin ? { skins: [{ joints: [0] }] } : {},
    ...options.animation ? { animations: [{ name: "NotStatic", extras: { nativeDurationSeconds: 1 }, samplers: [], channels: [] }] } : {},
  };
  const json = new TextEncoder().encode(JSON.stringify(doc)), padded = Math.ceil(json.length / 4) * 4;
  while (binary.length % 4) binary.push(0);
  const bytes = new Uint8Array(28 + padded + binary.length), header = new DataView(bytes.buffer);
  header.setUint32(0, 0x46546c67, true); header.setUint32(4, 2, true); header.setUint32(8, bytes.length, true);
  header.setUint32(12, padded, true); header.setUint32(16, 0x4e4f534a, true); bytes.fill(32, 20, 20 + padded); bytes.set(json, 20);
  header.setUint32(20 + padded, binary.length, true); header.setUint32(24 + padded, 0x004e4942, true); bytes.set(binary, 28 + padded); return bytes;
}
