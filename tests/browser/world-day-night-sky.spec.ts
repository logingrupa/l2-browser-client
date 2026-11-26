import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readCelestialBillboardsDb30Fixtures } from "../support/celestialBillboardsDb30Fixtures";
import { readDayNightFixtureRows } from "../support/dayNightFixtures";
import { redSkyTransitionRow } from "../support/environmentTransitionDb10Fixtures";
import { collectBrowserErrors } from "./browserErrors";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import {
  captureStoreName, captureStoreRequirement, captureStoreTileRecord, captureStoreTileRequirement, captureTileId, captureTileRecord, captureTileRequirement,
  openCaptureStoreTile, openCaptureTile,
} from "./captureTileRoute";
import { rm1ReferencePawn20_21 } from "./rm1ReferencePawns";
import { environmentTimeTablesRequirement, environmentTimeTablesStaged } from "./stagedEnvironmentTimeTables";

interface SkyColourEntry { readonly setupKey: string; readonly objectName: string; readonly section: string }
interface ResolvedColourEntry extends SkyColourEntry { readonly colour: { readonly status: string; readonly value?: readonly number[]; readonly reason?: string } }
interface WrittenColourEntry extends SkyColourEntry {
  readonly materialNode: string | null;
  readonly tableRgb: readonly number[] | null;
  readonly localFogInfoCount: number;
  readonly writtenRgb: readonly number[] | null;
  readonly materialColourSource: string;
  readonly reason: string | null;
}
interface TimeOfDayReading {
  readonly status: string;
  readonly reason?: string;
  readonly snapshot?: { readonly clock: { readonly hour: number; readonly hourSource: string }; readonly oldType: number; readonly targetType: number };
  readonly skyEnvironmentColours?: readonly ResolvedColourEntry[];
}

interface CelestialBillboardReading {
  readonly actor: string;
  readonly body: string;
  readonly gate: string;
  readonly diffuseArgb: number | null;
  readonly colourModifierArgb: number | null;
  readonly queueRank: number | null;
  readonly materialStatus: string;
}
interface SunLensFlareReading { readonly pass: string; readonly verdict: string; readonly elements: readonly unknown[]; readonly reasons: readonly string[] }
interface CelestialReading { readonly billboards: readonly CelestialBillboardReading[]; readonly sunLensFlare: readonly SunLensFlareReading[] }

const serverGameMinutes = [0, 360, 720, 1080];
const sharedCelestialActors = ["skylevel.NSun0", "skylevel.NMoon4", "skylevel.NMoon1", "skylevel.NMoon2", "skylevel.NMoon0", "skylevel.NMoon3"];
const celestialSettleTimeout = 60_000;
const minutesPerHour = 60;
const transitionGameMinutes = 720;
const redSkyTimeoutSeconds = 30;
const redSkySettleTimeout = 30_000;
const skyBoxSetupKey = "SKYBOX";
const localFogSettleTimeout = 60_000;
const { localSkyOverride } = JSON.parse(readFileSync(resolve("tests/fixtures/environment/shared-sky-rm21-fixtures.json"), "utf8")) as
  { readonly localSkyOverride: { readonly finalRGB: { readonly SkyColor: readonly number[] } } };

test.skip(process.env.NATIVE_STORE_ROOT !== captureStoreName, captureStoreRequirement);
test.skip(captureTileRecord === null, captureTileRequirement);
test.skip(!environmentTimeTablesStaged(captureStoreName), environmentTimeTablesRequirement);

const db30Fixtures = readCelestialBillboardsDb30Fixtures().fixtures;

function db30FixtureAt(actor: string, hour: number) {
  const fixture = db30Fixtures.find(candidate => candidate.actor === actor && candidate.hour === hour);
  if (fixture === undefined) throw new Error(`No DB-30 ${actor} fixture at hour ${hour}.`);
  return fixture;
}

const db30MoonModifierArgbAtHourZero = Number(db30FixtureAt("skylevel.NMoon0", 0).modifierARGB);
const db30SunDiffuseArgbAtHourTwelve = Number(db30FixtureAt("skylevel.NSun0", transitionGameMinutes / minutesPerHour).vertices[0]!.diffuseARGB);

function fixtureColour(consumer: string, hour: number): readonly number[] {
  const row = readDayNightFixtureRows().find(candidate => candidate.consumer === consumer && candidate.hour === hour && candidate.environmentType === 0);
  if (row === undefined || !Array.isArray(row.value)) throw new Error(`No type 0 ${consumer} fixture at hour ${hour}.`);
  return row.value;
}

async function sendServerTimeAndReadTimeOfDay(page: Page, gameMinutes: number): Promise<TimeOfDayReading> {
  return page.evaluate(minutes => {
    const slice = window.__nativeSlice!;
    slice.dispatch({ type: "set-server-time", gameMinutes: minutes });
    return slice.snapshot().environment!.timeOfDay as unknown;
  }, gameMinutes) as Promise<TimeOfDayReading>;
}

async function readAfterNextFrames(page: Page): Promise<{ timeOfDay: TimeOfDayReading; written: readonly WrittenColourEntry[]; surfaces: readonly { status: string }[] }> {
  return page.evaluate(async () => {
    for (let frame = 0; frame < 2; frame += 1) await new Promise(resolveFrame => requestAnimationFrame(resolveFrame));
    const snapshot = window.__nativeSlice!.snapshot();
    const sky = snapshot.nativeSky as { environmentColours?: unknown; librarySurfaces?: unknown } | null;
    return { timeOfDay: snapshot.environment!.timeOfDay as unknown, written: sky?.environmentColours ?? [], surfaces: sky?.librarySurfaces ?? [] };
  }) as Promise<{ timeOfDay: TimeOfDayReading; written: readonly WrittenColourEntry[]; surfaces: readonly { status: string }[] }>;
}

async function readCelestialAt(page: Page, gameMinutes: number): Promise<CelestialReading | null> {
  return page.evaluate(async minutes => {
    window.__nativeSlice!.dispatch({ type: "set-server-time", gameMinutes: minutes });
    for (let frame = 0; frame < 2; frame += 1) await new Promise(resolveFrame => requestAnimationFrame(resolveFrame));
    const sky = window.__nativeSlice!.snapshot().nativeSky as { celestial?: unknown } | null;
    return sky?.celestial ?? null;
  }, gameMinutes) as Promise<CelestialReading | null>;
}

function billboardOf(reading: CelestialReading, actor: string): CelestialBillboardReading {
  const billboard = reading.billboards.find(entry => entry.actor === actor);
  if (billboard === undefined) throw new Error(`The shared sky stages no ${actor} billboard.`);
  return billboard;
}

async function expectCelestialBillboards(page: Page): Promise<void> {
  await page.evaluate(({ position, heading }) => { window.__nativeSlice!.dispatch({ type: "teleport-local", position, heading }); },
    { position: rm1ReferencePawn20_21.referencePawnSourcePosition, heading: rm1ReferencePawn20_21.referencePawnHeadingUnits });
  await expect.poll(async () => billboardOf((await readCelestialAt(page, 0))!, "skylevel.NMoon0").gate,
    { message: "the RM-1 reference view draws the shared sky and the Default_Moon at hour 0", timeout: celestialSettleTimeout, intervals: [500] }).toBe("drawn");
  const midnight = (await readCelestialAt(page, 0))!;
  expect(midnight.billboards.map(entry => entry.actor)).toEqual(sharedCelestialActors);
  expect(midnight.billboards.every(entry => entry.materialStatus === "compiled")).toBe(true);
  expect(billboardOf(midnight, "skylevel.NMoon0").colourModifierArgb, "DB-30 NMoon0 hour 0 ColorModifier A 255").toBe(db30MoonModifierArgbAtHourZero);
  for (const actor of ["skylevel.NMoon4", "skylevel.NMoon1", "skylevel.NMoon2", "skylevel.NMoon3"]) {
    expect(billboardOf(midnight, actor).gate, `${actor} is not of the settled EnvType 0`).toBe("hour-or-environment-type");
  }
  const ranks = midnight.billboards.flatMap(entry => (entry.queueRank === null ? [] : [entry.queueRank])).sort((first, second) => first - second);
  expect(ranks.length).toBeGreaterThan(0);
  expect(ranks.map(rank => rank - ranks[0]!), "drawn billboards take consecutive ranks in the actor slot").toEqual(ranks.map((_, index) => index));
  await expect.poll(async () => billboardOf((await readCelestialAt(page, transitionGameMinutes))!, "skylevel.NSun0").gate,
    { message: "the RM-1 reference view draws the NSun0 billboard at hour 12", timeout: celestialSettleTimeout, intervals: [500] }).toBe("drawn");
  const noon = (await readCelestialAt(page, transitionGameMinutes))!;
  expect(billboardOf(noon, "skylevel.NSun0").diffuseArgb, "DB-30 NSun0 hour 12 diffuse").toBe(db30SunDiffuseArgbAtHourTwelve);
  expect(noon.sunLensFlare.map(pass => ({ pass: pass.pass, verdict: pass.verdict, held: pass.reasons.includes("sun-lens-flare-trace-unresolved") })),
    "both flare passes are computed and held under sun-lens-flare-trace-unresolved")
    .toEqual([{ pass: "sky", verdict: "trace-unresolved", held: true }, { pass: "root", verdict: "trace-unresolved", held: true }]);
}

async function openTimeOfDayGroup(page: Page, press: "click" | "tap"): Promise<void> {
  await page.getByTestId("dev-sheet-toggle")[press]();
  await page.getByTestId("dev-tab-world")[press]();
  const status = page.getByTestId("time-of-day-status");
  await expect(status).toBeVisible();
  await expect(status).toContainText("DB-4 time of day");
  await page.locator('[data-group="time-of-day"]').scrollIntoViewIfNeeded();
}

test.describe("desktop", () => {
  test.use({ viewport: desktopViewport });
  test("writes the DB-4 type 0 sky, haze and cloud colours into the bound sky ColorModifiers at server hours 0, 6, 12 and 18 at 1440 x 900", async ({ page }) => {
    test.setTimeout(360_000);
    const errors = collectBrowserErrors(page);
    await openCaptureTile(page);
    for (const gameMinutes of serverGameMinutes) {
      const hour = gameMinutes / minutesPerHour;
      const atDispatch = await sendServerTimeAndReadTimeOfDay(page, gameMinutes);
      if (atDispatch.status !== "running") throw new Error(`Tile ${captureTileId} has no world time of day: ${atDispatch.reason}.`);
      expect(atDispatch.snapshot).toMatchObject({ clock: { hour, hourSource: "server-time" }, oldType: 0, targetType: 0 });
      for (const entry of atDispatch.skyEnvironmentColours!) {
        expect(entry.colour, `${entry.objectName} at hour ${hour}`).toEqual({ status: "resolved", value: fixtureColour(entry.section, hour) });
      }
      const afterFrames = await readAfterNextFrames(page);
      expect(afterFrames.surfaces.some(surface => surface.status === "library-compiled"), `tile ${captureTileId} sky lists compiled programs`).toBe(true);
      const bound = afterFrames.written.filter(entry => entry.materialNode !== null);
      expect(bound.length, `tile ${captureTileId} binds at least one Env.int sky object`).toBeGreaterThan(0);
      for (const entry of bound) {
        const model = afterFrames.timeOfDay.skyEnvironmentColours!.find(candidate => candidate.setupKey === entry.setupKey)!;
        expect({ table: entry.tableRgb, reason: entry.reason }, `${entry.objectName} table colour`).toEqual({ table: model.colour.value, reason: null });
        if (entry.localFogInfoCount === 0) expect(entry.writtenRgb, `${entry.objectName} material parameter without local fog`).toEqual(model.colour.value);
      }
    }
    await openTimeOfDayGroup(page, "click");
    await page.screenshot({ path: "test-results/world-day-night-sky-desktop.png" });
    expect(errors).toEqual([]);
  });
});

test.describe("desktop celestial billboards", () => {
  test.use({ viewport: desktopViewport });
  test("draws the Default_Moon at A 255 at hour 0 and the sun with the DB-30 hour 12 diffuse in the actor slot, with the lens flare held, at 1440 x 900",
    async ({ page }) => {
      test.skip(captureStoreTileRecord(rm1ReferencePawn20_21.tileId) === null, captureStoreTileRequirement(rm1ReferencePawn20_21.tileId));
      test.setTimeout(360_000);
      const errors = collectBrowserErrors(page);
      await openCaptureStoreTile(page, rm1ReferencePawn20_21.tileId);
      await expectCelestialBillboards(page);
      await readCelestialAt(page, 0);
      await page.screenshot({ path: "test-results/world-day-night-sky-celestial-desktop.png" });
      expect(errors).toEqual([]);
    });
});

test.describe("desktop local fog sky", () => {
  test.use({ viewport: desktopViewport });
  test("writes the RM-21 composed SKYBOX colour 132,146,131 over the time table at the 20_21 RM-1 reference pawn and hour", async ({ page }) => {
    test.skip(captureStoreTileRecord(rm1ReferencePawn20_21.tileId) === null, captureStoreTileRequirement(rm1ReferencePawn20_21.tileId));
    test.setTimeout(360_000);
    const errors = collectBrowserErrors(page);
    await openCaptureStoreTile(page, rm1ReferencePawn20_21.tileId);
    await page.evaluate(({ position, heading, gameMinutes }) => {
      window.__nativeSlice!.dispatch({ type: "teleport-local", position, heading });
      window.__nativeSlice!.dispatch({ type: "set-server-time", gameMinutes });
    }, { position: rm1ReferencePawn20_21.referencePawnSourcePosition, heading: rm1ReferencePawn20_21.referencePawnHeadingUnits,
      gameMinutes: rm1ReferencePawn20_21.gameMinutes });
    const skyBoxWrite = async () => {
      const entry = (await readAfterNextFrames(page)).written.find(candidate => candidate.setupKey === skyBoxSetupKey);
      return entry === undefined ? null : { localFogInfoCount: entry.localFogInfoCount, writtenRgb: entry.writtenRgb, source: entry.materialColourSource,
        reason: entry.reason };
    };
    await expect.poll(skyBoxWrite, { message: rm1ReferencePawn20_21.referenceCapture, timeout: localFogSettleTimeout, intervals: [500] })
      .toEqual({ localFogInfoCount: 2, writtenRgb: localSkyOverride.finalRGB.SkyColor, source: "environment-write", reason: null });
    await page.screenshot({ path: "test-results/world-day-night-sky-20_21-local-fog-desktop.png" });
    expect(errors).toEqual([]);
  });
});

test.describe("desktop transition", () => {
  test.use({ viewport: desktopViewport });
  test("writes the red sky at hour 12 from the type 0 sky table toward black every frame, never keeping an earlier write", async ({ page }) => {
    test.setTimeout(360_000);
    const errors = collectBrowserErrors(page);
    await openCaptureTile(page);
    const settled = await sendServerTimeAndReadTimeOfDay(page, transitionGameMinutes);
    if (settled.status !== "running") throw new Error(`Tile ${captureTileId} has no world time of day: ${settled.reason}.`);
    const skyBoxOf = (reading: Awaited<ReturnType<typeof readAfterNextFrames>>) => {
      const entry = reading.written.find(written => written.setupKey === skyBoxSetupKey);
      if (entry === undefined || entry.materialNode === null) throw new Error(`Tile ${captureTileId} binds no ${skyBoxSetupKey} ColorModifier.`);
      return { tableRgb: entry.tableRgb, source: entry.materialColourSource, reason: entry.reason };
    };
    const start = redSkyTransitionRow(0, "SkyBoxColor"), end = redSkyTransitionRow(1.2, "SkyBoxColor");
    expect(skyBoxOf(await readAfterNextFrames(page))).toEqual({ tableRgb: start.value, source: "environment-write", reason: null });
    await page.evaluate(timeoutSeconds => { window.__nativeSlice!.dispatch({ type: "set-environment-red-sky", timeoutSeconds }); }, redSkyTimeoutSeconds);
    await expect.poll(async () => {
      const reading = await readAfterNextFrames(page), skyBox = skyBoxOf(reading);
      expect(skyBox.source, "the writer never skips a red sky frame").toBe("environment-write");
      return { oldType: reading.timeOfDay.snapshot?.oldType, targetType: reading.timeOfDay.snapshot?.targetType, tableRgb: skyBox.tableRgb };
    }, { timeout: redSkySettleTimeout, intervals: [200] }).toEqual({ oldType: end.oldType, targetType: end.targetType, tableRgb: end.value });
    expect(errors).toEqual([]);
  });
});

test.describe("phone", () => {
  test.use(landscapePhone);
  test("sends server time from the Time of day group at 932 x 430 landscape with touch and has no horizontal scroll in portrait", async ({ page, hasTouch, isMobile }) => {
    test.setTimeout(360_000);
    expect({ hasTouch, isMobile }).toEqual({ hasTouch: true, isMobile: true });
    const errors = collectBrowserErrors(page);
    await openCaptureTile(page);
    await openTimeOfDayGroup(page, "tap");
    await page.getByTestId("time-of-day-server-time-gameClock").fill("18:00");
    await page.getByTestId("time-of-day-server-time-submit").tap();
    await expect.poll(async () => (await readAfterNextFrames(page)).timeOfDay.snapshot?.clock.hourSource).toBe("server-time");
    await expect(page.getByTestId("time-of-day-clock")).toContainText("18:0");
    await page.screenshot({ path: "test-results/world-day-night-sky-phone.png" });
    await expectNoHorizontalScrollOnPortraitPhone(page);
    expect(errors).toEqual([]);
  });
});

test.describe("phone celestial billboards", () => {
  test.use(landscapePhone);
  test("draws the Default_Moon at A 255 at hour 0 at 932 x 430 landscape with touch and has no horizontal scroll in portrait", async ({ page, hasTouch, isMobile }) => {
    test.skip(captureStoreTileRecord(rm1ReferencePawn20_21.tileId) === null, captureStoreTileRequirement(rm1ReferencePawn20_21.tileId));
    test.setTimeout(360_000);
    expect({ hasTouch, isMobile }).toEqual({ hasTouch: true, isMobile: true });
    const errors = collectBrowserErrors(page);
    await openCaptureStoreTile(page, rm1ReferencePawn20_21.tileId);
    await expectCelestialBillboards(page);
    await readCelestialAt(page, 0);
    await page.screenshot({ path: "test-results/world-day-night-sky-celestial-phone.png" });
    await expectNoHorizontalScrollOnPortraitPhone(page);
    expect(errors).toEqual([]);
  });
});
