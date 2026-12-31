import type { Scene } from "@babylonjs/core/scene";
import { readAssetPackage, sha256, type AssetPackageManifest } from "../../src/assets/package/readAssetPackage";
import { storedPackage } from "./assetPackageFixture";
import { channelPositionAfterUpdate, tweenZeroOneShotStartPosition } from "./rw17bChannelPosition";

export const attack = "Native_Attack", wait = "Native_Wait", upper = "Fixture.Upper";
export const nativeFixtureClipTiming = { durationSeconds: 2, frameCount: 4 } as const;
export const nativeFixtureOneShotEndSeconds = nativeFixtureClipTiming.durationSeconds * (nativeFixtureClipTiming.frameCount - 1) / nativeFixtureClipTiming.frameCount;
export const nativeFixtureTweenZeroOneShotStartSeconds = tweenZeroOneShotStartPosition * nativeFixtureClipTiming.durationSeconds;
const nativeFixtureAttackLastKeySeconds = 1.5, nativeFixtureAttackLastKeyBoneX = 6;

export function nativeFixtureTweenZeroOneShotSecondsAfterOneUpdate(deltaSeconds: number): number {
  return channelPositionAfterUpdate(tweenZeroOneShotStartPosition, nativeFixtureClipTiming.durationSeconds, deltaSeconds) * nativeFixtureClipTiming.durationSeconds;
}

export function nativeFixtureAttackBoneXAtSeconds(seconds: number): number {
  return nativeFixtureAttackLastKeyBoneX * seconds / nativeFixtureAttackLastKeySeconds;
}

export async function nativeFixture(options: {
  parts?: string[]; material?: string; omitAttack?: boolean; invalidJoint?: boolean; primitives?: number;
  sectionKinds?: Readonly<Record<string, "softSections" | "rigidSections">>;
  provenanceMetadata?: Readonly<Record<string, unknown>>; meshOriginTranslation?: readonly [number, number, number];
} = {}) {
  const parts = options.parts ?? ["Upper", "Lower"], material = options.material ?? "base";
  const bytes: number[] = [], bufferViews: Record<string, unknown>[] = [], accessors: Record<string, unknown>[] = [];
  function accessor(values: Float32Array | Uint16Array, type: string, width: number, extra: Record<string, unknown> = {}) {
    while (bytes.length % 4) bytes.push(0);
    const view = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: bytes.length, byteLength: values.byteLength });
    bytes.push(...new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
    accessors.push({ bufferView: view, componentType: values instanceof Float32Array ? 5126 : 5123, count: values.length / width, type, ...extra });
    return accessors.length - 1;
  }
  const position = accessor(new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0]), "VEC3", 3, { min: [0, 0, 0], max: [1, 2, 0] });
  const joints = accessor(new Uint16Array([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0]), "VEC4", 4);
  const weights = accessor(new Float32Array([.6, .4, 0, 0, .6, .4, 0, 0, .6, .4, 0, 0]), "VEC4", 4);
  const nativeWeights = accessor(new Float32Array([.600001, .39997, 0, 0, .2, .3, .5, 0, .6, .39997, 0, 0]), "VEC4", 4);
  const nativeJoints = accessor(new Uint16Array([0, 1, 0, 0, 0, 0, 1, 0, options.invalidJoint ? 9 : 0, 1, 0, 0]), "VEC4", 4);
  const times = accessor(new Float32Array([0, nativeFixtureAttackLastKeySeconds]), "SCALAR", 1, { min: [0], max: [nativeFixtureAttackLastKeySeconds] });
  const attackValues = accessor(new Float32Array([0, 0, 0, nativeFixtureAttackLastKeyBoneX, 0, 0]), "VEC3", 3);
  const waitValues = accessor(new Float32Array([0, 0, 0, 0, 0, 0]), "VEC3", 3);
  const nodes: Record<string, unknown>[] = [], meshes: Record<string, unknown>[] = [], skins: Record<string, unknown>[] = [];
  const roots: number[] = [], targets: number[] = [];
  for (const [index, part] of parts.entries()) {
    const meshNode = nodes.length, root = meshNode + 1, bone = meshNode + 2;
    nodes.push({ name: part, mesh: index, skin: index }, { name: "NativeRoot", children: [bone] }, { name: "NativeBone" });
    meshes.push({ name: part, primitives: Array.from({ length: options.primitives ?? 1 }, () => ({
      material: index, attributes: { POSITION: position, JOINTS_0: joints, WEIGHTS_0: weights,
        _L2_NATIVE_WEIGHTS: nativeWeights, _L2_NATIVE_JOINTS: nativeJoints },
    })) });
    skins.push({ joints: [root, bone], skeleton: root }); roots.push(meshNode, root); targets.push(bone);
  }
  if (options.meshOriginTranslation) {
    const meshOrigin = nodes.length;
    nodes.push({ name: "NativeMeshOriginRotationScale", translation: options.meshOriginTranslation, children: roots.slice() });
    roots.splice(0, roots.length, meshOrigin);
  }
  const clips = [{ name: wait, output: waitValues }, ...options.omitAttack ? [] : [{ name: attack, output: attackValues }]];
  const doc = { asset: { version: "2.0", generator: "NativeActor integration fixture" }, buffers: [{ byteLength: bytes.length }], bufferViews, accessors,
    nodes, meshes, skins, scenes: [{ nodes: roots }], scene: 0,
    materials: parts.map(part => ({ name: `${material}:${part}`, pbrMetallicRoughness: { baseColorFactor: [.5, .6, .7, 1], metallicFactor: 0, roughnessFactor: 1 } })),
    animations: clips.map(clip => ({ name: clip.name, extras: { nativeDurationSeconds: nativeFixtureClipTiming.durationSeconds, nativeFrames: nativeFixtureClipTiming.frameCount },
      samplers: [{ input: times, output: clip.output, interpolation: "LINEAR" }],
      channels: targets.map(node => ({ sampler: 0, target: { node, path: "translation" } })) })),
  };
  const json = new TextEncoder().encode(JSON.stringify(doc)), padded = Math.ceil(json.length / 4) * 4;
  const glb = new Uint8Array(28 + padded + bytes.length), header = new DataView(glb.buffer);
  header.setUint32(0, 0x46546c67, true); header.setUint32(4, 2, true); header.setUint32(8, glb.length, true);
  header.setUint32(12, padded, true); header.setUint32(16, 0x4e4f534a, true);
  glb.fill(32, 20, 20 + padded); glb.set(json, 20);
  header.setUint32(20 + padded, bytes.length, true); header.setUint32(24 + padded, 0x004e4942, true); glb.set(bytes, 28 + padded);
  const sourceObject = parts.length === 1 ? `Fixture.${parts[0]}` : "Fixture.Assembly";
  const sectionKinds = options.sectionKinds;
  const weightsSource = sectionKinds === undefined ? [] : [{ name: "native-weights-source.json", bytes: new TextEncoder().encode(JSON.stringify({
    parts: parts.map(part => ({ sourceObject: `Fixture.${part}`, softSections: [], rigidSections: [], [sectionKinds[part]!]: [{ material: 0, bone: 0, numFaces: 1 }] })) })) }];
  const provenance = options.provenanceMetadata === undefined ? []
    : [{ name: "provenance.json", bytes: new TextEncoder().encode(JSON.stringify({ metadata: options.provenanceMetadata })) }];
  const sidecars = [...weightsSource, ...provenance];
  const manifest: AssetPackageManifest = { schemaVersion: 1, id: `interlude:${material}:${sourceObject}`, name: material, kind: "model",
    source: { edition: "interlude", package: "Fixture", object: sourceObject, sha256: "a".repeat(64),
      ...parts.length > 1 ? { assembly: parts.map(part => `Fixture.${part}`) } : {} },
    model: { file: "model.glb", unit: "metre", sourceUnitsPerMetre: 100, sourceToGltf: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
    files: [{ path: "model.glb", bytes: glb.length, sha256: await sha256(glb), mime: "model/gltf-binary" },
      ...await Promise.all(sidecars.map(async file => ({ path: file.name, bytes: file.bytes.length, sha256: await sha256(file.bytes), mime: "application/json" })))],
    limitations: ["Synthetic integration fixture, not native artwork."],
  };
  return readAssetPackage(storedPackage([{ name: "asset.json", bytes: new TextEncoder().encode(JSON.stringify(manifest)) }, { name: "model.glb", bytes: glb },
    ...sidecars]));
}

export function sceneResourceCounts(scene: Scene) {
  return { meshes: scene.meshes.length, transforms: scene.transformNodes.length, skeletons: scene.skeletons.length,
    animations: scene.animationGroups.length, geometries: scene.geometries.length, materials: scene.materials.length, textures: scene.textures.length };
}

export function nativeBoneX(scene: Scene, material: string) {
  const mesh = scene.meshes.find(mesh => mesh.material?.name === material);
  if (!mesh?.skeleton) throw new Error(`Missing fixture skin ${material}`);
  return mesh.skeleton.bones.find(bone => bone.name === "NativeBone")!.getTransformNode()!.position.x;
}
