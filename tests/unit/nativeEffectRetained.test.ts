import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { SceneSerializer } from "@babylonjs/core/Misc/sceneSerializer";
import "@babylonjs/core/Materials/standardMaterial";
import { sha256 } from "../../src/assets/package/readAssetPackage";
import { parseEffectManifest, type EffectBundle, type EffectComponent, type EffectResource } from "../../src/effects/nativeEffectComponents";
import { loadEffectComponent } from "../../src/effects/loadEffectComponent";
import { createEmitterSimulation } from "../../src/effects/particles/sim/emitterActor";
import { parseEmitterRecord } from "../../src/effects/particles/sim/emitterRecords";
import { createRandomStream, deriveStreamSeed } from "../../src/shared/random";
import { syntheticEffectGlb, syntheticEffectPng } from "../support/syntheticEffectModel";

const alphaModeByDrawStyle: Readonly<Record<number, string>> = { 3: "ALPHA_ONEONE", 6: "ALPHA_SCREENMODE" };
const retainedManifestSha256 = "82e36ae7305abade2520dba335839c7422d878e6c07caa95323b47f7626f0afd";
const retainedDirectory = `artifacts/native-parity/research/native-power-strike-components-20261107/staging/output/${retainedManifestSha256}`;
const retainedManifestPath = `${retainedDirectory}/manifest.json`;
const retainedManifestBytes = existsSync(retainedManifestPath) ? readFileSync(retainedManifestPath) : null;
const syntheticClassDefaults = JSON.parse(readFileSync("tests/fixtures/particles/synthetic-class-defaults.json", "utf8")) as Record<string, Record<string, unknown>>;

async function expectComponentPlaysWithoutMutatingRecords(bundle: EffectBundle, component: EffectComponent) {
  const engine = new NullEngine(), scene = new Scene(engine), signal = new AbortController().signal;
  new FreeCamera("retained effect view", new Vector3(0, 1, -5), scene);
  const manifestBefore = JSON.stringify(bundle.manifest);
  try {
    const loaded = await loadEffectComponent(scene, bundle, component, signal);
    expect(loaded.root.isEnabled()).toBe(false);
    expect(loaded.meshes.length).toBeGreaterThan(0);
    expect(loaded.meshes.every(mesh => mesh.getTotalVertices() > 0 && !mesh.isPickable && mesh.doNotSerialize)).toBe(true);
    expect(loaded.meshes.every(mesh => (mesh.metadata as { nativeEmitterOrdinal: number }).nativeEmitterOrdinal === component.emitterOrdinal)).toBe(true);
    expect(loaded.materials.map(binding => binding.inspect().babylonAlphaMode)).toEqual(loaded.materials.map(() => alphaModeByDrawStyle[loaded.record.DrawStyle]));
    const emitter = createEmitterSimulation(parseEmitterRecord(component), createRandomStream(deriveStreamSeed(1, "test", [component.object])));
    const context = { owner: { location: { x: 0, y: 0, z: 0 }, rotation: { pitch: 0, yaw: 0, roll: 0 } }, emitterRotation: { pitch: 0, yaw: 0, roll: 0 },
      globalOffset: { x: 0, y: 0, z: 0 }, actorAutoReset: false, actorAutoDestroy: false, siblings: [emitter.runtime] };
    let renderedPeak = 0;
    for (let step = 0; step < 120; step += 1) {
      emitter.step(1 / 60, context);
      renderedPeak = Math.max(renderedPeak, loaded.render(emitter, { levelSeconds: step / 60, emitterRotation: { pitch: 0, yaw: 0, roll: 0 }, pinnedFrame: null, colourOverride: null }));
    }
    expect(renderedPeak).toBeGreaterThan(0);
    const serialized = SceneSerializer.Serialize(scene);
    expect((serialized.meshes ?? []).map((mesh: { name: string }) => mesh.name)).toEqual([]);
    expect((serialized.materials ?? []).map((material: { name: string }) => material.name)).toEqual([]);
    loaded.dispose();
    expect(scene.meshes).toHaveLength(0); expect(scene.materials).toHaveLength(0); expect(scene.textures).toHaveLength(0);
    expect(JSON.stringify(bundle.manifest)).toBe(manifestBefore);
  } finally { scene.dispose(); engine.dispose(); }
}

async function syntheticRetainedEffectBundle(): Promise<EffectBundle> {
  const resourceBytesByFile = new Map<string, Uint8Array<ArrayBuffer>>(), resources: Record<string, EffectResource> = {};
  const syntheticResource = async (object: string, bytes: Uint8Array<ArrayBuffer>, extension: "glb" | "png") => {
    const hash = await sha256(bytes), file = `resources/${hash}.${extension}`;
    const resource: EffectResource = { assetId: `synthetic:${object}`, object, file, sha256: hash, bytes: bytes.length, source: { object, synthetic: true } };
    resources[resource.assetId] = resource; resourceBytesByFile.set(file, bytes); return resource;
  };
  const actor = "synthetic.retained_effect";
  const primitiveTexturePng = syntheticEffectPng(200), primitiveTexture = await syntheticResource(`${actor}.PrimitiveTexture`, primitiveTexturePng, "png");
  const meshEmitterTexture = await syntheticResource(`${actor}.MeshEmitterTexture`, syntheticEffectPng(90), "png");
  const spriteTexture = await syntheticResource(`${actor}.SpriteTexture`, syntheticEffectPng(40), "png");
  const model = await syntheticResource(`${actor}.Mesh`, syntheticEffectGlb(primitiveTexturePng, primitiveTexture.object), "glb");
  const spawnedOnce = { MaxParticles: 4, InitialParticlesPerSecond: 600, AutomaticInitialSpawning: false, RespawnDeadParticles: false };
  const meshEmitter: EffectComponent = { object: `${actor}.MeshEmitter0`, class: "Engine.MeshEmitter", actor, emitterOrdinal: 0, sourcePointer: "/effects/0/children/0",
    properties: {}, effectiveProperties: { ...syntheticClassDefaults["Engine.ParticleEmitter"], ...syntheticClassDefaults["Engine.MeshEmitter"], ...spawnedOnce,
      DrawStyle: 3, UseMeshBlendMode: false, RenderTwoSided: true, Texture: { object: meshEmitterTexture.object } },
    bindings: { mesh: model, texture: meshEmitterTexture, primitiveMaterials: [{ meshIndex: 0, primitiveIndex: 0, materialIndex: 0,
      nativeSourceReference: primitiveTexture.object, textureResourceKey: primitiveTexture.assetId }] } };
  const spriteEmitter: EffectComponent = { object: `${actor}.SpriteEmitter1`, class: "Engine.SpriteEmitter", actor, emitterOrdinal: 1, sourcePointer: "/effects/0/children/1",
    properties: {}, effectiveProperties: { ...syntheticClassDefaults["Engine.ParticleEmitter"], ...syntheticClassDefaults["Engine.SpriteEmitter"], ...spawnedOnce,
      DrawStyle: 6, Texture: { object: spriteTexture.object } },
    bindings: { mesh: null, texture: spriteTexture, primitiveMaterials: [] } };
  const manifestBytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, kind: "native-effect-components", id: "synthetic:retained-effect",
    components: [meshEmitter, spriteEmitter], resources, actors: [{ object: actor, effectiveProperties: {} }], textureGraph: [] }));
  return { manifest: parseEffectManifest(JSON.parse(new TextDecoder().decode(manifestBytes))), manifestSha256: await sha256(manifestBytes),
    async readResource(resource, signal) { signal.throwIfAborted(); return resourceBytesByFile.get(resource.file)!.slice(); } };
}

function retainedEffectBundle(manifestBytes: Buffer): EffectBundle {
  return { manifest: parseEffectManifest(JSON.parse(manifestBytes.toString("utf8"))), manifestSha256: retainedManifestSha256, readResource: async (resource, signal) => {
    signal.throwIfAborted(); const bytes = new Uint8Array(await readFile(resolve(retainedDirectory, resource.file))); signal.throwIfAborted(); return bytes;
  } };
}

const syntheticBundle = await syntheticRetainedEffectBundle();

describe("synthetic effect components render through the simulator and the UE2 particle material", () => {
  it.each(syntheticBundle.manifest.components)("plays $object without mutating source records", component =>
    expectComponentPlaysWithoutMutatingRecords(syntheticBundle, component));
});

describe.skipIf(retainedManifestBytes === null)(
  `retained Power Strike components render through the simulator and the UE2 particle material, skipped while manifest ${retainedManifestSha256} is absent at ${retainedManifestPath}`, () => {
    const retainedBundle = retainedManifestBytes === null ? null : retainedEffectBundle(retainedManifestBytes);
    it("reads the manifest whose sha256 is the retained bundle identity", () => {
      expect(createHash("sha256").update(retainedManifestBytes ?? new Uint8Array()).digest("hex")).toBe(retainedManifestSha256);
    });
    it.each(retainedBundle === null ? [] : retainedBundle.manifest.components.map(component => ({ object: component.object, bundle: retainedBundle, component })))(
      "plays $object without mutating source records", ({ bundle, component }) => expectComponentPlaysWithoutMutatingRecords(bundle, component));
  });
