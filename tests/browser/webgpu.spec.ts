import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { localPlayerAndServedTargetEntityCount, nativeSandboxStaged, sandboxStartRoute } from "./nativeSandboxRoute";
import { sandboxStartTileId } from "../../src/scene/world/selectedNativeTile";
import { readServedBytes, readServedStartTile, readServedStartTileTerrainMaterials } from "./support/servedSandboxRecords";
import { expectTerrainLayersDrawnFromServedListing, readStartTileTerrainLayers } from "./support/startTileTerrainLayers";
import { nativeFlameSourceMesh } from "../../src/scene/world/nativeFlameGraphContract";
import { framedTileFlamePlacementId, servedFlameCountsForResidency, servedTileFlameCounts } from "./support/servedTileFlameScope";
import { waitForFullStartTileResidency } from "./support/startTileFullResidency";

interface WebGPUProbe {
  contexts: string[]; deviceRequests: number; devices: number; submissions: number; errors: string[];
  adapters: { vendor: string; architecture: string; device: string; description: string; fallback: boolean }[];
}

declare global {
  interface Window {
    __webgpuProbe?: WebGPUProbe;
    __webgpuProbeDevice?: GPUDevice;
    __rejectedWebGPUDeviceRequests?: number;
  }
}

async function observeGraphics(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: WebGPUProbe = window.__webgpuProbe = { contexts: [], deviceRequests: 0, devices: 0, submissions: 0, errors: [], adapters: [] };
    const getContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value: function (this: HTMLCanvasElement, kind: string, ...options: unknown[]) {
        if (this.id === "canvas") probe.contexts.push(kind);
        return Reflect.apply(getContext, this, [kind, ...options]);
      },
    });
    if (typeof GPUAdapter === "undefined") return;
    const requestDevice = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (descriptor) {
      probe.deviceRequests++;
      const device = await requestDevice.call(this, descriptor);
      probe.devices++;
      const info = this.info;
      probe.adapters.push({ vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description,
        fallback: Boolean("isFallbackAdapter" in info && info.isFallbackAdapter) });
      window.__webgpuProbeDevice = device;
      device.addEventListener("uncapturederror", event => probe.errors.push(event.error.message));
      return device;
    };
    const submit = GPUQueue.prototype.submit;
    GPUQueue.prototype.submit = function (commands) {
      probe.submissions++;
      submit.call(this, commands);
    };
  });
}

async function graphicsSnapshot(page: Page) {
  return page.evaluate(async () => {
    await window.__webgpuProbeDevice?.queue.onSubmittedWorkDone();
    const canvas = document.querySelector<HTMLCanvasElement>("#canvas");
    return { ...window.__webgpuProbe!, engine: canvas?.dataset.engine,
      context: canvas?.dataset.engine === "WebGPU" && Boolean(canvas.getContext("webgpu")),
      readyFrame: Number(canvas?.dataset.readyFrame ?? 0) };
  });
}

function assertWebGPU(graphics: Awaited<ReturnType<typeof graphicsSnapshot>>) {
  expect(graphics.engine).toBe("WebGPU");
  expect(graphics.devices).toBeGreaterThan(0);
  expect(graphics.adapters).toHaveLength(graphics.devices);
  expect(graphics.context).toBe(true);
  expect(graphics.contexts).toContain("webgpu");
  expect(graphics.contexts.some(kind => /webgl/i.test(kind))).toBe(false);
  expect(graphics.readyFrame).toBeGreaterThan(0);
  expect(graphics.submissions).toBeGreaterThan(2);
  expect(graphics.errors).toEqual([]);
}

test.afterEach(async ({ page }, testInfo) => {
  const diagnostics = await page.evaluate(() => {
    const state = window.__nativeSlice?.snapshot(), world = state?.world;
    return { url: location.href, graphics: window.__webgpuProbe, engine: document.getElementById("canvas")?.dataset.engine,
      readyFrame: document.getElementById("canvas")?.dataset.readyFrame, worldState: document.body.dataset.worldState,
      loadingError: document.getElementById("loading-error")?.textContent,
      native: state ? { nativeTerrain: state.nativeTerrain, worldFailure: state.worldFailure,
        world: world ? { manifestSha256: world.manifestSha256, disposed: world.disposed, modelCount: world.modelCount,
          placementCount: world.placementCount, terrainTriangles: world.terrainTriangles,
          terrainLayers: world.lighting !== undefined && "terrainLayers" in world.lighting ? world.lighting.terrainLayers : world.lighting?.gap ?? null,
          texturesReady: world.texturesReady, materialFailure: world.materialFailure } : null,
        actors: state.entities.map(actor => ({ id: actor.id, hasNativeModel: actor.hasNativeModel, meshCount: actor.meshCount,
          activeClip: actor.playback?.activeClip })),
        flames: state.nativeFlames, flameFailure: state.flameFailure, materialOverrideFailure: state.materialOverride?.failure } : null };
  }).catch(error => ({ captureError: String(error) }));
  await testInfo.attach("webgpu-diagnostics", { body: JSON.stringify(diagnostics, null, 2), contentType: "application/json" });
});

test("WebGPU device loss after entry reports failure without reviving a disposed world", async ({ page }) => {
  test.skip(!nativeSandboxStaged, "Requires the locally staged native catalog.");
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await observeGraphics(page);
  await page.goto(sandboxStartRoute, { waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).toHaveAttribute("data-world-state", "ready", { timeout: 180_000 });
  assertWebGPU(await graphicsSnapshot(page));
  await page.evaluate(() => window.__webgpuProbeDevice!.destroy());
  await expect(page.getByRole("alert")).toContainText(/WebGPU graphics connection/i);
  await expect(page.getByRole("button", { name: "Reload and retry" })).toBeVisible();
  await expect(page.locator("#canvas")).toBeHidden();
  await expect(page.locator("body")).toHaveAttribute("data-world-state", "loading");
  await expect.poll(() => page.evaluate(() => window.__nativeSlice === undefined)).toBe(true);
  expect(await page.evaluate(() => window.__webgpuProbe!)).toMatchObject({ deviceRequests: 1, devices: 1 });
  expect(errors).toEqual([]);
});

async function openWebGPUSourceWorld(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await observeGraphics(page);
  await page.goto(sandboxStartRoute, { waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).toHaveAttribute("data-world-state", "ready", { timeout: 180_000 });
  await expect(page.locator("#canvas")).toHaveAttribute("data-engine", "WebGPU");
  await expect(page.locator("#canvas")).toBeVisible();
  await expect(page.locator("#loading")).toHaveCount(0);
  await expect(page.getByTestId("entity-count")).toHaveText(localPlayerAndServedTargetEntityCount);
  return errors;
}

test("renders native terrain and actors on WebGPU in the source world", async ({ page }) => {
  test.skip(!nativeSandboxStaged, "Requires the locally staged native catalog.");
  test.setTimeout(240_000);
  const startTile = readServedStartTile();
  expect(createHash("sha256").update(readServedBytes(startTile.manifest)).digest("hex")).toBe(startTile.manifestSha256);
  const errors = await openWebGPUSourceWorld(page);
  await waitForFullStartTileResidency(page, startTile);
  const initial = await page.evaluate(() => window.__nativeSlice!.snapshot());
  expect(initial.nativeTerrain).toBe("source-section-loaded");
  expect(initial.worldFailure).toBeNull();
  expect(initial.world).toMatchObject({ manifestSha256: startTile.manifestSha256, disposed: false, modelCount: startTile.modelCount,
    placementCount: startTile.placements.length, texturesReady: true, finiteBounds: true, materialFailure: null });
  expectTerrainLayersDrawnFromServedListing(await readStartTileTerrainLayers(page), readServedStartTileTerrainMaterials(startTile));
  expect(initial.world!.terrainTriangles).toBeGreaterThan(0);
  expect(initial.entities).toHaveLength(2);
  for (const actor of initial.entities) {
    expect(actor.hasNativeModel).toBe(true);
    expect(actor.meshCount).toBeGreaterThan(0);
    expect(actor.skeletons.some(skeleton => skeleton.bones > 0)).toBe(true);
    expect(actor.playback?.activeClip).toBeTruthy();
  }
  expect(initial.materialOverride?.failure).toBeNull();
  assertWebGPU(await graphicsSnapshot(page));
  expect(errors).toEqual([]);
});

test("renders native flame shaders on WebGPU in the source world", async ({ page }) => {
  test.skip(!nativeSandboxStaged, "Requires the locally staged native catalog.");
  test.setTimeout(240_000);
  const startTile = readServedStartTile();
  const expectedFlames = servedTileFlameCounts(startTile);
  expect(expectedFlames.placementCount).toBeGreaterThan(0);
  expect(startTile.placements.find(placement => placement.id === framedTileFlamePlacementId)?.sourceMesh).toBe(nativeFlameSourceMesh);
  const errors = await openWebGPUSourceWorld(page);
  await waitForFullStartTileResidency(page, startTile);
  let settled: { readonly initial: ReturnType<NonNullable<Window["__nativeSlice"]>["snapshot"]>; readonly residencyFlames: ReturnType<typeof servedFlameCountsForResidency> } | null = null;
  await expect.poll(async () => {
    const snapshot = await page.evaluate(() => window.__nativeSlice!.snapshot());
    const residency = snapshot.world?.residency;
    if (residency === undefined) return "residency-absent";
    const flames = snapshot.nativeFlames;
    if (flames?.status !== "ready") return `status:${flames?.status ?? "absent"}`;
    if (flames.pendingTileCheckCount !== 0) return `pending-tile-checks:${flames.pendingTileCheckCount}`;
    if (flames.placements.some(entry => entry.status === "pending")) return "pending-placements";
    const activeIds = new Set(flames.placements.filter(entry => entry.status === "active").map(entry => entry.placementId));
    if (!expectedFlames.placementIds.every(id => activeIds.has(id))) return "missing-start-tile-flames";
    const admittedTileIds = [sandboxStartTileId, ...residency.levelSet.attachedTileIds];
    const residencyFlames = servedFlameCountsForResidency(admittedTileIds, residency.loadedCellIds);
    const countsMatch = flames.placementCounts.declared === residencyFlames.declaredCount
      && flames.placementCounts.eligible === residencyFlames.residentCount
      && flames.placementCounts.active === residencyFlames.residentCount
      && flames.placementCounts.skipped === 0 && flames.placementCounts.released === 0
      && flames.materials?.bindingCounts.requested === residencyFlames.residentBindingCount
      && flames.materials?.bindingCounts.active === residencyFlames.residentBindingCount;
    if (!countsMatch) return `counts:${flames.placementCounts.active}/${residencyFlames.residentCount}`;
    settled = { initial: snapshot, residencyFlames };
    return "settled";
  }, { timeout: 60_000 }).toBe("settled");
  const { initial, residencyFlames } = settled!;
  expect(initial.flameFailure).toBeNull();
  expect(initial.nativeFlames).toMatchObject({ status: "ready", failure: null, disposed: false,
    placementCounts: { declared: residencyFlames.declaredCount, eligible: residencyFlames.residentCount, active: residencyFlames.residentCount,
      skipped: 0, released: 0 },
    materials: { disposed: false, errors: [], bindingCounts: { requested: residencyFlames.residentBindingCount,
      active: residencyFlames.residentBindingCount, skipped: 0, released: 0 } } });
  assertWebGPU(await graphicsSnapshot(page));

  const submissions = await page.evaluate(placementId => {
    const runtime = window.__nativeSlice!;
    if (!runtime.frameFlame || !runtime.setFlameReplay) throw new Error("Native flame rendering controls are missing.");
    runtime.dispatch({ type: "set-paused", isPaused: true });
    runtime.setFlameReplay({ textureSeconds: .21, fadeSeconds: .8 });
    runtime.frameFlame(placementId);
    return window.__webgpuProbe!.submissions;
  }, framedTileFlamePlacementId);
  await expect.poll(() => page.evaluate(() => window.__webgpuProbe!.submissions), { timeout: 30_000 }).toBeGreaterThan(submissions + 2);
  const final = await page.evaluate(() => window.__nativeSlice!.snapshot());
  expect(final.flameFailure).toBeNull();
  expect(final.nativeFlames?.materials?.errors).toEqual([]);
  expect(final.nativeFlames?.materials?.current.frameIndex).toBe(6);
  assertWebGPU(await graphicsSnapshot(page));
  expect(errors).toEqual([]);
});

for (const failure of ["unavailable", "device request rejected"] as const) {
  test(`WebGPU ${failure} shows an actionable startup error without loading the world or falling back`, async ({ page }) => {
    const pageErrors: string[] = [], worldRequests: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/l2/")) worldRequests.push(request.url());
    });
    await observeGraphics(page);
    await page.addInitScript(failure => {
      if (failure === "unavailable") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      else {
        window.__rejectedWebGPUDeviceRequests = 0;
        GPUAdapter.prototype.requestDevice = async () => {
          window.__rejectedWebGPUDeviceRequests!++;
          throw new Error("Injected WebGPU device request failure");
        };
      }
    }, failure);
    await page.goto(sandboxStartRoute, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("alert")).toContainText(/WebGPU/i, { timeout: 30_000 });
    if (failure === "device request rejected") {
      expect(await page.evaluate(() => window.__rejectedWebGPUDeviceRequests), "The actual requestDevice boundary must be reached; an unavailable adapter is a different failure.").toBe(1);
      await expect(page.getByRole("alert")).toContainText(/initialized/i);
    }
    await expect(page.getByRole("button", { name: "Reload and retry" })).toBeVisible();
    await expect(page.locator("#canvas")).toBeHidden();
    expect(await page.evaluate(() => document.getElementById("canvas")!.dataset.engine)).toBeUndefined();
    const graphics = await page.evaluate(() => window.__webgpuProbe!);
    expect(graphics.contexts.some(kind => /webgl/i.test(kind))).toBe(false);
    expect(graphics.devices).toBe(0);
    expect(graphics.submissions).toBe(0);
    expect(worldRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
}
