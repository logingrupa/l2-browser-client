import { afterEach, describe, expect, it, vi } from "vitest";
import { deflateSync } from "node:zlib";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { SceneSerializer } from "@babylonjs/core/Misc/sceneSerializer";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { crc32, sha256 } from "../../src/assets/package/readAssetPackage";
import { loadEffectComponent } from "../../src/effects/loadEffectComponent";
import { effectFrames, exactTextureIdentityStatus, parseEffectManifest, type EffectBundle, type EffectComponent, type EffectResource } from "../../src/effects/nativeEffectComponents";
import { loadEmitterActorPlayback } from "../../src/effects/particles/render/emitterActorPlayback";
import { createEmitterSimulation } from "../../src/effects/particles/sim/emitterActor";
import type { SpriteEmitterSimulation } from "../../src/effects/particles/sim/spriteEmitter";
import { parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { orientedSpriteHalfAxes, realProjectionNormal } from "../../src/effects/particles/sim/spriteOrientation";
import { readSlotVector } from "../../src/effects/particles/sim/particleState";
import { createRandomStream, deriveStreamSeed } from "../../src/shared/random";
import { sourcePositionToWorld, worldPositionToSource } from "../../src/world/sourceFrame";

const classDefaults = JSON.parse(readFileSync("tests/fixtures/particles/synthetic-class-defaults.json", "utf8")) as Record<string, Record<string, unknown>>;

const gate = vi.hoisted(() => ({ next: undefined as ((container: AssetContainer) => Promise<void>) | undefined }));
vi.mock("@babylonjs/core/Loading/sceneLoader", async original => {
  const actual = await original<typeof import("@babylonjs/core/Loading/sceneLoader")>();
  return { ...actual, LoadAssetContainerAsync: async (...args: Parameters<typeof actual.LoadAssetContainerAsync>) => {
    const next = gate.next; gate.next = undefined;
    const container = await actual.LoadAssetContainerAsync(...args); await next?.(container); return container;
  } };
});
const positions = [-1, 0, 0, 1, 0, 0, 0, 1, 0], uv = [0, 0, 1, 0, .5, 1];
const authoredRotation = Quaternion.FromEulerAngles(.2, .3, .1);
function png(value = 127) {
  const header = new Uint8Array(13), view = new DataView(header.buffer); view.setUint32(0, 1); view.setUint32(4, 1); header[8] = 8; header[9] = 6;
  const chunks = [["IHDR", header], ["IDAT", new Uint8Array(deflateSync(Uint8Array.from([0, value, 23, 45, 128])))], ["IEND", new Uint8Array()]] as const;
  const bytes = new Uint8Array(8 + chunks.reduce((sum, [, data]) => sum + data.length + 12, 0)); bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const data = new DataView(bytes.buffer); let offset = 8;
  for (const [type, payload] of chunks) {
    data.setUint32(offset, payload.length); bytes.set(new TextEncoder().encode(type), offset + 4); bytes.set(payload, offset + 8);
    data.setUint32(offset + 8 + payload.length, crc32(bytes.subarray(offset + 4, offset + 8 + payload.length))); offset += payload.length + 12;
  }
  return bytes;
}
function glb(image: Uint8Array, options: { primitives?: number; skin?: boolean; animation?: boolean; external?: boolean; wrongSource?: boolean; invalidTextureIndex?: boolean } = {}) {
  const binary: number[] = [], bufferViews: Record<string, unknown>[] = [];
  const append = (value: Uint8Array) => {
    while (binary.length % 4) binary.push(0);
    const index = bufferViews.length; bufferViews.push({ buffer: 0, byteOffset: binary.length, byteLength: value.length }); binary.push(...value); return index;
  };
  const positionView = append(new Uint8Array(new Float32Array(positions).buffer)), uvView = append(new Uint8Array(new Float32Array(uv).buffer));
  const indexView = append(new Uint8Array(new Uint16Array([0, 1, 2]).buffer)), imageView = append(image);
  const primitiveCount = options.primitives ?? 1;
  const doc = { asset: { version: "2.0" }, buffers: [{ byteLength: binary.length, ...options.external ? { uri: "https://forbidden.invalid/asset.bin" } : {} }], bufferViews,
    accessors: [{ bufferView: positionView, componentType: 5126, count: 3, type: "VEC3", min: [-1, 0, 0], max: [1, 1, 0] },
      { bufferView: uvView, componentType: 5126, count: 3, type: "VEC2" }, { bufferView: indexView, componentType: 5123, count: 3, type: "SCALAR" }],
    meshes: [{ name: "OriginalMesh", primitives: Array.from({ length: primitiveCount }, (_, material) => ({ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material })) }],
    materials: Array.from({ length: primitiveCount }, () => ({ extras: { nativeSourceReference: options.wrongSource ? "Textures.Wrong" : "Textures.Original" },
      pbrMetallicRoughness: { baseColorTexture: { index: options.invalidTextureIndex ? null : 0 } } })), textures: [{ source: 0 }], images: [{ name: "Textures.Original", bufferView: imageView, mimeType: "image/png" }],
    nodes: [{ name: "AuthoredSourceTransform", translation: [2, 3, 4], rotation: authoredRotation.asArray(), scale: [1, 2, .5], children: [1] },
      { name: "OriginalMesh", mesh: 0, translation: [.25, -.5, 1] }], scenes: [{ nodes: [0] }], scene: 0,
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
const releases: (() => void)[] = [], operations: Promise<unknown>[] = [], cleanups: (() => void)[] = [];
afterEach(async () => { for (const release of releases.splice(0)) release(); await Promise.allSettled(operations.splice(0));
  for (const cleanup of cleanups.splice(0).reverse()) cleanup(); gate.next = undefined; vi.restoreAllMocks(); });
async function fixture(options: Parameters<typeof glb>[1] & { sprite?: boolean; atlas?: boolean; animatedTexture?: boolean; effectiveOverrides?: Record<string, unknown> } = {}) {
  const engine = new NullEngine(), scene = new Scene(engine); cleanups.push(() => { scene.dispose(); engine.dispose(); });
  new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  const data = new Map<string, Uint8Array<ArrayBuffer>>(), resources: Record<string, EffectResource> = {}, readObjects: string[] = [];
  async function resource(object: string, bytes: Uint8Array<ArrayBuffer>, extension: string) {
    const hash = await sha256(bytes), assetId = `interlude:${object}`, file = `resources/${hash}.${extension}`;
    const value = { assetId, object, file, sha256: hash, bytes: bytes.length, source: { object } };
    resources[assetId] = value; data.set(file, bytes); return value;
  }
  const image = png(), texture = await resource("Textures.Original", image, "png");
  const inheritedTexture = await resource("Engine.S_Emitter", png(250), "png");
  const model = await resource("Meshes.Original", glb(image, options), "glb");
  const next = options.animatedTexture ? await resource("Textures.Next", png(64), "png") : null;
  const component: EffectComponent = { object: "Effects.Actor.Component", class: options.sprite ? "Engine.SpriteEmitter" : "Engine.MeshEmitter",
    actor: "Effects.Actor", emitterOrdinal: 2, sourcePointer: "/effects/0/children/0", properties: {}, effectiveProperties: {
      ...classDefaults["Engine.ParticleEmitter"], ...classDefaults[options.sprite ? "Engine.SpriteEmitter" : "Engine.MeshEmitter"],
      MaxParticles: 4, InitialParticlesPerSecond: 600, AutomaticInitialSpawning: false, RespawnDeadParticles: false,
      DrawStyle: 3, UseMeshBlendMode: false, RenderTwoSided: true, StartLocationRange: { X: { Min: 100, Max: 100 }, Y: { Min: 200, Max: 200 }, Z: { Min: 300, Max: 300 } },
      Texture: { object: options.sprite ? texture.object : inheritedTexture.object },
      ...options.atlas ? { TextureUSubdivisions: 2, TextureVSubdivisions: 2, SubdivisionStart: 2, SubdivisionEnd: 3 } : {},
      ...options.effectiveOverrides,
    }, bindings: { mesh: options.sprite ? null : model, texture: options.sprite ? texture : inheritedTexture,
      primitiveMaterials: options.sprite ? [] : Array.from({ length: options.primitives ?? 1 }, (_, primitiveIndex) => ({ meshIndex: 0, primitiveIndex,
        materialIndex: primitiveIndex, nativeSourceReference: texture.object, textureResourceKey: texture.assetId })) } };
  const textureGraph = next ? [{ object: texture.object, animationProperties: { AnimNext: { object: next.object }, MaxFrameRate: 10 } }] : [];
  const bundle: EffectBundle = { manifestSha256: "a".repeat(64), manifest: { schemaVersion: 1, kind: "native-effect-components", components: [component], resources,
    actors: [{ object: component.actor, effectiveProperties: { DrawScale: .05 } }], textureGraph },
    async readResource(record, signal) { signal.throwIfAborted(); readObjects.push(record.object); return data.get(record.file)!.slice(); } };
  return { engine, scene, bundle, component, data, model, texture, readObjects, signal: new AbortController() };
}
function counts(scene: Scene) { return { meshes: scene.meshes.length, transforms: scene.transformNodes.length, geometry: scene.geometries.length,
  materials: scene.materials.length, textures: scene.textures.length, cameras: scene.cameras.length }; }
function close(actual: readonly number[], expected: readonly number[]) {
  expect(actual).toHaveLength(expected.length); expect(Math.max(...actual.map((value, index) => Math.abs(value - expected[index]!)))).toBeLessThan(1e-5);
}
function steppedEmitter(component: EffectComponent, steps: number) {
  const record = parseEmitterRecord(component);
  const emitter = createEmitterSimulation(record, createRandomStream(deriveStreamSeed(7, "test", ["load-effect-component"])));
  const context = { owner: { location: { x: 0, y: 0, z: 0 }, rotation: { pitch: 0, yaw: 0, roll: 0 } }, emitterRotation: { pitch: 0, yaw: 0, roll: 0 },
    globalOffset: { x: 0, y: 0, z: 0 }, actorAutoReset: false, actorAutoDestroy: false, siblings: [emitter.runtime] };
  for (let step = 0; step < steps; step += 1) emitter.step(1 / 60, context);
  return emitter;
}
const presentation = { levelSeconds: 0, emitterRotation: { pitch: 0, yaw: 0, roll: 0 }, pinnedFrame: null, colourOverride: null };

describe("simulator-driven effect component", () => {
  it("bakes authored node transforms into the original primitive buffers and renders live particles as thin instances", async () => {
    const value = await fixture(), bytes = value.data.get(value.model.file)!.slice(), baseline = counts(value.scene);
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    expect(owner.root.parent).toBeNull(); expect(owner.root.isEnabled()).toBe(false);
    expect(owner.meshes).toHaveLength(1); expect(owner.meshes[0]!.isPickable).toBe(false); expect(owner.meshes[0]!.isVisible).toBe(false);
    const authored = Matrix.Translation(.25, -.5, 1).multiply(Matrix.Compose(new Vector3(1, 2, .5), authoredRotation, new Vector3(2, 3, 4)));
    const baked = [0, 1, 2].flatMap(vertex => Vector3.TransformCoordinates(Vector3.FromArray(positions, vertex * 3), authored).asArray());
    close(Array.from(owner.meshes[0]!.getVerticesData("position")!), baked);
    expect(Array.from(owner.meshes[0]!.getVerticesData("uv")!)).toEqual(uv);
    expect(value.data.get(value.model.file)).toEqual(bytes);
    expect(owner.meshes[0]!.metadata).toEqual({ nativeEmitterOrdinal: 2 });
    expect(owner.meshes[0]!.alphaIndex).toBe(Number.MAX_VALUE);
    expect(owner.materials[0]!.material.name).toBe("UE2 particle material: Effects.Actor.Component");
    expect(value.readObjects).toEqual(["Meshes.Original", "Textures.Original"]);
    const emitter = steppedEmitter(value.component, 2);
    expect(owner.render(emitter, presentation)).toBe(emitter.liveSlots().length);
    expect(owner.meshes[0]!.thinInstanceCount).toBe(4); expect(owner.meshes[0]!.isVisible).toBe(true);
    const matrices = owner.meshes[0]!.thinInstanceGetWorldMatrices();
    close(matrices[0]!.getTranslation().asArray(), [1, 3, 2]);
    owner.dispose(); expect(counts(value.scene)).toEqual(baseline);
  });

  it("compiles each particle material for one instanced draw and restores the live instance count afterwards", async () => {
    const value = await fixture();
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    owner.render(steppedEmitter(value.component, 2), presentation);
    const mesh = owner.meshes[0]!, compiles: { mesh: unknown; options: unknown; instancesDuringCompile: number }[] = [];
    vi.spyOn(owner.materials[0]!.material, "forceCompilationAsync").mockImplementation(async (compiledMesh, options) => {
      compiles.push({ mesh: compiledMesh, options, instancesDuringCompile: mesh.thinInstanceCount });
    });
    await owner.compileMaterials();
    expect(compiles).toHaveLength(1);
    expect(compiles[0]!.mesh).toBe(mesh);
    expect(compiles[0]).toMatchObject({ options: { useInstances: true }, instancesDuringCompile: 1 });
    expect(mesh.thinInstanceCount).toBe(4); expect(mesh.isVisible).toBe(true);
    owner.dispose();
  });

  it("gives every primitive its own library material bound to the primitive PNG instead of inherited Engine.S_Emitter", async () => {
    const value = await fixture({ primitives: 2 });
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    expect(owner.meshes).toHaveLength(2); expect(owner.materials).toHaveLength(2);
    expect(owner.meshes.map(mesh => mesh.material)).toEqual(owner.materials.map(binding => binding.material));
    expect(value.readObjects).not.toContain("Engine.S_Emitter"); owner.dispose();
  });

  it("follows the AnimNext chain on the level clock through the library frame rule and pins a selected frame", async () => {
    const value = await fixture({ animatedTexture: true });
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    const emitter = steppedEmitter(value.component, 1);
    owner.render(emitter, { ...presentation, levelSeconds: 0 });
    expect(owner.materials[0]!.inspect().textureName).toBe("Effect texture: Textures.Original");
    owner.render(emitter, { ...presentation, levelSeconds: .15 });
    expect(owner.materials[0]!.inspect().textureName).toBe("Effect texture: Textures.Next");
    owner.render(emitter, { ...presentation, levelSeconds: .15, pinnedFrame: owner.frames[0]! });
    expect(owner.materials[0]!.inspect().textureName).toBe("Effect texture: Textures.Original");
    owner.dispose();
  });

  it("draws sprites on a unit quad whose half extents, roll and atlas cell come from the simulator", async () => {
    const value = await fixture({ sprite: true, atlas: true });
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    const quad = owner.meshes[0]!.getVerticesData("position")!;
    expect(Math.max(...quad)).toBe(1); expect(Math.min(...quad.filter((_, index) => index % 3 !== 2))).toBe(-1);
    expect(owner.meshes[0]!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    expect(owner.render(steppedEmitter(value.component, 1), presentation)).toBe(4);
    expect(value.readObjects).toEqual(["Textures.Original"]); owner.dispose();
  });

  it("hands an oriented sprite the camera location in its own mesh frame under a turned and moved effect root", async () => {
    const value = await fixture({ sprite: true, effectiveOverrides: { UseDirectionAs: 1, StartVelocityRange: { X: { Min: 50, Max: 50 }, Y: { Min: 0, Max: 0 }, Z: { Min: 0, Max: 0 } } } });
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    const turnedRoot = new TransformNode("turned effect root", value.scene);
    turnedRoot.position.set(3, 1, -2); turnedRoot.rotationQuaternion = Quaternion.FromEulerAngles(0, 1.1, .2);
    owner.root.parent = turnedRoot;
    const emitter = steppedEmitter(value.component, 2), mesh = owner.meshes[0]!;
    expect(owner.render(emitter, presentation)).toBe(4);
    const cameraWorld = value.scene.activeCamera!.globalPosition;
    const cameraInMesh = worldPositionToSource(Vector3.TransformCoordinates(cameraWorld, Matrix.Invert(mesh.computeWorldMatrix(true))));
    expect(Math.abs(cameraInMesh.x - worldPositionToSource(cameraWorld).x)).toBeGreaterThan(1);
    const slot = emitter.liveSlots()[0]!, record = parseEmitterRecord(value.component);
    if (record.emitterClass !== "Engine.SpriteEmitter") throw new Error("the oriented fixture is not a sprite emitter");
    const halfAxes = orientedSpriteHalfAxes({
      directionUsage: 1, location: readSlotVector(emitter.columns.location, slot), oldLocation: readSlotVector(emitter.columns.oldLocation, slot),
      size: readSlotVector(emitter.columns.size, slot), cameraLocation: cameraInMesh,
      realProjectionNormal: realProjectionNormal(record.ProjectionNormal), workingProjectionNormal: realProjectionNormal(record.ProjectionNormal),
    });
    const instance = mesh.thinInstanceGetWorldMatrices()[0]!.m;
    const right = sourcePositionToWorld(halfAxes.right), up = sourcePositionToWorld(halfAxes.up);
    close([instance[0]!, instance[1]!, instance[2]!, instance[4]!, instance[5]!, instance[6]!], [right.x, right.y, right.z, up.x, up.y, up.z]);
    expect(Math.hypot(right.x, right.y, right.z)).toBeGreaterThan(0);
    expect(owner.materials[0]!.material.options.defines).toEqual([]);
    owner.dispose();
  });

  it.each(["skin", "animation", "external", "wrongSource", "invalidTextureIndex"] as const)("rejects unsupported %s without leaving resources", async field => {
    const value = await fixture({ [field]: true }), baseline = counts(value.scene);
    await expect(loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal)).rejects.toThrow();
    expect(counts(value.scene)).toEqual(baseline);
  });

  it("refuses corrupted GLB bytes, stale primitive joins and records without their class defaults", async () => {
    const value = await fixture(), baseline = counts(value.scene), original = value.data.get(value.model.file)!;
    value.data.set(value.model.file, new Uint8Array([1, 2, 3]));
    await expect(loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal)).rejects.toThrow("hash/length");
    value.data.set(value.model.file, original); value.component.bindings.primitiveMaterials[0]!.materialIndex = 4;
    await expect(loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal)).rejects.toThrow("binding differs");
    value.component.bindings.primitiveMaterials[0]!.materialIndex = 0;
    delete value.component.effectiveProperties.ZTest;
    await expect(loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal)).rejects.toThrow("ZTest has no Interlude class default");
    expect(counts(value.scene)).toEqual(baseline);
  });

  it("cleans a late GLB after abort and preserves an unrelated material", async () => {
    const value = await fixture(), original = new StandardMaterial("survivor", value.scene), baseline = counts(value.scene);
    let release!: () => void, loaded!: (container: AssetContainer) => void;
    const hold = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<AssetContainer>(resolve => { loaded = resolve; });
    releases.push(release); gate.next = async container => { loaded(container); await hold; };
    const pending = loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal).catch(error => error as Error); operations.push(pending);
    await ready; value.signal.abort(); release(); expect(await pending).toMatchObject({ name: "AbortError" });
    expect(counts(value.scene)).toEqual(baseline); expect(value.scene.materials).toContain(original);
  });

  it("excludes runtime geometry and materials from serialization and never disposes later foreign attachments or materials", async () => {
    const value = await fixture(), owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    const foreignMaterial = new StandardMaterial("foreign", value.scene), foreign = new TransformNode("foreign node", value.scene);
    foreign.parent = owner.meshes[0]!;
    const disposeMaterial = vi.spyOn(foreignMaterial, "dispose");
    const serialized = SceneSerializer.Serialize(value.scene) as { meshes: { id: string }[]; transformNodes: { id: string }[]; materials: { id: string }[] };
    expect(serialized.meshes.some(row => owner.meshes.some(mesh => row.id === mesh.id))).toBe(false);
    expect(serialized.transformNodes.some(row => row.id === owner.root.id)).toBe(false);
    expect(serialized.materials.some(row => row.id === owner.materials[0]!.material.id)).toBe(false);
    owner.dispose(); owner.dispose(); expect(foreign.isDisposed()).toBe(false); expect(foreign.parent).toBeNull();
    expect(disposeMaterial).not.toHaveBeenCalled(); expect(owner.inspection().status).toBe("disposed");
    foreign.dispose(); foreignMaterial.dispose();
  });

  it("disposes an active handle on abort and refuses a scene disposed during the source load", async () => {
    const value = await fixture(), baseline = counts(value.scene);
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal); value.signal.abort();
    expect(owner.inspection().status).toBe("disposed"); expect(counts(value.scene)).toEqual(baseline);
    const late = await fixture();
    const read = late.bundle.readResource.bind(late.bundle);
    late.bundle.readResource = async (resource, signal) => { const bytes = await read(resource, signal); late.scene.dispose(); return bytes; };
    await expect(loadEffectComponent(late.scene, late.bundle, late.component, late.signal.signal)).rejects.toThrow();
  });
});

async function spriteAndMeshMaterialsActor() {
  const sprite = await fixture({ sprite: true }), mesh = await fixture();
  const spriteComponent: EffectComponent = { ...sprite.component, object: "Effects.Actor.SpriteEmitter0", emitterOrdinal: 0 };
  const meshComponent: EffectComponent = { ...mesh.component, object: "Effects.Actor.MeshEmitter1", emitterOrdinal: 1,
    effectiveProperties: { ...mesh.component.effectiveProperties, UseMeshBlendMode: true } };
  const bundle: EffectBundle = { manifestSha256: "b".repeat(64),
    manifest: { ...sprite.bundle.manifest, components: [spriteComponent, meshComponent],
      resources: { ...sprite.bundle.manifest.resources, ...mesh.bundle.manifest.resources },
      actors: [{ object: "Effects.Actor", effectiveProperties: { ...classDefaults["Engine.Emitter"], Emitters: [{ symbol: "SpriteEmitter0" }, { symbol: "MeshEmitter1" }] } }] },
    async readResource(record, signal) { signal.throwIfAborted(); return (sprite.data.get(record.file) ?? mesh.data.get(record.file))!.slice(); } };
  return { scene: sprite.scene, bundle, signal: sprite.signal };
}

describe("a mesh emitter that keeps its static mesh materials", () => {
  it("loads as a component with nothing drawn and its UseMeshBlendMode gap, releasing the source mesh and textures", async () => {
    const value = await fixture(), baseline = counts(value.scene);
    value.component.effectiveProperties.UseMeshBlendMode = true;
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    expect(owner.meshes).toEqual([]); expect(owner.materials).toEqual([]);
    expect(counts(value.scene)).toEqual({ ...baseline, transforms: baseline.transforms + 1 });
    expect(owner.inspection()).toMatchObject({ status: "ready", notDrawnReason: "emitter-feature-unported:UseMeshBlendMode", meshes: [], materials: [], instanceCapacity: 0 });
    const emitter = steppedEmitter(value.component, 2);
    expect(emitter.liveSlots().length).toBeGreaterThan(0);
    expect(owner.render(emitter, presentation)).toBe(0);
    expect(emitter.counters.inactive).toBe(true);
    owner.dispose(); expect(counts(value.scene)).toEqual(baseline);
  });

  it("leaves the actor loaded with its sprite emitter drawn, the mesh emitter not drawn and listed in featureGaps", async () => {
    const value = await spriteAndMeshMaterialsActor();
    const playback = await loadEmitterActorPlayback(value.scene, value.bundle, { actorObject: "Effects.Actor", emitterObjects: null, sessionSeed: 3 }, value.signal.signal);
    playback.start();
    for (let frame = 0; frame < 3; frame += 1) playback.advance(1 / 30);
    const [spriteComponent, meshComponent] = playback.components;
    expect(spriteComponent!.meshes[0]!.thinInstanceCount).toBeGreaterThan(0);
    expect(meshComponent!.meshes).toEqual([]);
    expect(meshComponent!.inspection().notDrawnReason).toBe("emitter-feature-unported:UseMeshBlendMode");
    expect(playback.inspect().featureGaps).toEqual(["Effects.Actor.MeshEmitter1 emitter-feature-unported:UseMeshBlendMode"]);
    playback.dispose();
  });
});

describe("unresolved primitive textures and simulator atlas cells", () => {
  const unresolvedImageRoute = "unproved-or-different-image-route";

  it("parses a null primitive texture key only beside a texture identity status that is not exact", async () => {
    const value = await fixture(), primitive = value.component.bindings.primitiveMaterials[0]!;
    Object.assign(primitive, { textureResourceKey: null, textureIdentityStatus: unresolvedImageRoute });
    expect(parseEffectManifest(structuredClone(value.bundle.manifest)).components[0]!.bindings.primitiveMaterials[0]!.textureResourceKey).toBeNull();
    primitive.textureIdentityStatus = exactTextureIdentityStatus;
    expect(() => parseEffectManifest(structuredClone(value.bundle.manifest))).toThrow(/exact primitive texture identity has no texture resource/);
  });

  it("loads a mesh component with an unresolved primitive texture as not drawn under its status without reading the mesh", async () => {
    const value = await fixture();
    Object.assign(value.component.bindings.primitiveMaterials[0]!, { textureResourceKey: null, textureIdentityStatus: unresolvedImageRoute });
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    expect(owner.meshes).toEqual([]); expect(owner.frames).toEqual([]);
    expect(owner.inspection()).toMatchObject({ status: "ready", notDrawnReason: `effect-primitive-texture-unresolved:${unresolvedImageRoute}`, instanceCapacity: 0 });
    expect(owner.render(steppedEmitter(value.component, 1), presentation)).toBe(0);
    expect(value.readObjects).toEqual([]);
    owner.dispose();
  });

  it("lists the atlas tiles the simulator draws, so SubdivisionStart 4 above SubdivisionEnd 3 gives tile 4 alone", async () => {
    const value = await fixture({ sprite: true, effectiveOverrides: { TextureUSubdivisions: 4, TextureVSubdivisions: 4, SubdivisionStart: 4, SubdivisionEnd: 3 } });
    const owner = await loadEffectComponent(value.scene, value.bundle, value.component, value.signal.signal);
    expect(owner.frames.map(frame => frame.sourceTile)).toEqual([4]);
    const emitter = steppedEmitter(value.component, 1) as SpriteEmitterSimulation;
    expect(new Set(emitter.liveSlots().map(slot => emitter.atlasCell(slot).cell))).toEqual(new Set([4]));
    owner.dispose();
    const ranged = await fixture({ sprite: true, effectiveOverrides: { TextureUSubdivisions: 4, TextureVSubdivisions: 4, SubdivisionStart: 9, SubdivisionEnd: 12 } });
    expect(effectFrames(ranged.bundle.manifest, ranged.component, ranged.texture).map(frame => frame.sourceTile)).toEqual([9, 10, 11]);
  });
});
