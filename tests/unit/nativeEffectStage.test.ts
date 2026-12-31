import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const { planNativeEffectStage, applyNativeEffectStage, stageNativeEffect } =
  await import(pathToFileURL(resolve("scripts/stage-native-effect.mjs")).href);
const roots: string[] = [], hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");
const encode = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jL1sAAAAASUVORK5CYII=", "base64");
type Json = Record<string, any>;
async function tree(root: string): Promise<Record<string, { sha256: string; mtimeMs: number }>> {
  const result: Record<string, { sha256: string; mtimeMs: number }> = {};
  async function walk(path: string, prefix: string) {
    for (const row of await fs.readdir(path, { withFileTypes: true })) {
      if (row.isDirectory()) await walk(join(path, row.name), prefix + row.name + "/");
      else result[prefix + row.name] = { sha256: hash(await fs.readFile(join(path, row.name))), mtimeMs: (await fs.stat(join(path, row.name))).mtimeMs };
    }
  }
  await walk(root, ""); return result;
}
function model() {
  const doc = { asset: { version: "2.0" }, buffers: [{ byteLength: png.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: png.length }],
    images: [{ bufferView: 0, mimeType: "image/png" }], textures: [{ source: 0 }],
    materials: [{ extras: { nativeSourceReference: "Fixture.TextureA" }, pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ material: 0, attributes: {} }] }] };
  const raw = Buffer.from(JSON.stringify(doc)), json = Buffer.concat([raw, Buffer.alloc((4 - raw.length % 4) % 4, 32)]);
  const bin = Buffer.concat([png, Buffer.alloc((4 - png.length % 4) % 4)]), header = Buffer.alloc(12), a = Buffer.alloc(8), b = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + bin.length, 8);
  a.writeUInt32LE(json.length); a.writeUInt32LE(0x4e4f534a, 4); b.writeUInt32LE(bin.length); b.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, a, json, b, bin]);
}
async function fixture() {
  const root = await fs.mkdtemp(join(tmpdir(), "native-effect-stage-test-")); roots.push(root);
  const bundleDir = join(root, "bundle"), outputDir = join(root, "runtime"), products = new Map<string, Buffer>();
  const assets: Json[] = [];
  function asset(kind: string, object: string, primary: Buffer) {
    const archive = Buffer.from(`retained fixture archive: ${object}`), prefix = `assets/${hash(archive)}`;
    const file = kind === "texture" ? "texture.png" : kind === "model" ? "model.glb" : "audio.wav", id = `interlude:${object}`;
    const metadata = { schemaVersion: 1, id, kind, source: { object, sha256: "a".repeat(64) },
      files: [{ path: file, bytes: primary.length, sha256: hash(primary) }], [kind === "texture" ? "image" : kind]: { file } };
    products.set(`${prefix}/${file}`, primary); products.set(`${prefix}/asset.json`, encode(metadata)); products.set(`${prefix}/asset.l2asset`, archive);
    assets.push({ id, object, kind, primary: `${prefix}/${file}`, manifest: `${prefix}/asset.json`, archive: `${prefix}/asset.l2asset`, archiveSha256: hash(archive) });
  }
  asset("texture", "Fixture.TextureA", png); asset("texture", "Fixture.TextureB", png);
  asset("model", "Fixture.Mesh", model()); asset("audio", "Fixture.Sound", Buffer.from("not staged audio"));
  const meshProperties = { Name: "MeshA", StaticMesh: { object: "Fixture.Mesh" }, Texture: { object: "Engine.S_Emitter" }, DrawStyle: 3, ZTest: true };
  const spriteProperties = { Name: "SpriteB", Texture: { object: "Fixture.TextureA" }, TextureUSubdivisions: 2, TextureVSubdivisions: 2, SubdivisionStart: 2, SubdivisionEnd: 3 };
  const order = [{ symbol: "MeshA" }, { symbol: "SpriteB" }];
  const graph: Json = { skillRow: { skill_id: 3, skill_level: 1 }, soundRow: { sound: "Fixture.Sound" }, classDefaults: [],
    associations: [{ effectObject: "fixture.actor", dispatchStages: ["init"] }], stages: [],
    sourceDispatch: { bindings: [{ stage: "init", effectObject: "Fixture.Actor" }] },
    effects: [{ object: "fixture.actor", properties: { Emitters: order }, effectiveProperties: { Emitters: order, DrawScale: 2 },
      children: [{ name: "SpriteB", object: "fixture.actor.SpriteB", class: "Engine.SpriteEmitter", properties: spriteProperties, effectiveProperties: spriteProperties },
        { name: "MeshA", object: "fixture.actor.MeshA", class: "Engine.MeshEmitter", properties: meshProperties, effectiveProperties: meshProperties }] }],
    nativeObjects: [{ source: { object: "Fixture.TextureA", class: "Texture" }, properties: { AnimNext: { object: "Fixture.TextureB" }, MinFrameRate: 18, MaxFrameRate: 18, TotalFrameNum: 2 }, effectiveProperties: {} },
      { source: { object: "Fixture.TextureB", class: "Texture" }, properties: {}, effectiveProperties: {} }], unresolvedDependencies: [] };
  const manifest: Json = { schemaVersion: 1, kind: "native-effect-bundle", id: "fixture:skill3", skillId: 3, level: 1,
    sourceGraph: "effect-source.json", sourceFiles: [], associations: graph.associations, assets, files: [] };
  async function save() {
    products.set("effect-source.json", encode(graph));
    manifest.files = [...products].map(([file, bytes]) => ({ file, bytes: bytes.length, sha256: hash(bytes) }));
    for (const [file, bytes] of [...products, ["manifest.json", encode(manifest)] as [string, Buffer]]) {
      await fs.mkdir(dirname(join(bundleDir, file)), { recursive: true }); await fs.writeFile(join(bundleDir, file), bytes);
    }
  }
  await save(); return { root, bundleDir, outputDir, options: { bundleDir, outputDir }, graph, manifest, products, save };
}
async function removeTestRoots() {
  for (const root of roots.splice(0)) {
    const real = await fs.realpath(root);
    if (dirname(real) !== await fs.realpath(tmpdir()) || !basename(real).startsWith("native-effect-stage-test-")) throw Error("Unexpected cleanup root");
    await fs.rm(real, { recursive: true, force: true });
  }
}
afterAll(removeTestRoots);

function refusalOf(pending: Promise<unknown>): Promise<unknown> {
  return pending.then(() => null, (refusal: unknown) => refusal);
}

async function stagedSharedFixture() {
  const sharedFixture = await fixture(), bundleTreeBeforePlan = await tree(sharedFixture.bundleDir);
  const plan = await planNativeEffectStage(sharedFixture.options);
  const bundleTreeAfterPlan = await tree(sharedFixture.bundleDir), outputExistedAfterPlan = existsSync(sharedFixture.outputDir);
  const production = await applyNativeEffectStage(plan), stagedTree = await tree(production.outputDirectory);
  const repeatedStatus = (await applyNativeEffectStage(plan)).status, verifiedStatus = (await applyNativeEffectStage(plan, { verifyOnly: true })).status;
  const stagedTreeAfterRepeats = await tree(production.outputDirectory), bundleTreeAfterRepeats = await tree(sharedFixture.bundleDir);
  const independentProduction = await stageNativeEffect({ ...sharedFixture.options, outputDir: join(sharedFixture.root, "other") });
  return { fixture: sharedFixture, bundleTreeBeforePlan, bundleTreeAfterPlan, outputExistedAfterPlan, plan, production, stagedTree,
    repeatedStatus, verifiedStatus, stagedTreeAfterRepeats, bundleTreeAfterRepeats, independentProduction };
}

async function staleManifestAndMissingVerifyRefusals() {
  const refusedFixture = await fixture();
  const staleManifestPlan = await refusalOf(planNativeEffectStage({ ...refusedFixture.options, expectedManifestSha256: "0".repeat(64) }));
  const missingVerifyStage = await refusalOf(stageNativeEffect({ ...refusedFixture.options, verifyOnly: true }));
  return { staleManifestPlan, missingVerifyStage, outputExists: existsSync(refusedFixture.outputDir) };
}

async function sourceChangedBetweenPlanAndApply() {
  const changedFixture = await fixture(), plan = await planNativeEffectStage(changedFixture.options), file = changedFixture.manifest.assets[0].primary;
  await fs.writeFile(join(changedFixture.bundleDir, file), Buffer.from("changed"));
  const applyAfterChange = await refusalOf(applyNativeEffectStage(plan));
  return { applyAfterChange, outputExists: existsSync(changedFixture.outputDir) };
}

async function foreignFileInExistingOutput() {
  const foreignFixture = await fixture(), plan = await planNativeEffectStage(foreignFixture.options), staged = await applyNativeEffectStage(plan);
  await fs.writeFile(join(staged.outputDirectory, "foreign.txt"), "retained");
  const applyOverForeignFile = await refusalOf(applyNativeEffectStage(plan));
  return { applyOverForeignFile, foreignFileText: await fs.readFile(join(staged.outputDirectory, "foreign.txt"), "utf8") };
}

async function mutatedExistingPayload() {
  const mutatedFixture = await fixture(), plan = await planNativeEffectStage(mutatedFixture.options); await applyNativeEffectStage(plan);
  const resource = Object.values(plan.manifest.resources)[0] as Json, file = join(plan.outputDirectory, resource.file);
  await fs.writeFile(file, Buffer.alloc(resource.bytes));
  const verifyOfMutatedPayload = await refusalOf(applyNativeEffectStage(plan, { verifyOnly: true }));
  return { verifyOfMutatedPayload, payloadAfterVerify: await fs.readFile(file), mutatedPayload: Buffer.alloc(resource.bytes) };
}

const declaredTraversalAndDevicePaths = ["../outside", "assets\\outside", "C:/outside", "assets/CON.txt"];
async function declaredPathRefusal(file: string) {
  const declaredPathFixture = await fixture(); declaredPathFixture.manifest.files.push({ file, bytes: 1, sha256: "a".repeat(64) });
  await fs.writeFile(join(declaredPathFixture.bundleDir, "manifest.json"), encode(declaredPathFixture.manifest));
  const planOfDeclaredPath = await refusalOf(planNativeEffectStage(declaredPathFixture.options));
  return { file, planOfDeclaredPath, outputExists: existsSync(declaredPathFixture.outputDir) };
}

async function duplicateAssetAndMissingEmitterRefusals() {
  const refusedFixture = await fixture(); refusedFixture.manifest.assets.push({ ...refusedFixture.manifest.assets[0] }); await refusedFixture.save();
  const planWithDuplicateAsset = await refusalOf(planNativeEffectStage(refusedFixture.options));
  refusedFixture.manifest.assets.pop(); refusedFixture.graph.effects[0].properties.Emitters[0].symbol = "Missing"; await refusedFixture.save();
  const planWithMissingEmitter = await refusalOf(planNativeEffectStage(refusedFixture.options));
  return { planWithDuplicateAsset, planWithMissingEmitter };
}

const initPlacement = { spawnLocationSource: "caster.Location", fadeOutStartRule: null, sizeScaleArg4: null,
  gaps: { fadeOutStartRule: "fade start rule unverified", sizeScaleArg4: "arg4 untraced" } };
async function manifestOfReviewedPlacement() {
  const placedFixture = await fixture();
  placedFixture.graph.sourceDispatch.reviewedObservations = { init: { placement: initPlacement },
    shot: { placement: { locationRule: "target-minus-rotator-forward-times-half-radius", attach: null, gaps: { attach: "no reviewed attach call" } } } };
  await placedFixture.save();
  return (await planNativeEffectStage(placedFixture.options)).manifest as Json;
}

async function overlapAndJunctionRefusals() {
  const refusedFixture = await fixture();
  const planIntoBundle = await refusalOf(planNativeEffectStage({ ...refusedFixture.options, outputDir: join(refusedFixture.bundleDir, "runtime") }));
  const actual = join(refusedFixture.root, "actual"), link = join(refusedFixture.root, "link"); await fs.mkdir(actual); await fs.symlink(actual, link, "junction");
  const planThroughJunction = await refusalOf(planNativeEffectStage({ ...refusedFixture.options, outputDir: join(link, "runtime") }));
  return { planIntoBundle, planThroughJunction, junctionTargetEntries: await fs.readdir(actual) };
}

const shared = await stagedSharedFixture();
const staleManifestAndMissingVerify = await staleManifestAndMissingVerifyRefusals();
const sourceChange = await sourceChangedBetweenPlanAndApply();
const foreignFile = await foreignFileInExistingOutput();
const mutatedPayload = await mutatedExistingPayload();
const declaredPathRefusals: Awaited<ReturnType<typeof declaredPathRefusal>>[] = [];
for (const file of declaredTraversalAndDevicePaths) declaredPathRefusals.push(await declaredPathRefusal(file));
const duplicateAssetAndMissingEmitter = await duplicateAssetAndMissingEmitterRefusals();
const reviewedPlacementManifest = await manifestOfReviewedPlacement();
const overlapAndJunction = await overlapAndJunctionRefusals();

function expectRefusal(refusal: unknown, message: RegExp): void {
  expect(() => { throw refusal; }).toThrow(message);
}

describe("dedicated retained native effect staging, staged once at collection", () => {
  it("plans without writes and retains ordered components, stage spelling, material routes, atlas and texture links", () => {
    const plannedManifest = shared.plan.manifest;
    expect(shared.bundleTreeAfterPlan).toEqual(shared.bundleTreeBeforePlan); expect(shared.outputExistedAfterPlan).toBe(false);
    expect(plannedManifest.actors[0].dispatchStages).toEqual(["init"]);
    expect(plannedManifest.actors[0].stageBindings[0].identityJoin).toEqual({ actorObject: "fixture.actor", bindingEffectObject: "Fixture.Actor", comparison: "case-insensitive-full-object" });
    expect(plannedManifest.actors[0].effectiveProperties.DrawScale).toBe(2);
    expect(plannedManifest.components.map((component: Json) => component.object)).toEqual(["fixture.actor.MeshA", "fixture.actor.SpriteB"]);
    expect(plannedManifest.components.map((component: Json) => component.sourcePointer)).toEqual(["/effects/0/children/1", "/effects/0/children/0"]);
    expect(plannedManifest.components[0].bindings.texture).toBeNull(); expect(plannedManifest.components[0].bindings.mesh.object).toBe("Fixture.Mesh");
    expect(plannedManifest.components[0].bindings.primitiveMaterials[0]).toMatchObject({ meshIndex: 0, primitiveIndex: 0, materialIndex: 0, textureResourceKey: "interlude:Fixture.TextureA" });
    expect(plannedManifest.components[1].effectiveProperties).toMatchObject({ TextureUSubdivisions: 2, SubdivisionStart: 2, SubdivisionEnd: 3 });
    expect(plannedManifest.textureGraph[0]).toMatchObject({ resourceKey: "interlude:Fixture.TextureA", nextResourceKey: "interlude:Fixture.TextureB", loopInferred: false });
    expect(Object.keys(plannedManifest.resources)).toHaveLength(3); expect(plannedManifest.unresolved.excludedAudioAssets).toHaveLength(1);
  });
  it("stages only exact GLB/PNG, the source bundle manifest and graph, plus manifest; repeated and verify runs preserve output/source bytes and mtimes", () => {
    expect(shared.production.status).toBe("produced"); expect(Object.keys(shared.stagedTree)).toHaveLength(5);
    expect(Object.keys(shared.stagedTree).every(name => name === "manifest.json" || /^resources\/[a-f0-9]{64}\.(glb|png)$/.test(name) ||
      /^source-bundle\/[a-f0-9]{64}\.json$/.test(name))).toBe(true);
    expect(shared.repeatedStatus).toBe("preserved");
    expect(shared.verifiedStatus).toBe("verified");
    expect(shared.stagedTreeAfterRepeats).toEqual(shared.stagedTree); expect(shared.bundleTreeAfterRepeats).toEqual(shared.bundleTreeBeforePlan);
  });
  it("writes every file its manifest pins inside the staged folder, the source bundle manifest and graph included", async () => {
    const sharedFixture = shared.fixture, staged = shared.production, manifest: Json = JSON.parse(await fs.readFile(staged.manifestFile, "utf8"));
    const pins: Json[] = [];
    const collectPins = (value: unknown): void => {
      if (Array.isArray(value)) { value.forEach(collectPins); return; }
      if (value === null || typeof value !== "object") return;
      const record = value as Json;
      if (typeof record.file === "string" && typeof record.sha256 === "string") pins.push(record);
      Object.values(record).forEach(collectPins);
    };
    collectPins(manifest);
    const bundleManifestBytes = await fs.readFile(join(sharedFixture.bundleDir, "manifest.json"));
    expect(manifest.sourceBundle.manifest).toEqual({ file: `source-bundle/${hash(bundleManifestBytes)}.json`, bytes: bundleManifestBytes.length, sha256: hash(bundleManifestBytes) });
    expect(manifest.sourceBundle.graph.sha256).toBe(hash(await fs.readFile(join(sharedFixture.bundleDir, "effect-source.json"))));
    expect(pins.map(pin => pin.file)).toEqual(expect.arrayContaining([manifest.sourceBundle.manifest.file, manifest.sourceBundle.graph.file]));
    for (const pin of pins) {
      const bytes = await fs.readFile(join(staged.outputDirectory, pin.file));
      expect({ file: pin.file, sha256: hash(bytes), bytes: bytes.length }).toEqual({ file: pin.file, sha256: pin.sha256, bytes: pin.bytes ?? bytes.length });
    }
  });
  it("produces identical content identities in independent output directories", async () => {
    expect(shared.production.manifestSha256).toBe(shared.independentProduction.manifestSha256);
    expect(await fs.readFile(shared.production.manifestFile)).toEqual(await fs.readFile(shared.independentProduction.manifestFile));
  });
  it("refuses stale expected source manifest and missing verify outputs without writes", () => {
    expectRefusal(staleManifestAndMissingVerify.staleManifestPlan, /expected identity/);
    expectRefusal(staleManifestAndMissingVerify.missingVerifyStage, /existing output/);
    expect(staleManifestAndMissingVerify.outputExists).toBe(false);
  });
  it("refuses source changes between plan and apply", () => {
    expectRefusal(sourceChange.applyAfterChange, /changed/); expect(sourceChange.outputExists).toBe(false);
  });
  it("preserves and rejects altered or foreign existing outputs", () => {
    expectRefusal(foreignFile.applyOverForeignFile, /file set differs/);
    expect(foreignFile.foreignFileText).toBe("retained");
  });
  it("rejects a mutated existing payload without repairing it", () => {
    expectRefusal(mutatedPayload.verifyOfMutatedPayload, /identity changed/);
    expect(mutatedPayload.payloadAfterVerify).toEqual(mutatedPayload.mutatedPayload);
  });
  it.each(declaredPathRefusals)("rejects declared traversal/device path $file", ({ planOfDeclaredPath, outputExists }) => {
    expectRefusal(planOfDeclaredPath, /inspection failed/); expect(outputExists).toBe(false);
  });
  it("rejects duplicate asset identities and unresolved emitter ordering", () => {
    expectRefusal(duplicateAssetAndMissingEmitter.planWithDuplicateAsset, /Duplicate/);
    expectRefusal(duplicateAssetAndMissingEmitter.planWithMissingEmitter, /emitter symbol/);
  });
  it("keeps the unexecuted stage order policy and the attachment transform gap for a dispatch without a placement block", () => {
    const plannedManifest = shared.plan.manifest;
    expect(plannedManifest.stageOrderPolicy).toBe("Source actor/emitter order retained; dispatch labels are evidence, not a playback sequence.");
    expect(plannedManifest.unresolved.behavior).toContain("attachment and spawn transforms");
    expect(plannedManifest.unresolved.behavior).toContain("lifetime overrides and cleanup");
  });
  it("names the reviewed placement in the stage order policy and narrows the attachment transform gap to the named placement gaps", () => {
    expect(reviewedPlacementManifest.stageOrderPolicy).toBe("Source actor/emitter order retained; init and shot stages carry reviewed placement blocks, and sequencing beyond them is not a verified playback sequence.");
    expect(reviewedPlacementManifest.unresolved.behavior).not.toContain("attachment and spawn transforms");
    expect(reviewedPlacementManifest.unresolved.behavior.filter((entry: string) => entry.startsWith("placement gap "))).toEqual(
      ["placement gap init.fadeOutStartRule", "placement gap init.sizeScaleArg4", "placement gap shot.attach"]);
    expect(reviewedPlacementManifest.unresolved.behavior).toContain("lifetime overrides and cleanup");
    expect(reviewedPlacementManifest.sourceDispatch.reviewedObservations.init.placement).toEqual(initPlacement);
  });
  it("rejects input/output overlap and output junction ancestors", () => {
    expectRefusal(overlapAndJunction.planIntoBundle, /overlap/);
    expectRefusal(overlapAndJunction.planThroughJunction, /symlink\/junction/);
    expect(overlapAndJunction.junctionTargetEntries).toEqual([]);
  });
});
