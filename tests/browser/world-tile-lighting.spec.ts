import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bspLightmapSlot } from "../../src/environment/model/bspLightmapSelection";
import type { FrameVariantCapture } from "../../src/runtime/frameVariantProbe";
import { cameraEnvironmentGaps } from "../../src/scene/world/cameraEnvironment";
import { readTypedPayload } from "../../src/shared/typedPayload";
import { sourceHeadingToWorldYaw, sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import { fixtureNumber, fixtureNumbers, readHourlyLightingFixtures, type HourlyLightingFixtureRow } from "../support/hourlyLightingFixtures";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { environmentTimeTablesRequirement, environmentTimeTablesStaged } from "./stagedEnvironmentTimeTables";

interface PinnedManifestRecord { readonly manifest: string; readonly manifestSha256: string }
interface TileCatalogRecord extends PinnedManifestRecord { readonly id: string }
interface TileManifest {
  readonly chunks: readonly (PinnedManifestRecord & { readonly chunkId: string })[];
  readonly resources: readonly { readonly kind: string; readonly manifest: string }[];
}
interface ChunkManifest { readonly bsp: { readonly resource: string } | null }
interface ServedBspSection { readonly primitive: number; readonly nativeRenderSection: number }
interface BspNodeCounts { readonly cullNoneFlagNodes: number; readonly sunAffectedNodes: number; readonly mixedSunSections: number; readonly sections: number }
interface Rm31Fixtures {
  readonly drawCullNoneFlags: { readonly value: number };
  readonly db18WallShot: { readonly eye: readonly number[]; readonly rotation: readonly number[]; readonly stateSha256: string };
}
interface LightingSection {
  readonly lighting: string;
  readonly nativeRenderSection: number | null;
  readonly sunNodes: "every-node" | "no-node" | "some-nodes" | null;
  readonly nodeSets: readonly { readonly sunZone: boolean; readonly cull: "clockwise" | "counter-clockwise" | "none" | null; readonly sunZoneAmbient: boolean;
    readonly nodeCount: number }[];
  readonly nodeCount: number | null;
  readonly sunAffectedNodeCount: number | null;
  readonly sectionPolyFlags: number | null;
  readonly chunkId: string;
  readonly primitive: number;
  readonly sunAffect: boolean | null;
  readonly page: number | null;
  readonly hourPages: readonly number[];
  readonly status: string;
  readonly reasons: readonly string[];
}
interface LightingInspection {
  readonly gap: string | null;
  readonly environment?: { readonly hour: number; readonly hourSource: string; readonly targetType: number };
  readonly bspAmbient?: { readonly status: string; readonly value?: readonly number[] };
  readonly wrappedSunNodesInFrame?: number;
  readonly sectionCount?: number;
  readonly lightmappedSectionCount?: number;
  readonly statusCounts?: Record<string, number>;
  readonly sections?: readonly LightingSection[];
  readonly textureSlots?: readonly { readonly texture: number; readonly childCount: number; readonly sunAffectedSlot: number | null }[];
  readonly hourly?: HourlyLightingReading;
  readonly cameraEnvironment?: { readonly rootLevelTileId: string | null; readonly dryFogLevelTileId: string | null; readonly cameraZone: number; readonly fog: FogReading; readonly gaps: readonly string[]; readonly route: string;
    readonly rootVolume: { readonly tileId: string; readonly exportIndex: number | string; readonly priority: number } | null;
    readonly skyFog: { readonly route: string | null; readonly fog: FogReading } };
}
interface FogReading {
  readonly enabled: boolean;
  readonly source: string;
  readonly startSourceUnits: number;
  readonly endSourceUnits: number;
}
interface AmbientReading { readonly status: string; readonly value?: readonly number[] }
interface HourlyLightingReading {
  readonly terms: { readonly hour: number; readonly staticMesh: { readonly ambient: AmbientReading }; readonly actor: { readonly ambient: AmbientReading } };
  readonly terrain: { readonly gap: string | null; readonly lastRebuildHour: number | null; readonly heldReason: string | null; readonly rebuildCount: number;
    readonly probe: unknown;
    readonly staticBase: { readonly litVertexCount: number; readonly litSectorCount: number; readonly unresolvedVertexCounts: Readonly<Record<string, number>> } | null };
  readonly staticMeshVisibility: { readonly gap: string | null; readonly placements: readonly { readonly sourceActor: string; readonly vertexZeroVisibility: number }[] };
}
interface WorldInspection {
  readonly lighting: LightingInspection | null;
  readonly bspVisibility: { readonly cameraZone: number } | null;
  readonly mapEmitterPlacements: { readonly gap: string | null; readonly placements: readonly { readonly memberVisible: boolean; readonly playing: boolean;
    readonly reasons: readonly string[] }[] } | null;
}

const laneName = "world";
const tileId = "20_21";
const hoursPerDay = 24;
const laneFolder = resolve("artifacts/lane-store", laneName);
const laneStoreFile = (manifest: string) => resolve(laneFolder, "l2", manifest.replace(/^\/l2\//, ""));
const readJson = <Value>(path: string): Value => JSON.parse(readFileSync(path, "utf8")) as Value;
const laneCatalogPath = resolve(laneFolder, "l2/catalog.json");
const laneCatalog: { tiles?: TileCatalogRecord[] } | null = existsSync(laneCatalogPath) ? readJson(laneCatalogPath) : null;
const tileRecord = laneCatalog?.tiles?.find(record => record.id === tileId) ?? null;
const tileManifest = tileRecord ? readJson<TileManifest>(laneStoreFile(tileRecord.manifest)) : null;
const lightingResource = tileManifest?.resources.find(resource => resource.kind === "lighting") ?? null;
const tileLoadTimeout = 300_000;
const fixtureHours = [0, 6, 12, 18];
const minutesPerHour = 60;
const staticMeshVisibilityProbeActor = "20_21.StaticMeshActor1905";
const lightingArrayNames = lightingResource ? readJson<{ arrays: readonly { readonly name: string }[] }>(laneStoreFile(lightingResource.manifest)).arrays
  .map(array => array.name) : [];
const hourlyInputsStaged = ["LMNR.sunAffect", "LMPG.compressedRevision", "TINT.time", "SMEN.bits", "TSEC.offset", "TSLV.nativeNormal"].every(name => lightingArrayNames.includes(name));

const rm31Fixtures = readJson<Rm31Fixtures>(resolve("tests/fixtures/environment/bsp-cull-rm31-fixtures.json"));
interface Rm33BspAmbientRow { readonly scenario: string; readonly hour: number; readonly rgb: readonly number[] }
const rm33Fixtures = readJson<{ readonly mixedSections: readonly number[]; readonly bspAmbientRows: readonly Rm33BspAmbientRow[] }>(
  resolve("tests/fixtures/environment/bsp-sun-pass-rm33-fixtures.json"));
const timeEnv0BspAmbientRows = rm33Fixtures.bspAmbientRows.filter(row => row.scenario === "requested-hour-TimeEnv0");
const sunAffectedValue = 1;

function servedBspSections(manifest: TileManifest): readonly (readonly ServedBspSection[])[] {
  return manifest.chunks.map(chunk => readJson<ChunkManifest>(laneStoreFile(chunk.manifest))).map(chunk => {
    if (!chunk.bsp) return [];
    const glb = readFileSync(laneStoreFile(chunk.bsp.resource));
    const document = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8")) as { extras: { nativeBspSections: ServedBspSection[] } };
    return document.extras.nativeBspSections;
  });
}

function servedBspSectionCount(): number {
  return servedBspSections(tileManifest!).reduce((sum, sections) => sum + sections.length, 0);
}

function countNodesBySection(rows: readonly { readonly section: number; readonly nodes: number; readonly sunNodes: number; readonly flags: number }[]): BspNodeCounts {
  const bySection = new Map<number, { nodes: number; sunNodes: number }>();
  let cullNoneFlagNodes = 0, sunAffectedNodes = 0;
  for (const row of rows) {
    const entry = bySection.get(row.section) ?? { nodes: 0, sunNodes: 0 };
    entry.nodes += row.nodes; entry.sunNodes += row.sunNodes;
    bySection.set(row.section, entry);
    if ((row.flags & rm31Fixtures.drawCullNoneFlags.value) !== 0) cullNoneFlagNodes += row.nodes;
    sunAffectedNodes += row.sunNodes;
  }
  const mixedSunSections = [...bySection.values()].filter(entry => entry.sunNodes > 0 && entry.sunNodes < entry.nodes).length;
  return { cullNoneFlagNodes, sunAffectedNodes, mixedSunSections, sections: bySection.size };
}

function stagedBspNodeCounts(drawnPrimitives: ReadonlySet<string>): BspNodeCounts {
  const assetPath = laneStoreFile(lightingResource!.manifest);
  const payload = readTypedPayload(readJson(assetPath), new Uint8Array(readFileSync(resolve(assetPath, "..", "payload.bin"))));
  const polyFlags = payload.uint32("LMSC.polyFlags"), chunks = payload.int32("LMNR.chunk"), primitives = payload.int32("LMNR.primitive");
  const sunAffect = payload.int32("LMNR.sunAffect"), sectionsByChunk = servedBspSections(tileManifest!);
  const chunkIds = tileManifest!.chunks.map(chunk => chunk.chunkId);
  const rows = Array.from(chunks, (chunk, range) => ({ chunk, primitive: primitives[range]!, sunNodes: sunAffect[range] === sunAffectedValue ? 1 : 0 }))
    .filter(row => drawnPrimitives.has(`${chunkIds[row.chunk]}:${row.primitive}`))
    .map(row => {
      const section = sectionsByChunk[row.chunk]!.find(entry => entry.primitive === row.primitive)!.nativeRenderSection;
      return { section, nodes: 1, sunNodes: row.sunNodes, flags: polyFlags[section]! };
    });
  return countNodesBySection(rows);
}

interface CameraLimits { readonly lowerRadiusLimit: number | null; readonly lowerBetaLimit: number | null; readonly upperBetaLimit: number | null }
interface WallCameraPose { readonly target: number[]; readonly alpha: number; readonly beta: number; readonly radius: number }

const wallTileId = "20_20";
const wallTileRecord = laneCatalog?.tiles?.find(record => record.id === wallTileId) ?? null;
const wallLightingResource = wallTileRecord ? readJson<TileManifest>(laneStoreFile(wallTileRecord.manifest)).resources.find(resource => resource.kind === "lighting") ?? null : null;
const wallShot = rm31Fixtures.db18WallShot;
const wallFramesToSettle = 20;
const radiansPerHeadingUnit = sourceHeadingToWorldYaw(0) - sourceHeadingToWorldYaw(1);

function wallCameraPose(limits: CameraLimits): WallCameraPose {
  const [pitchUnits, yawUnits] = wallShot.rotation as [number, number, number];
  const pitch = pitchUnits * radiansPerHeadingUnit, yaw = yawUnits * radiansPerHeadingUnit;
  const eye = sourcePositionToWorld({ x: wallShot.eye[0]!, y: wallShot.eye[1]!, z: wallShot.eye[2]! });
  const ahead = sourcePositionToWorld({ x: Math.cos(pitch) * Math.cos(yaw), y: Math.cos(pitch) * Math.sin(yaw), z: Math.sin(pitch) });
  const length = Math.hypot(ahead.x, ahead.y, ahead.z), direction = { x: ahead.x / length, y: ahead.y / length, z: ahead.z / length };
  const radius = limits.lowerRadiusLimit ?? 1;
  const beta = Math.min(Math.max(Math.acos(-direction.y), limits.lowerBetaLimit ?? 0), limits.upperBetaLimit ?? Math.PI);
  return { target: [eye.x + direction.x * radius, eye.y + direction.y * radius, eye.z + direction.z * radius], alpha: Math.atan2(-direction.z, -direction.x), beta, radius };
}

function inspectedBspNodeCounts(sections: readonly LightingSection[]): BspNodeCounts {
  return countNodesBySection(sections.filter(section => section.nodeCount !== null).map(section => ({ section: section.nativeRenderSection!,
    nodes: section.nodeCount!, sunNodes: section.sunAffectedNodeCount!, flags: section.sectionPolyFlags! })));
}

test.skip(process.env.NATIVE_STORE_ROOT !== laneName, "run with NATIVE_STORE_ROOT=world");
test.skip(!environmentTimeTablesStaged(laneName), environmentTimeTablesRequirement);
test.skip(lightingResource === null, "the world lane store has no tile 20_21 with a lighting resource; run convert_tile.py --map 20_21 --step lighting, then --step manifest");
test.skip(!hourlyInputsStaged, "the tile 20_21 lighting resource predates the DB-7 converter or lighting step 15 (DB-20 TSEC.offset and DB-21 TSLV.nativeNormal rows); restage --step bsp, --step lighting, --step terrain, --step meshes and --step manifest");

const worldInspection = (page: Page) => page.evaluate(() => {
  const world = window.__nativeSlice?.snapshot().world;
  return (world ? { lighting: world.lighting ?? null, bspVisibility: world.bspVisibility ?? null, mapEmitterPlacements: world.mapEmitterPlacements ?? null } : null) as unknown;
});

async function openTileAndReadLighting(page: Page, screenshotName: string) {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(`/?map=${tileId}`);
  await expect.poll(async () => ((await worldInspection(page)) as WorldInspection | null)?.bspVisibility?.cameraZone ?? -1,
    { timeout: tileLoadTimeout, intervals: [1_000] }).toBeGreaterThanOrEqual(0);
  const world = await worldInspection(page) as WorldInspection, inspection = world.lighting!;
  if (inspection.gap !== null) throw new Error(`tile ${tileId} has no bound lighting: ${inspection.gap}`);
  expect(inspection.cameraEnvironment!.cameraZone).toBe(world.bspVisibility!.cameraZone);
  expect(inspection.cameraEnvironment, "the spawn tile is both held levels (DB-27 controller XLevel and pawn cached level)")
    .toMatchObject({ rootLevelTileId: tileId, dryFogLevelTileId: tileId });
  expect(inspection.cameraEnvironment!.gaps).not.toContain("fog-view-zone-current-level-unported");
  expect(inspection.cameraEnvironment!.gaps, "the spawned pawn stands in its held level").not.toContain(cameraEnvironmentGaps.pawnRenderLevelFlagUnresolved);
  const levelFog = inspection.cameraEnvironment!.fog;
  expect(["local-fog-list", "terrain-zone-environment", "camera-zone", "zone-without-fog"]).toContain(levelFog.source);
  if (levelFog.enabled) expect(levelFog.endSourceUnits).toBeGreaterThan(levelFog.startSourceUnits);
  expect(inspection.cameraEnvironment!.gaps).not.toContain("fog-info-reference-pawn-absent");
  expect(inspection.cameraEnvironment!.gaps).not.toContain("camera-volume-query-unbound");
  expect(inspection.cameraEnvironment!.gaps).not.toContain("fog-volume-collision-world-absent");
  expect(["local-list", "empty-list", "entry-map-bypass"], "a dry spawn takes the ordinary fog route").toContain(inspection.cameraEnvironment!.route);
  expect(inspection.cameraEnvironment!.rootVolume, "a dry spawn selects the 20_21 level default PhysicsVolume4 (DB-25 serializedDefaults)")
    .toMatchObject({ tileId: "20_21", exportIndex: 3, priority: -1000000 });
  expect(inspection.cameraEnvironment!.skyFog).toEqual({ route: "inherit-level", fog: levelFog });
  expect(world.mapEmitterPlacements!.gap).toBeNull();
  expect(world.mapEmitterPlacements!.placements.length).toBeGreaterThan(0);
  for (const placement of world.mapEmitterPlacements!.placements) {
    expect(placement).toMatchObject({ memberVisible: true, playing: false });
    expect(placement.reasons).toContain("map-emitter-class-defaults-unmerged");
  }
  const sections = inspection.sections!, hour = inspection.environment!.hour;
  expect(inspection.environment).toMatchObject({ targetType: 0, hourSource: "start-time" });
  expect(hour).toBeGreaterThanOrEqual(12);
  expect(inspection.sectionCount).toBe(servedBspSectionCount());
  expect(Object.values(inspection.statusCounts!).reduce((sum, count) => sum + count, 0)).toBe(sections.length);
  expect(inspection.statusCounts!["library-compiled"], "a 20_21 BSP section draws through the UE2 material library").toBeGreaterThan(0);
  const lightmapped = sections.filter(section => section.lighting === "lightmapped");
  expect(lightmapped.length).toBe(inspection.lightmappedSectionCount);
  for (const section of lightmapped) {
    expect(section.page).toBe(section.hourPages[bspLightmapSlot(hour, section.hourPages.length, section.sunAffect!)]);
  }
  const hourSetSection = lightmapped.find(section => section.sunAffect && section.hourPages.length > 1);
  expect(hourSetSection, "a sun-affected section of tile 20_21 has a lightmap hour set").toBeDefined();
  const laterHour = (hour + hoursPerDay / hourSetSection!.hourPages.length) % hoursPerDay;
  expect(hourSetSection!.hourPages[bspLightmapSlot(laterHour, hourSetSection!.hourPages.length, true)]).not.toBe(hourSetSection!.page);
  const compiled = sections.filter(section => section.status === "library-compiled");
  expect(new Set(compiled.flatMap(section => section.nodeSets.map(set => set.cull))), "20_21 draws PF_TwoSided LMSC sections without culling beside clockwise ones (RM-31)")
    .toEqual(new Set(["clockwise", "none"]));
  expect(inspection.bspAmbient!.status).toBe("resolved");
  const wrapped = compiled.filter(section => section.nodeSets.some(set => set.sunZoneAmbient));
  expect(wrapped.length, "a ZoneInfo40 section takes the sun-zone BSPAmbient stage").toBeGreaterThan(0);
  for (const section of wrapped) expect(section.sunNodes).not.toBe("no-node");
  for (const section of compiled) {
    if (((section.sectionPolyFlags ?? 0) & rm31Fixtures.drawCullNoneFlags.value) !== 0) {
      for (const set of section.nodeSets) expect(set.cull, `render section ${section.nativeRenderSection}`).toBe("none");
    }
  }
  const mixed = compiled.filter(section => section.sunNodes === "some-nodes");
  expect(new Set(mixed.map(section => section.nativeRenderSection)), "the 20_21 mixed sections are the RM-33 verifier set").toEqual(new Set(rm33Fixtures.mixedSections));
  for (const section of mixed) {
    expect(section.nodeSets.map(set => [set.sunZone, set.nodeCount]), `mixed render section ${section.nativeRenderSection}`)
      .toEqual([[true, section.sunAffectedNodeCount], [false, section.nodeCount! - section.sunAffectedNodeCount!]]);
  }
  for (const section of sections.filter(entry => entry.nodeCount === null)) expect(section.status, `chunk ${section.chunkId} primitive ${section.primitive}`).toBe("lighting-gap");
  const counted = sections.filter(section => section.nodeCount !== null);
  const inspectedCounts = inspectedBspNodeCounts(counted);
  const stagedCounts = stagedBspNodeCounts(new Set(counted.map(section => `${section.chunkId}:${section.primitive}`)));
  expect(inspectedCounts, "20_21 two-sided, sun-zone and mixed-section counts equal the staged LMSC.polyFlags and LMNR.sunAffect").toEqual(stagedCounts);
  writeFileSync(`test-results/${screenshotName.replace(/\.png$/, "")}-bsp-draw.json`, JSON.stringify({ counts: inspectedCounts, sections: compiled.map(section =>
    ({ nativeRenderSection: section.nativeRenderSection, sunNodes: section.sunNodes, nodeSets: section.nodeSets })) }, null, 2));
  await page.screenshot({ path: `test-results/${screenshotName}` });
  expect(pageErrors).toEqual([]);
  return { ...inspection, sections: undefined, mapEmitterPlacements: world.mapEmitterPlacements };
}

function fixtureRowAt(hour: number, predicate: (row: HourlyLightingFixtureRow) => boolean): HourlyLightingFixtureRow {
  const row = readHourlyLightingFixtures().fixtures.find(candidate => candidate.hour === hour && predicate(candidate));
  if (row === undefined) throw new Error(`No DB-7 fixture row at hour ${hour}.`);
  return row;
}

const fixtureAmbient = (row: HourlyLightingFixtureRow) => [...fixtureNumbers(row.output, "ambientRGB"), fixtureNumber(row.output, "alpha")];

interface LightingAtServerTime {
  readonly atDispatch: LightingInspection;
  readonly afterFrames: LightingInspection;
}

async function sendServerTimeAndReadLighting(page: Page, hour: number): Promise<LightingAtServerTime> {
  return page.evaluate(async gameMinutes => {
    const slice = window.__nativeSlice!;
    const lightingWithoutSections = () => ({ ...slice.snapshot().world?.lighting as Record<string, unknown> | undefined, sections: undefined });
    slice.dispatch({ type: "set-server-time", gameMinutes });
    const atDispatch = lightingWithoutSections();
    for (let frame = 0; frame < 3; frame += 1) await new Promise(resolveFrame => requestAnimationFrame(resolveFrame));
    return { atDispatch, afterFrames: lightingWithoutSections() } as unknown;
  }, hour * minutesPerHour) as Promise<LightingAtServerTime>;
}

async function readHourlyLightingInputs(page: Page) {
  const readings = [], bspAmbientHours: number[] = [];
  const { atlasChildCounts } = readHourlyLightingFixtures().context;
  for (const hour of fixtureHours) {
    const { atDispatch, afterFrames: inspection } = await sendServerTimeAndReadLighting(page, hour), hourly = atDispatch.hourly!;
    expect(atDispatch.environment).toMatchObject({ hour, hourSource: "server-time", targetType: 0 });
    expect(inspection.environment).toMatchObject({ hourSource: "server-time", targetType: 0 });
    expect(inspection.textureSlots!.map(slot => slot.childCount)).toEqual(atlasChildCounts);
    const bspAmbientRow = timeEnv0BspAmbientRows.find(row => row.hour === hour);
    if (bspAmbientRow !== undefined) {
      expect(inspection.bspAmbient, `the BSPAmbient every wrapped sun-zone node set takes at hour ${hour}`).toEqual({ status: "resolved", value: bspAmbientRow.rgb });
      bspAmbientHours.push(hour);
    }
    const bspRow = fixtureRowAt(hour, row => row.surfaceType === "BSP");
    for (const slot of inspection.textureSlots!.filter(entry => entry.childCount === fixtureNumber(bspRow.input, "atlasCount"))) {
      expect(slot.sunAffectedSlot, `texture ${slot.texture} at hour ${hour}`).toBe(fixtureNumber(bspRow.output, "selectedAtlasChild"));
    }
    const { staticBase } = inspection.hourly!.terrain;
    expect(staticBase?.litSectorCount, `tile ${tileId} serialized terrain lights cover a vertex`).toBeGreaterThan(0);
    expect(staticBase?.unresolvedVertexCounts).toEqual({});
    expect(inspection.hourly!.terrain).toMatchObject({ gap: null, heldReason: null });
    expect(inspection.hourly!.terrain.rebuildCount).toBeGreaterThan(0);
    expect(inspection.hourly!.terrain.probe).not.toBeNull();
    const visibilityRow = fixtureRowAt(hour, row => row.surfaceType === "staticMesh" && row.status === "conditional-authored-input-fixture");
    expect(hourly.staticMeshVisibility.placements.find(placement => placement.sourceActor === staticMeshVisibilityProbeActor)?.vertexZeroVisibility)
      .toBe(fixtureNumber(visibilityRow.output, "shaderVisibilityFloat"));
    const staticMeshRow = fixtureRowAt(hour, row => row.surfaceType === "staticMesh" && row.status === "conditional-input-fixture");
    expect(hourly.terms.staticMesh.ambient.value).toEqual(fixtureAmbient(staticMeshRow));
    expect(hourly.terms.actor.ambient.value).toEqual(fixtureAmbient(fixtureRowAt(hour, row => row.surfaceType === "actor")));
    readings.push({ hour, textureSlots: inspection.textureSlots, bspAmbient: inspection.bspAmbient, hourly, terrainAfterFrames: inspection.hourly!.terrain });
  }
  expect(bspAmbientHours, "the RM-33 TimeEnv0 BSPAmbient rows cover the fixture hours 6 and 12").toEqual([6, 12]);
  return readings;
}

test.describe("desktop", () => {
  test.use({ viewport: desktopViewport });
  test("binds the tile 20_21 lightmap pages by hour from the world time of day at 1440 x 900", async ({ page }) => {
    test.setTimeout(tileLoadTimeout + 60_000);
    const inspection = await openTileAndReadLighting(page, "world-tile-lighting-20_21-desktop.png");
    writeFileSync("test-results/world-tile-lighting-20_21-inspection.json", JSON.stringify(inspection, null, 2));
  });

  test("draws the DB-18 20_20 wall frame bit for bit without the sun-zone wrapper when the frame draws no sun-zone BSP node at 1440 x 900", async ({ page }) => {
    test.skip(wallLightingResource === null, `the world lane store has no tile ${wallTileId} with a lighting resource; run convert_tile.py --map ${wallTileId}`);
    test.setTimeout(tileLoadTimeout + 60_000);
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(`/?map=${wallTileId}`);
    await expect.poll(async () => ((await worldInspection(page)) as WorldInspection | null)?.bspVisibility?.cameraZone ?? -1,
      { timeout: tileLoadTimeout, intervals: [1_000] }).toBeGreaterThanOrEqual(0);
    const eye: SourcePosition = { x: wallShot.eye[0]!, y: wallShot.eye[1]!, z: wallShot.eye[2]! };
    await page.evaluate(({ position, heading }) => {
      window.__nativeSlice!.dispatch({ type: "teleport-local", position, heading });
      window.__nativeSlice!.setTileCulling!(true);
    }, { position: eye, heading: wallShot.rotation[1]! });
    const limits = await page.evaluate(() => window.__nativeSlice!.snapshot().camera as CameraLimits);
    const pose = wallCameraPose(limits);
    await page.evaluate(async ({ cameraPose, frames }) => {
      for (let frame = 0; frame < frames; frame += 1) {
        window.__nativeSlice!.setCameraPose!(cameraPose);
        await new Promise(resolveFrame => requestAnimationFrame(resolveFrame));
      }
      window.__nativeSlice!.setCameraPose!(cameraPose);
    }, { cameraPose: pose, frames: wallFramesToSettle });
    const lighting = ((await worldInspection(page)) as WorldInspection).lighting!;
    if (lighting.gap !== null) throw new Error(`tile ${wallTileId} has no bound lighting: ${lighting.gap}`);
    const captures = await page.evaluate(() => window.__nativeSlice!.captureFrameVariants!([{ kind: "as-drawn" }, { kind: "bsp-ambient-off" }])) as FrameVariantCapture[];
    const sunZoneNodesInFrame = lighting.wrappedSunNodesInFrame!;
    writeFileSync("test-results/world-tile-lighting-20_20-db18-wall-frames.json", JSON.stringify({ wallShotStateSha256: wallShot.stateSha256, pose,
      sunZoneNodesInFrame, captures }, null, 2));
    await page.screenshot({ path: "test-results/world-tile-lighting-20_20-db18-wall-desktop.png" });
    if (sunZoneNodesInFrame === 0) expect(captures[1]!.pixelsDifferingFromFirst, "no sun-zone BSP node is drawn, so the wrapper changes no pixel").toBe(0);
    else test.info().annotations.push({ type: "sun-zone BSP nodes in the DB-18 wall frame", description: String(sunZoneNodesInFrame) });
    expect(pageErrors).toEqual([]);
  });

  test("reads the DB-7 hourly lighting inputs of tile 20_21 at hours 0, 6, 12 and 18 at 1440 x 900", async ({ page }) => {
    test.setTimeout(tileLoadTimeout + 60_000);
    await openTileAndReadLighting(page, "world-tile-lighting-20_21-hourly-desktop.png");
    const readings = await readHourlyLightingInputs(page);
    await page.screenshot({ path: "test-results/world-tile-lighting-20_21-hour-18-desktop.png" });
    writeFileSync("test-results/world-tile-lighting-20_21-hourly-inputs.json", JSON.stringify(readings, null, 2));
  });
});

test.describe("phone", () => {
  test.use(landscapePhone);
  test("binds the tile 20_21 lightmap pages at 932 x 430 landscape with touch and has no horizontal scroll in portrait", async ({ page, hasTouch, isMobile }) => {
    test.setTimeout(tileLoadTimeout + 60_000);
    expect({ hasTouch, isMobile }).toEqual({ hasTouch: true, isMobile: true });
    await openTileAndReadLighting(page, "world-tile-lighting-20_21-phone-landscape.png");
    await expectNoHorizontalScrollOnPortraitPhone(page);
  });
});
