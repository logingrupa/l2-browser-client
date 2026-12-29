import { expect, test, type Page } from "@playwright/test";
import { sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import { stepSoundBanksSourceGap } from "../../src/runtime/sandboxWorldSourceGaps";
import type { NativeFootstepDispatch } from "../../src/audio/nativeFootstepPreview";
import { desktopViewport } from "./browserViewports";
import { footstepRowsAddedSince, woodStairLegFromServedWestEdgeToCaptureRow38 } from "./support/woodStairFootstepLeg";

interface ServedRecord { readonly id: string; readonly manifest: string }
interface ServedTileResource { readonly kind: string; readonly manifest: string }

const tileId = "20_20";
const tileLoadTimeout = 300_000;
const footstepTimeout = 60_000;
const walkLegCount = 6;
const servedNotifyGain = Math.fround(250 / 255);
const servedNotifyRadius = 30;
const woodStairPlacementId = "interlude:20_20.StaticMeshActor1910";
const woodStairLocations: readonly SourcePosition[] = [woodStairLegFromServedWestEdgeToCaptureRow38.start, woodStairLegFromServedWestEdgeToCaptureRow38.end];
const bspLocationsOfCaptureRows61And63: readonly SourcePosition[] = [{ x: 8975.33984375, y: 78592, z: -2592.706787109375 }, { x: 9080.1494140625, y: 78592, z: -2586.85791015625 }];
const woodStepSound = /^stepsound\.wood\.(wood_walk_01|wood_walk_03)$/i;
const stoneHardWalkSound = /^StepSound\.Stone_Hard\.Stone_Hard_Walk_0[123]$/;
const gaitsServedRunFirst = ["run", "walk"] as const;

async function fetchServedJson<Value>(baseUrl: string, path: string): Promise<Value> {
  const answer = await fetch(new URL(path, baseUrl), { cache: "no-store" });
  if (!answer.ok) throw new Error(`served ${path} answered ${answer.status}`);
  return await answer.json() as Value;
}

async function servedTileListsPlacementAudio(baseUrl: string): Promise<boolean> {
  const catalog = await fetchServedJson<{ tiles?: ServedRecord[] }>(baseUrl, "/l2/catalog.json");
  const tileRecord = catalog.tiles?.find(record => record.id === tileId);
  if (!tileRecord) return false;
  const tile = await fetchServedJson<{ resources: ServedTileResource[] }>(baseUrl, tileRecord.manifest);
  const kinds = await Promise.all(tile.resources.filter(resource => resource.kind === "world-audio")
    .map(async resource => (await fetchServedJson<{ kind: string }>(baseUrl, resource.manifest)).kind));
  return kinds.includes("native-tile-placement-audio");
}

const footstepState = (page: Page) => page.evaluate(() => {
  const snapshot = window.__nativeSlice!.snapshot();
  const pawn = snapshot.movement?.presenter.pawns.find(entry => entry.entityId === "local-player") ?? null;
  return { collision: snapshot.collisionCells?.status ?? "loading", placementSounds: snapshot.nativeAudio?.footstepPlacementSounds ?? null,
    recent: snapshot.nativeAudio?.footsteps.recent ?? [], gaps: (snapshot.worldSourceGaps ?? []).map(sourceGap => sourceGap.gap),
    feet: pawn?.feetPosition ?? null, floor: pawn?.floor ?? null, moving: pawn?.isMoving ?? false };
});

async function openTile(page: Page, pageErrors: string[]): Promise<void> {
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(`/?map=${tileId}`);
  await expect.poll(() => page.evaluate(() => Boolean(window.__nativeSlice)), { timeout: tileLoadTimeout, intervals: [1_000] }).toBe(true);
  await expect.poll(async () => (await footstepState(page)).collision, { timeout: tileLoadTimeout, intervals: [1_000] }).toBe("resident");
  await expect.poll(async () => (await footstepState(page)).placementSounds?.registered ?? 0, { timeout: tileLoadTimeout, intervals: [1_000] }).toBeGreaterThanOrEqual(3);
  const canvas = (await page.locator("#canvas").boundingBox())!;
  await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
}

async function stepBetween(page: Page, gait: typeof gaitsServedRunFirst[number], locations: readonly SourcePosition[], baseLabel: string): Promise<NativeFootstepDispatch> {
  await page.evaluate(({ mode, start }) => {
    window.__nativeSlice!.dispatch({ type: "set-locomotion", mode });
    window.__nativeSlice!.dispatch({ type: "teleport-local", position: start, heading: 0 });
  }, { mode: gait, start: locations[0]! });
  await expect.poll(async () => (await footstepState(page)).floor !== null, { timeout: footstepTimeout }).toBe(true);
  for (let leg = 1; leg <= walkLegCount; leg += 1) {
    const { feet, recent: rowsBeforeLeg } = await footstepState(page);
    const target = locations[leg % locations.length]!;
    await page.evaluate(position => window.__nativeSlice!.dispatch({ type: "move-local", position }), sourcePositionToWorld({ ...target, z: feet!.z }));
    await expect.poll(async () => (await footstepState(page)).moving, { timeout: footstepTimeout }).toBe(false);
    const found = footstepRowsAddedSince(rowsBeforeLeg, (await footstepState(page)).recent).find(row => row.mode === "auto" && row.gait === gait && row.context?.base.startsWith(baseLabel));
    if (found) return found;
  }
  throw new Error(`no ${gait} footstep on ${baseLabel} within ${walkLegCount} legs: ${JSON.stringify((await footstepState(page)).recent.slice(-3))}`);
}

test.describe("desktop", () => {
  test.use({ viewport: desktopViewport });

  test("plays the served wood stair StepSound slots in both gaits with run served first and names the unserved Stone_Hard bank on 20_20 BSP", async ({ page, baseURL }) => {
    if (baseURL === undefined) throw new Error("the Playwright project has no baseURL");
    test.skip(!await servedTileListsPlacementAudio(baseURL), `the served catalog has no ${tileId} placement-audio resource`);
    test.setTimeout(tileLoadTimeout * 2 + footstepTimeout * 4);
    const pageErrors: string[] = [];
    await openTile(page, pageErrors);
    expect((await footstepState(page)).gaps).toContain(stepSoundBanksSourceGap.gap);
    for (const gait of gaitsServedRunFirst) {
      const wood = await stepBetween(page, gait, woodStairLocations, woodStairPlacementId);
      expect(wood).toMatchObject({ gaitSource: "movement-state", branch: "base", reason: "played", accepted: true, random: { value: 100 } });
      expect(wood.plays).toHaveLength(1);
      expect(wood.plays[0]!.name).toMatch(woodStepSound);
      expect(wood.plays[0]!).toMatchObject({ layer: "surface", radius: servedNotifyRadius, reason: "played" });
      expect(wood.plays[0]!.gain).toBeCloseTo(servedNotifyGain, 12);
      const bsp = await stepBetween(page, gait, bspLocationsOfCaptureRows61And63, "LevelInfo");
      expect(bsp).toMatchObject({ gaitSource: "movement-state", branch: "actor-default", reason: "bank-not-served", accepted: false, context: { base: "LevelInfo" } });
      expect(bsp.plays).toHaveLength(1);
      expect(bsp.plays[0]!.name).toMatch(stoneHardWalkSound);
      expect(bsp.plays[0]!).toMatchObject({ key: null, radius: servedNotifyRadius, reason: "bank-not-served" });
      expect(bsp.plays[0]!.gain).toBeCloseTo(servedNotifyGain, 12);
    }
    expect(pageErrors).toEqual([]);
  });
});
