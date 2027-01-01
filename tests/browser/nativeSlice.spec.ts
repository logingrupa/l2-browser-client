import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { readAssetPackage, type AssetPackage } from "../../src/assets/package/readAssetPackage";
import { nativeSandboxConfiguration } from "../../src/runtime/nativeSandboxConfiguration";
import { nativeSandboxPresentation } from "../../src/scene/presentationConfiguration";
import { attackTargetDeadReason } from "../../src/world/sandboxCommands";
import { localPlayerAndServedTargetEntityCount, nativeSandboxStaged, sandboxStartRoute } from "./nativeSandboxRoute";
import { bindPoseVerticalBoundsAtUnitActorScale } from "./support/servedBindPoseVerticalBounds";
import { expectNpcDeathOnServedFamilies, expectNpcReviveOnServedFamilies } from "./support/servedNpcFamilyKeyExpectations";
import { servesAnimationFamilyClips } from "./support/servedNpcFamilyKeys";
import { fetchServedSandboxTargetProfile, readServedSandboxTargetModel, readServedStartTileTerrainMaterials } from "./support/servedSandboxRecords";
import { expectTerrainLayersDrawnFromServedListing, readStartTileTerrainLayers } from "./support/startTileTerrainLayers";
import { servedStarterUpperBodyMaterial as starterMaterial } from "./support/servedStarterMaterial";

const evidence = resolve(process.env.NATIVE_SLICE_EVIDENCE ?? "artifacts/native-parity/browser");
const sandboxTargetClipTimeout = 35_000;
type NativeSliceSnapshot = ReturnType<NonNullable<Window["__nativeSlice"]>["snapshot"]>;
const readFullSnapshot = (page: Page) => page.evaluate(() => {
  if (!window.__nativeSlice) throw new Error("Native slice is not ready.");
  return window.__nativeSlice.snapshot();
});
const readSnapshotFields = <Field extends keyof NativeSliceSnapshot>(page: Page, fields: readonly Field[]) => page.evaluate(fieldNames => {
  if (!window.__nativeSlice) throw new Error("Native slice is not ready.");
  const snapshot = window.__nativeSlice.snapshot();
  return Object.fromEntries(fieldNames.map(fieldName => [fieldName, snapshot[fieldName]]));
}, fields) as Promise<Pick<NativeSliceSnapshot, Field>>;
const rigFields = ["entities", "skinMeshes", "sandboxTarget"] as const;
type RigFields = Pick<NativeSliceSnapshot, typeof rigFields[number]>;
const readRigFields = (page: Page) => readSnapshotFields(page, rigFields);
const entity = (page: Page, id = "local-player") => page.evaluate(entityId => {
  if (!window.__nativeSlice) throw new Error("Native slice is not ready.");
  const found = window.__nativeSlice.snapshot().entities.find(item => item.id === entityId);
  if (!found) throw new Error(`The entity ${entityId} is not in the native slice.`);
  return found;
}, id);
function sandboxTargetEntityId(snapshot: Pick<NativeSliceSnapshot, "sandboxTarget">): string {
  const target = snapshot.sandboxTarget;
  if (target?.status !== "spawned") throw new Error(`The sandbox target is not spawned: ${JSON.stringify(target)}`);
  return target.entityId;
}
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Expected a source object.");
  return value as Record<string, unknown>;
}
function objects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error("Expected a source object array.");
  return value.map(object);
}
interface SourceRig { modelSha256: string; skeletonBones: number[]; skinMeshes: number; clips: string[] }
interface ServedDefaultPlayerProfile { catalogId: string; name: string; collisionHeight: number; clips: { idle: string; run: string; attack: string } }
async function servedDefaultPlayerProfile(catalog: Record<string, unknown>): Promise<ServedDefaultPlayerProfile> {
  for (const record of objects(catalog.playerProfiles)) {
    if (typeof record.manifest !== "string") throw new Error("Unexpected served player profile manifest path.");
    const manifest = object(JSON.parse(await readFile(resolve("public", record.manifest.slice(1)), "utf8")));
    const profile = objects(manifest.profiles).find(row => row.id === nativeSandboxConfiguration.playerProfileId);
    if (profile) return profile as unknown as ServedDefaultPlayerProfile;
  }
  throw new Error(`The served player profile ${nativeSandboxConfiguration.playerProfileId} is missing.`);
}
async function sandboxState(request: APIRequestContext) {
  const { materialOverrideEnabled, materialEntityId, materialTint, materialRoughness } = nativeSandboxConfiguration;
  const settings = { materialOverrideEnabled, materialEntityId, materialTint: [...materialTint], materialRoughness };
  const { alpha, beta, radius } = nativeSandboxPresentation.camera;
  const camera = { alpha, beta, radius };
  const catalog = object(JSON.parse(await readFile(resolve("public/l2/catalog.json"), "utf8")));
  const playerProfile = await servedDefaultPlayerProfile(catalog);
  const { idle, run, attack } = playerProfile.clips;
  const clips = { idle, run, attack };
  const models = objects(catalog.models);
  const servedModelAsset = async (id: string): Promise<AssetPackage> => {
    const matching = models.filter(model => model.id === id); expect(matching).toHaveLength(1);
    const entry = matching[0]!;
    const { archive: archivePath, archiveSha256 } = entry;
    if (typeof archiveSha256 !== "string" || typeof archivePath !== "string" || archivePath !== `/l2/${archiveSha256}/asset.l2asset`) throw new Error(`Unexpected staged archive path for ${id}.`);
    const archive = await readFile(resolve("public", archivePath.slice(1)));
    expect(hash(archive)).toBe(archiveSha256);
    return readAssetPackage(new Uint8Array(archive));
  };
  const rig = (id: string, asset: AssetPackage): SourceRig => {
    const glb = asset.files.get(asset.manifest.model?.file ?? "");
    if (glb === undefined) throw new Error(`The served archive of ${id} holds no model file.`);
    const bytes = Buffer.from(glb), modelSha256 = hash(bytes);
    expect(bytes.readUInt32LE(0)).toBe(0x46546c67); expect(bytes.readUInt32LE(4)).toBe(2);
    expect(bytes.readUInt32LE(8)).toBe(bytes.length); expect(bytes.readUInt32LE(16)).toBe(0x4e4f534a);
    const gltf = object(JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8")));
    const skins = objects(gltf.skins), meshes = objects(gltf.meshes), nodes = objects(gltf.nodes);
    const skeletonBones = skins.map(skin => { if (!Array.isArray(skin.joints)) throw new Error("Source skin joints are missing."); return skin.joints.length; });
    let skinMeshes = 0;
    for (const node of nodes.filter(node => node.skin !== undefined)) {
      expect(Number.isInteger(node.skin)).toBe(true); expect(skins[Number(node.skin)]).toBeDefined();
      for (const primitive of objects(meshes[Number(node.mesh)]?.primitives)) {
        const attributes = object(primitive.attributes);
        expect(attributes._L2_NATIVE_WEIGHTS).toBeDefined(); expect(attributes._L2_NATIVE_JOINTS).toBeDefined();
        skinMeshes++;
      }
    }
    const clips = objects(gltf.animations).map(clip => { if (typeof clip.name !== "string") throw new Error("Source clip name is missing."); return clip.name; });
    return { modelSha256, skeletonBones, skinMeshes, clips };
  };
  const musverenModelId = readServedSandboxTargetModel().id;
  const [fighterAsset, musverenAsset] = await Promise.all([servedModelAsset(playerProfile.catalogId), servedModelAsset(musverenModelId)]);
  const fighter = rig(playerProfile.catalogId, fighterAsset), musveren = rig(musverenModelId, musverenAsset);
  expect(fighter.skeletonBones).toEqual([70, 70, 70, 70, 1, 1, 1]); expect(fighter.skinMeshes).toBe(7);
  expect(musveren.skeletonBones).toEqual([49]); expect(musveren.skinMeshes).toBe(2);
  for (const clip of [clips.idle, clips.run, clips.attack]) expect(fighter.clips).toContain(clip);
  const musverenProfile = await fetchServedSandboxTargetProfile(request);
  const musverenSourceUpDrawScale3D = musverenProfile.drawScale3D[2];
  const musverenBindPoseVerticalBounds = bindPoseVerticalBoundsAtUnitActorScale(musverenAsset);
  const musverenActorScaleY = musverenProfile.drawScale * musverenSourceUpDrawScale3D;
  return { settings, clips, camera, fighter, musveren, musverenProfile, musverenBindPoseVerticalBounds, musverenActorScaleY, playerProfile };
}
type SandboxState = Awaited<ReturnType<typeof sandboxState>>;
function assertRigs(snapshot: RigFields, sandbox: SandboxState, hasTarget = true) {
  const fighter = snapshot.entities.find(item => item.id === "local-player")!;
  expect(fighter.skeletons.map(skeleton => skeleton.bones).sort((a, b) => a - b)).toEqual([...sandbox.fighter.skeletonBones].sort((a, b) => a - b));
  expect(fighter.parts).toHaveLength(7);
  expect(fighter.parts.filter(part => part.enabled)).toHaveLength(7);
  expect(fighter.parts.find(part => part.material === starterMaterial)?.enabled).toBe(true);
  if (hasTarget) expect(snapshot.entities.find(item => item.id === sandboxTargetEntityId(snapshot))!.skeletons.map(skeleton => skeleton.bones)).toEqual(sandbox.musveren.skeletonBones);
  expect(snapshot.skinMeshes).toHaveLength(sandbox.fighter.skinMeshes + (hasTarget ? sandbox.musveren.skinMeshes : 0));
  expect(snapshot.skinMeshes.every(mesh => typeof mesh === "object" && mesh !== null && "applied" in mesh && mesh.applied === true && "normalized" in mesh && mesh.normalized === false)).toBe(true);
}
async function waitForStarterParts(page: Page) {
  await expect.poll(async () => {
    const fighter = await entity(page);
    return { parts: fighter.parts.length, enabled: fighter.parts.filter(part => part.enabled).length,
      starter: fighter.parts.find(part => part.material === starterMaterial)?.enabled };
  }, { timeout: 90_000 }).toEqual({ parts: 7, enabled: 7, starter: true });
}
async function assertMaterialOverrideDisabled(page: Page) {
  await expect.poll(async () => (await readSnapshotFields(page, ["materialOverride"])).materialOverride)
    .toMatchObject({ enabled: false, sourceMaterial: null, failure: null, matchedMeshes: 0 });
}
async function spawnedRootAboveRayHitBeyondCollisionHeightByFloorKind(): Promise<ReadonlyMap<string, number>> {
  const placement = JSON.parse(await readFile(resolve("tests/fixtures/movement/pawn-floor-placement-rm12.json"), "utf8")) as {
    floorFixtures: { primitive: string; branch: string; geometricBottomGapNominal: number }[] };
  const rules = JSON.parse(await readFile(resolve("recipes/world/movement-native-rules.json"), "utf8")) as { rows: { id: string; runtimeDefault: number }[] };
  const downwardSettleGap = (primitive: string) => placement.floorFixtures.find(row => row.primitive === primitive && row.branch === "downward-settle")!.geometricBottomGapNominal;
  const rayBackoff = (id: string) => rules.rows.find(row => row.id === id)!.runtimeDefault;
  return new Map([["terrain", downwardSettleGap("Terrain") - rayBackoff("collision.backoff.terrain")],
    ["bsp-tree", downwardSettleGap("BSP") - rayBackoff("collision.backoff.bspRay")]]);
}

function errorsFor(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  return errors;
}
async function ready(page: Page, sandbox: SandboxState) {
  await page.goto(sandboxStartRoute);
  await expect(page.locator("#loading")).toHaveCount(0, { timeout: 120_000 });
  await expect(page.locator("#canvas")).toBeVisible();
  await expect(page.getByTestId("entity-count")).toHaveText(localPlayerAndServedTargetEntityCount, { timeout: 120_000 });
  await expect.poll(async () => (await readSnapshotFields(page, ["entities"])).entities.filter(item => item.hasNativeModel).length, { timeout: 90_000 }).toBe(2);
  await waitForStarterParts(page);
  await expect.poll(async () => (await entity(page)).playback?.activeClip).toBe(sandbox.clips.idle);
  const state = await readSnapshotFields(page, ["camera", ...rigFields]);
  expect(state.camera?.radius).toBeCloseTo(sandbox.camera.radius, 10);
  expect(state.camera?.alpha).toBeCloseTo(sandbox.camera.alpha, 10);
  expect(state.camera?.beta).toBeCloseTo(sandbox.camera.beta, 10);
  assertRigs(state, sandbox);
  await assertMaterialOverrideDisabled(page);
}

test("native packages retain rigs, play the served NPC death and revive clips or hold its bind pose under npc-animation-families-unserved on die and HP, move and clean up", async ({ page }) => {
  test.skip(!nativeSandboxStaged, "Run pnpm assets:migrate --stage-runtime first.");
  test.setTimeout(240_000);
  const errors = errorsFor(page);
  const sandbox = await sandboxState(page.request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page, sandbox);
  const initial = await readFullSnapshot(page), targetId = sandboxTargetEntityId(initial);
  expect(initial.phase2Networking).toBe(false);
  expect(initial.nativeAttackReference).toBe("unverified");
  expect(initial.nativeNpcProfile).toMatchObject({ id: "npc:21622", npcId: 21622, name: "Greater Musveren",
    actorClass: "LineageMonster.field_stalker_20_bi", drawScale: 1.2, drawScale3D: [1, 1, 1],
    collisionRadius: 18, collisionHeight: 36, sourceUnitsPerMetre: 100 });
  expect(initial.world?.terrainTriangles).toBeGreaterThan(0);
  expect(initial.world?.placementCount).toBeGreaterThan(0);
  expect(initial.world?.nativeLocationMatch).toBe("unverified");
  expectTerrainLayersDrawnFromServedListing(await readStartTileTerrainLayers(page), readServedStartTileTerrainMaterials());
  expect(initial.world?.materialFailure).toBeNull();
  expect(initial).not.toHaveProperty("fog");
  expect(initial.viewFog?.source).toEqual(expect.any(String));
  await expect(page.getByTestId("fps")).toBeVisible();
  assertRigs(initial, sandbox);
  await expect.poll(() => page.evaluate(() => window.__nativeSlice!.snapshot().collisionCells!.status), { timeout: 120_000 }).toBe("resident");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const rootAboveRayHitBeyondCollisionHeight = await spawnedRootAboveRayHitBeyondCollisionHeightByFloorKind();
  const collisionHeightByEntityId = new Map([["local-player", sandbox.playerProfile.collisionHeight], [targetId, initial.nativeNpcProfile!.collisionHeight]]);
  const presentedPawns = await page.evaluate(() => window.__nativeSlice!.snapshot().movement!.presenter.pawns);
  const settledEntities = (await readSnapshotFields(page, ["entities"])).entities;
  for (const actor of settledEntities) {
    const collisionSurfaceY = await page.evaluate(position => window.__nativeSlice!.collisionFloorBelow!(position), actor.position);
    const pawn = presentedPawns.find(candidate => candidate.entityId === actor.id)!;
    expect(pawn).toMatchObject({ mode: "walking", heldReason: null, hasMoveGoal: false });
    const rootAboveRayHit = rootAboveRayHitBeyondCollisionHeight.get(pawn.floor!.kind)!;
    expect(rootAboveRayHit).toBeDefined();
    expect(actor.position.y - collisionSurfaceY!).toBeCloseTo((collisionHeightByEntityId.get(actor.id)! + rootAboveRayHit) / 100, 4);
    if (actor.id === targetId) {
      expect(actor.bounds.minimum[1]).toBeCloseTo(sandbox.musverenBindPoseVerticalBounds.minimumY * sandbox.musverenActorScaleY, 5);
      expect(actor.bounds.maximum[1]).toBeCloseTo(sandbox.musverenBindPoseVerticalBounds.maximumY * sandbox.musverenActorScaleY, 5);
    }
  }
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(async () => (await entity(page)).playback?.activeClip).toBe(sandbox.clips.run);
  const pose = (await entity(page)).pose.flat();
  await expect.poll(async () => (await entity(page)).pose.flat().reduce((sum, value, index) => sum + Math.abs(value - (pose[index] ?? value)), 0)).toBeGreaterThan(.1);
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByTestId("dev-tab-world").click();
  await page.getByRole("button", { name: "Frame world", exact: true }).click();
  await page.getByTestId("dev-sheet-toggle").click();
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: resolve(evidence, "native-wide.png") });
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByRole("button", { name: "Follow fighter", exact: true }).click();
  expect((await readSnapshotFields(page, ["camera"])).camera?.radius).toBeCloseTo(sandbox.camera.radius, 10);
  const running = await entity(page);
  expect(running.playback?.activeClip).toBe(sandbox.clips.run);
  await assertMaterialOverrideDisabled(page);
  assertRigs(await readRigFields(page), sandbox);
  await page.getByTestId("dev-tab-combat").click();
  await page.evaluate(id => window.__nativeSlice!.dispatch({ type: "die", entityId: id }), targetId);
  await expectNpcDeathOnServedFamilies(page, targetId, sandbox.musverenProfile, sandboxTargetClipTimeout);
  const dead = await entity(page, targetId);
  expect(dead.position).toEqual(settledEntities.find(actor => actor.id === targetId)!.position);
  await mkdir(evidence, { recursive: true });
  await page.getByTestId("dev-sheet-toggle").click();
  await page.screenshot({ path: resolve(evidence, "native-death.png") });
  const targetLabel = page.locator(`.entity-label[data-entity-id="${targetId}"]`);
  await expect(targetLabel).toBeInViewport();
  await targetLabel.click();
  await expect(targetLabel).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByRole("button", { name: "Attack", exact: true }).click();
  expect(await page.evaluate(() => window.__nativeSlice!.snapshot().attackRecords)).toEqual([]);
  await expect(page.getByTestId("world-status")).toHaveText(`Attack refused: ${attackTargetDeadReason}`);
  const deadAfterRefusedAttack = await entity(page, targetId);
  expect(deadAfterRefusedAttack.playback?.activeClip).toBe(dead.playback?.activeClip);
  if (!servesAnimationFamilyClips(sandbox.musverenProfile)) expect(deadAfterRefusedAttack.pose).toEqual(dead.pose);
  await page.evaluate(id => window.__nativeSlice!.dispatch({ type: "revive", entityId: id }), targetId);
  await expectNpcReviveOnServedFamilies(page, targetId, sandbox.musverenProfile, sandboxTargetClipTimeout);
  await page.getByRole("button", { name: "Attack", exact: true }).click();
  expect(await page.evaluate(() => window.__nativeSlice!.snapshot().attackRecords))
    .toEqual([{ type: "attack", attackerId: "local-player", targetId, flags: 0, soulshot: false }]);
  await expect.poll(async () => (await entity(page)).playback?.activeClip).toBe(sandbox.clips.attack);
  const combatWaitKey = () => page.evaluate(() => window.__nativeSlice!.snapshot().pawnLocomotion?.lastPlayed.standingWait?.key ?? null);
  await expect.poll(combatWaitKey, { timeout: 35_000 }).toBe("AtkWaitAnimName[0]");
  await page.evaluate(() => window.__nativeSlice!.dispatch({ type: "set-auto-attack", active: false }));
  await expect.poll(async () => (await entity(page)).playback?.activeClip, { timeout: 35_000 }).toBe(sandbox.clips.idle);
  await page.getByTestId("dev-tab-general").click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Attack", exact: true }).click();
  expect((await entity(page)).playback).toMatchObject({ activeClip: sandbox.clips.attack, frame: 0, looping: false });
  await page.evaluate(() => window.__nativeSlice!.dispatch({ type: "set-auto-attack", active: false }));
  await page.getByRole("button", { name: "Idle", exact: true }).click();
  await page.getByTestId("dev-sheet-toggle").click();
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: resolve(evidence, "native-desktop.png") });
  await writeFile(resolve(evidence, "native-desktop.json"), JSON.stringify({ sandbox, initial, running, dead, final: await readFullSnapshot(page), errors,
    scope: "WebGPU functional check; not native visual parity or a performance benchmark." }, null, 2));
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByTestId("dev-tab-world").click();
  await expect(page.getByTestId("native-scene-presentation")).toContainText("presentation, not L2");
  await page.getByTestId("dev-tab-character").click();
  await expect(page.getByTestId("native-sandbox-settings")).toContainText("presentation, not L2");
  const idleAliasInfo = page.getByRole("button", { name: "About idle · WaitAnimName[0]", exact: true });
  await idleAliasInfo.click();
  await expect(page.getByTestId("dev-hovercard").locator('[data-variable="alias.status"] .dev-variable-source'))
    .toContainText("scripts/actors/character_player_profiles.py (served aliasEvidence)");
  await idleAliasInfo.click();
  await page.getByTestId("dev-tab-general").click();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  const start = (await entity(page)).position;
  await page.evaluate(position => window.__nativeSlice!.dispatch({ type: "move-local", position }), { x: start.x + .35, y: start.y, z: start.z + .15 });
  await expect.poll(async () => (await entity(page)).position.x, { timeout: 20_000 }).toBeGreaterThan(start.x + .3);
  await expect.poll(async () => (await entity(page)).animation).toBe("idle");
  await page.getByRole("button", { name: "Select Greater Musveren", exact: true }).click();
  await expect(page.getByTestId("target-name")).toHaveText("Greater Musveren");
  await page.getByRole("button", { name: "Despawn target", exact: true }).click();
  await expect(page.getByTestId("entity-count")).toHaveText("1");
  assertRigs(await readRigFields(page), sandbox, false);
  expect(errors).toEqual([]);
});

test("native actors remain usable on a landscape phone", async ({ browser }) => {
  test.skip(!nativeSandboxStaged, "Run pnpm assets:migrate --stage-runtime first.");
  test.setTimeout(180_000);
  const context = await browser.newContext({ viewport: { width: 932, height: 430 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage(), errors = errorsFor(page);
  try {
    const sandbox = await sandboxState(page.request);
    await ready(page, sandbox);
    const initial = await readFullSnapshot(page);
    await page.getByRole("button", { name: "Run", exact: true }).tap();
    await expect.poll(async () => (await entity(page)).playback?.activeClip).toBe(sandbox.clips.run);
    await page.getByTestId("dev-sheet-toggle").tap();
    assertRigs(await readRigFields(page), sandbox);
    await page.getByRole("button", { name: "Idle", exact: true }).tap();
    await page.getByTestId("dev-tab-general").tap();
    await page.getByRole("button", { name: "Pause", exact: true }).tap();
    await page.getByTestId("dev-sheet-toggle").tap();
    await page.getByRole("button", { name: `Select ${sandbox.playerProfile.name}`, exact: true }).tap();
    await expect(page.getByTestId("target-name")).toHaveText(sandbox.playerProfile.name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(932);
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: resolve(evidence, "native-mobile.png") });
    await writeFile(resolve(evidence, "native-mobile.json"), JSON.stringify({ sandbox, initial, state: await readFullSnapshot(page), errors,
      scope: "Touch emulation and WebGPU; not physical mobile performance." }, null, 2));
    await page.setViewportSize({ width: 430, height: 932 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(430);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test("missing native catalog entries keep the world concealed and offer a retry", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = errorsFor(page);
  let missing = true, intercepted = 0;
  await page.route("**/l2/catalog.json", async route => {
    if (missing) {
      intercepted++;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ schemaVersion: 1, models: [] }) });
    } else await route.continue();
  });
  await page.goto(sandboxStartRoute);
  await expect(page.getByRole("alert")).toContainText(/native/i, { timeout: 90_000 });
  await expect(page.locator("#loading")).toHaveAttribute("data-state", "error");
  await expect(page.getByRole("button", { name: "Reload and retry" })).toBeVisible();
  await expect(page.locator("#canvas")).toBeHidden();
  await expect(page.locator(".world-interface")).toBeHidden();
  await expect(page.getByTestId("entity-count")).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeSlice === undefined)).toBe(true);
  expect(intercepted).toBeGreaterThan(0);
  if (nativeSandboxStaged) {
    missing = false;
    await page.getByRole("button", { name: "Reload and retry" }).click();
    await expect(page.locator("#loading")).toHaveCount(0, { timeout: 120_000 });
    await expect(page.getByTestId("entity-count")).toHaveText(localPlayerAndServedTargetEntityCount);
    const recovered = await readSnapshotFields(page, ["entities", "world"]);
    expect(recovered.entities).toHaveLength(2);
    expect(recovered.entities.every(item => item.hasNativeModel)).toBe(true);
    expect(recovered.world?.terrainTriangles).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});
