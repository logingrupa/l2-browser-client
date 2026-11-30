import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { sha256 } from "../../src/assets/package/readAssetPackage";
import { loadNativeTileMovers } from "../../src/scene/world/loadNativeTileMovers";
import { createNativeMoverTargets } from "../../src/scene/world/nativeMoverTargets";
import type { NativeMoverRecord } from "../../src/scene/world/nativeMoverManifest";

vi.mock("@babylonjs/core/Loading/sceneLoader", () => ({ LoadAssetContainerAsync: vi.fn() }));
const encode = (v: unknown): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(v));
function glb() {
  const json = encode({ asset: { version: "2.0" } }), length = (json.length + 3) & ~3;
  const bytes = new Uint8Array(20 + length), view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, bytes.length, true);
  view.setUint32(12, length, true); view.setUint32(16, 0x4e4f534a, true); bytes.fill(32, 20); bytes.set(json, 20); return bytes;
}
describe("native tile mover loading", () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); scene.useRightHandedSystem = true; vi.mocked(LoadAssetContainerAsync).mockReset(); });
  afterEach(() => { scene.dispose(); engine.dispose(); vi.unstubAllGlobals(); });
  function container(animated = false) {
    const value = new AssetContainer(scene), mesh = MeshBuilder.CreateBox("original door", { width: 1.5, height: 3, depth: .1 }, scene);
    mesh.position.set(.75, 1.5, 0); const material = new StandardMaterial("original opaque material", scene); mesh.material = material;
    value.meshes.push(mesh); value.materials.push(material);
    if (animated) value.animationGroups.push(new AnimationGroup("unexpected clip", scene));
    value.removeAllFromScene(); return value;
  }
  it("disposes every node it created when instancing a later mover throws", async () => {
    const retained = MeshBuilder.CreateBox("retained authored object", {}, scene), template = container();
    const mover = (id: number, modelId: string): NativeMoverRecord => ({ id: `interlude:20_20.Mover${id}`, modelId, serverObject: { realId: id, id, type: 1 },
      closedMatrix: Array.from(Matrix.Identity().asArray()), openMatrix: Array.from(Matrix.Translation(0, 1, 0).asArray()), moveTimeSeconds: 1,
      initialKey: 0, initiallyClosed: true });
    const broken = { instantiateModelsToScene: () => { MeshBuilder.CreateBox("half instanced", {}, scene); throw new Error("instancing failed"); } } as unknown as AssetContainer;
    const templates = new Map([["interlude:good", template], ["interlude:broken", broken]]);
    expect(() => createNativeMoverTargets(scene, templates, [mover(1, "interlude:good"), mover(2, "interlude:broken")], () => {})).toThrow(/instancing failed/);
    expect(scene.meshes).toEqual([retained]); expect(scene.transformNodes).toHaveLength(0);
    template.dispose();
  });
  it("loads tile movers closed from a pinned tile manifest without marking any mesh for collision", async () => {
    const bytes = glb(), archive = "a".repeat(64), modelId = "interlude:l2fortress_02_s.Fort02_indoor";
    const manifest = { kind: "native-tile-movers", schemaVersion: 1, tileId: "20_20", sourceMap: { path: "maps/20_20.unr", sha256: "c".repeat(64) },
      classEvidence: {}, gaps: [],
      models: [{ id: modelId, sourceObject: "l2fortress_02_s.Fort02_indoor", archive: { resource: `/l2/${archive}/asset.l2asset`, sha256: archive, bytes: 500 },
        model: { resource: `/l2/${archive}/model.glb`, sha256: await sha256(bytes), bytes: bytes.length } }],
      movers: [1, 24].map((id, i) => ({ id: `interlude:20_20.Mover${id}`, actorName: `Mover${id}`, exportIndex: id, modelId,
        serverObject: { realId: 20200000 + id, id, type: 1 }, closedMatrix: Array.from(Matrix.Translation(i * 4, 0, 0).asArray()),
        openMatrix: Array.from(Matrix.Translation(i * 4, 1.36, 0).asArray()), moveTimeSeconds: 1, initialKey: 0, initiallyClosed: true,
        keys: [], sounds: [], collision: { decision: "slots", slots: [0], evidence: [] } })) };
    const manifestBytes = encode(manifest), identity = await sha256(manifestBytes), path = `/l2/movers/${identity}/tile-movers.json`;
    const responses = new Map<string, Uint8Array<ArrayBuffer>>([[path, manifestBytes], [manifest.models[0]!.model.resource, bytes]]);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(responses.get(url)?.slice().buffer ?? "missing", { status: responses.has(url) ? 200 : 404 })));
    vi.mocked(LoadAssetContainerAsync).mockImplementation(async () => container());
    const movers = await loadNativeTileMovers(scene, { kind: "movers", manifest: path, manifestSha256: identity, manifestBytes: manifestBytes.length },
      new AbortController().signal);
    expect(movers.targets.map(target => target.source.id)).toEqual(["interlude:20_20.Mover1", "interlude:20_20.Mover24"]);
    expect(movers.targets.map(target => target.inspection().matrix)).toEqual(manifest.movers.map(mover => mover.closedMatrix));
    const meshes = movers.targets.flatMap(target => [...target.meshes]);
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.every(mesh => mesh.metadata.worldCollision === undefined && mesh.metadata.nativeMoverId)).toBe(true);
    const [first, second] = movers.targets;
    expect(first!.root.doNotSerialize).toBe(true); expect(first!.meshes[0]!.material).toBe(second!.meshes[0]!.material);
    expect(meshes.every(mesh => mesh.metadata.worldSupportsWalking === false && mesh.isPickable)).toBe(true);
    first!.requestToggle(); first!.advance(.5); expect(first!.inspection().matrix[13]).toBeCloseTo(.68); expect(second!.inspection().matrix[13]).toBe(0);
    movers.dispose(); expect(scene.meshes).toHaveLength(0); expect(scene.transformNodes).toHaveLength(0);
  });
});
