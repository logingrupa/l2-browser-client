import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatRigaTimestamp } from "../../scripts/check-machine-schedule.mjs";
import type { FrameVariant, FrameVariantCapture } from "../../src/runtime/frameVariantProbe";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { rm1ReferencePawn20_21 } from "./rm1ReferencePawns";
import { servedLaneCatalogSha256, writeLoadCheckRecord } from "./support/loadCheckRecordFile";

interface SkyCatalogRecord { readonly id: string; readonly manifest: string; readonly manifestSha256: string }
interface SkyBundleManifest { readonly id: string; readonly counts: { readonly materialRoots: number } }
interface SkySurfaceInspection { readonly sourceReference: string | null; readonly status: string; readonly reasons: readonly string[];
  readonly drawCulls: readonly string[] }
interface CelestialInspection {
  readonly billboards: readonly { readonly actor: string; readonly materialStatus: string; readonly reasons: readonly string[] }[];
  readonly managerDirectionReasons: readonly string[];
  readonly sunLensFlare: readonly { readonly pass: string; readonly verdict: string; readonly reasons: readonly string[] }[];
}
interface SkyVisibilityInspection { readonly drawn: boolean; readonly acceptedNodes: number; readonly runs: number; readonly runParts: readonly number[];
  readonly runCulls: readonly string[] }

const laneName = "world";
const skyKey = "map:skylevel";
const laneFolder = resolve("artifacts/lane-store", laneName);
const laneStoreFile = (manifest: string) => resolve(laneFolder, "l2", manifest.replace(/^\/l2\//, ""));
const readJson = <Value>(path: string): Value => JSON.parse(readFileSync(path, "utf8")) as Value;
const laneCatalogPath = resolve(laneFolder, "l2/catalog.json");
const laneCatalog: { skies?: SkyCatalogRecord[] } | null = existsSync(laneCatalogPath) ? readJson(laneCatalogPath) : null;
const skyRecord = laneCatalog?.skies?.find(record => record.id === "skylevel") ?? null;
const tileLoadTimeout = 300_000;
const sharedCelestialActors = ["skylevel.NSun0", "skylevel.NMoon4", "skylevel.NMoon1", "skylevel.NMoon2", "skylevel.NMoon0", "skylevel.NMoon3"];
const terminalColourCodes = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

test.skip(process.env.NATIVE_STORE_ROOT !== laneName, "run with NATIVE_STORE_ROOT=world");
test.skip(skyRecord === null, "the world lane catalog has no skies record skylevel; run scripts/world/shared_sky_step.py --client E:/Lineage2-client");

let laneCatalogSha256: string | null = null;
let firstFailureReason: string | null = null;

test.beforeEach(async ({ baseURL }) => {
  if (baseURL === undefined) throw new Error("the Playwright project has no baseURL");
  laneCatalogSha256 = await servedLaneCatalogSha256(baseURL);
});

test.afterEach(async ({}, testInfo: TestInfo) => {
  if (testInfo.status === "skipped" || laneCatalogSha256 === null) return;
  if (testInfo.status !== "passed") {
    const message = (testInfo.errors[0]?.message ?? "").replace(terminalColourCodes, "").split("\n")[0]!.trim();
    firstFailureReason ??= message || `shared sky check ${testInfo.status}`;
  }
  writeLoadCheckRecord(laneName, laneCatalogSha256, {
    key: skyKey, status: firstFailureReason === null ? "pass" : "failed", reason: firstFailureReason,
    atRiga: formatRigaTimestamp(new Date()), assetManifestSchemaVersion: null,
  });
});

const skySnapshot = (page: Page) => page.evaluate(() => {
  const snapshot = window.__nativeSlice!.snapshot();
  return { sky: snapshot.nativeSky ?? null, failure: snapshot.skyFailure ?? null };
});

async function openSharedSky(page: Page, tileId: string, screenshotName: string) {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(`/?map=${tileId}`);
  const startup = () => page.evaluate(() => {
    const loading = document.querySelector<HTMLElement>("#loading");
    if (!loading) return window.__nativeSlice ? "ready" : "loading";
    return loading.dataset.state === "error" ? `error: ${(loading.textContent ?? "").replace(/\s+/g, " ").trim()}` : "loading";
  });
  await expect.poll(startup, { timeout: tileLoadTimeout, intervals: [1_000] }).toMatch(/^(ready|error)/);
  const state = await startup();
  if (state !== "ready") throw new Error(`tile:${tileId} did not start on the native route: ${state}`);
  await expect.poll(async () => {
    const { sky, failure } = await skySnapshot(page);
    return failure ?? (sky?.texturesReady === true ? "ready" : "loading");
  }, { timeout: tileLoadTimeout, intervals: [1_000] }).not.toBe("loading");
  const bundle = readJson<SkyBundleManifest>(laneStoreFile(skyRecord!.manifest));
  const { sky, failure } = await skySnapshot(page);
  expect(failure).toBeNull();
  expect(sky).toMatchObject({ status: "shared-sky", sourceId: bundle.id, manifestSha256: skyRecord!.manifestSha256, meshes: bundle.counts.materialRoots,
    drawGate: "fakebackdrop-trigger" });
  expect(sky!.gaps).toEqual(expect.arrayContaining(["shared-sky-viewport160-unresolved", "shared-sky-matrix-construction-unreplayed"]));
  expect(sky!.gaps).not.toContain("shared-sky-view-gate-unresolved");
  expect(sky!.gaps).not.toContain("shared-sky-visibility-unstaged");
  const visibility = sky!.skyVisibility as SkyVisibilityInspection | null;
  if (sky!.drawn === true) {
    expect(sky!.triggerNode).toBeGreaterThanOrEqual(0);
    expect(visibility).toMatchObject({ drawn: true });
    expect(visibility!.runParts).toHaveLength(visibility!.runs);
    expect(visibility!.runCulls).toHaveLength(visibility!.runs);
    expect(new Set(visibility!.runCulls).has("counter-clockwise")).toBe(false);
  }
  const celestial = sky!.celestial as CelestialInspection | null;
  expect(celestial!.billboards.map(entry => entry.actor)).toEqual(sharedCelestialActors);
  expect(celestial!.billboards.flatMap(entry => (entry.materialStatus === "compiled" ? [] : [entry.actor, ...entry.reasons]))).toEqual([]);
  expect(celestial!.managerDirectionReasons).toEqual(["celestial-tile-local-tick-unstaged", "celestial-sun-vector-reach-unresolved"]);
  expect(sky!.gaps).not.toContain("environment-lighting-composition-unresolved");
  if (sky!.drawn === true) {
    expect(celestial!.sunLensFlare.map(pass => pass.pass)).toEqual(["sky", "root"]);
    expect(celestial!.sunLensFlare.map(pass => pass.verdict)).not.toContain("drawn");
  }
  const surfaces = sky!.librarySurfaces as readonly SkySurfaceInspection[];
  expect(surfaces.find(surface => surface.sourceReference?.toLowerCase() === "l2_skies.shaders.hazering_final")?.drawCulls).toHaveLength(2);
  expect(surfaces.flatMap(surface => surface.reasons)).not.toContain("sky-section-cull-unstaged");
  const sourceReferences = surfaces.map(surface => surface.sourceReference?.toLowerCase());
  expect(sourceReferences).toHaveLength(7);
  expect(sourceReferences).not.toContain("l2_skies.shaders.starfield_final02");
  expect(sourceReferences).not.toContain("l2_skies.shaders.cloud_final");
  await page.screenshot({ path: `test-results/${screenshotName}` });
  expect(pageErrors).toEqual([]);
}

for (const tileId of ["20_21", "15_22"]) {
  test.describe(`desktop ${tileId}`, () => {
    test.use({ viewport: desktopViewport });
    test(`presents the one shared skylevel sky on tile ${tileId} at 1440 x 900`, async ({ page }) => {
      test.setTimeout(2 * tileLoadTimeout + 60_000);
      await openSharedSky(page, tileId, `shared-sky-${tileId}-desktop.png`);
    });
  });
}

const skyCullFrameVariants: readonly FrameVariant[] = [{ kind: "as-drawn" }, { kind: "sky-draw-cull", cull: "none" }, { kind: "sky-draw-cull", cull: "counter-clockwise" }];
const framesToSettle = 10;

test.describe("desktop 20_21 RM-31 sky cull", () => {
  test.use({ viewport: desktopViewport });
  test("draws the 20_21 RM-1 reference view sky bit for bit as with every sky draw unculled, and a front-face cull loses the background at 1440 x 900", async ({ page }) => {
    test.setTimeout(2 * tileLoadTimeout + 60_000);
    await openSharedSky(page, rm1ReferencePawn20_21.tileId, "shared-sky-20_21-rm31-cull-desktop.png");
    await page.evaluate(({ position, heading, gameMinutes }) => {
      window.__nativeSlice!.dispatch({ type: "teleport-local", position, heading });
      window.__nativeSlice!.dispatch({ type: "set-server-time", gameMinutes });
    }, { position: rm1ReferencePawn20_21.referencePawnSourcePosition, heading: rm1ReferencePawn20_21.referencePawnHeadingUnits,
      gameMinutes: rm1ReferencePawn20_21.gameMinutes });
    await page.evaluate(async frames => {
      for (let frame = 0; frame < frames; frame += 1) await new Promise(resolveFrame => requestAnimationFrame(resolveFrame));
    }, framesToSettle);
    expect((await skySnapshot(page)).sky!.drawn, "the main view selects a FakeBackdrop node at the RM-1 reference pawn").toBe(true);
    const captures = await page.evaluate(variants => window.__nativeSlice!.captureFrameVariants!(variants), skyCullFrameVariants) as FrameVariantCapture[];
    writeFileSync("test-results/shared-sky-20_21-rm31-cull-frames.json", JSON.stringify(captures, null, 2));
    expect(captures[1]!.pixelsDifferingFromFirst, "the staged RM-31 sky culls draw the frame of all-NONE sky draws").toBe(0);
    expect(captures[1]!.sha256).toBe(captures[0]!.sha256);
    expect(captures[2]!.pixelsDifferingFromFirst, "culling front faces drops the plane-front sky background").toBeGreaterThan(0);
  });
});

test.describe("phone", () => {
  test.use(landscapePhone);
  test("presents the shared sky on tile 20_21 at 932 x 430 landscape with touch and has no horizontal scroll in portrait", async ({ page, hasTouch, isMobile }) => {
    test.setTimeout(2 * tileLoadTimeout + 60_000);
    expect({ hasTouch, isMobile }).toEqual({ hasTouch: true, isMobile: true });
    await openSharedSky(page, "20_21", "shared-sky-20_21-phone-landscape.png");
    await expectNoHorizontalScrollOnPortraitPhone(page);
  });
});
