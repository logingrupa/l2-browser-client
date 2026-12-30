import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { openNativeWorld, servedGreaterMusverenEntityId } from "./sandboxCastPicker";

const framingRadiusPerBoundsHeight = 2.5;

export interface FramedPawn {
  readonly id: string;
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly forwardDirection: readonly number[] | null;
  readonly bounds: { readonly minimum: readonly number[]; readonly maximum: readonly number[] };
}

export async function withNativeWorldPage<T>(browser: Browser, options: BrowserContextOptions, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  try {
    const pageErrors = await openNativeWorld(page);
    const result = await use(page);
    expect(pageErrors).toEqual([]);
    return result;
  } finally {
    await context.close();
  }
}

export async function despawnEntity(page: Page, entityId: string): Promise<void> {
  await page.evaluate(id => window.__nativeSlice!.dispatch({ type: "despawn", entityId: id }), entityId);
  await expect.poll(() => page.evaluate(id => window.__nativeSlice!.snapshot().entities.some(entity => entity.id === id), entityId)).toBe(false);
}

export async function despawnServedGreaterMusveren(page: Page): Promise<void> {
  await despawnEntity(page, await servedGreaterMusverenEntityId(page));
}

export async function framePawn(page: Page, pawn: FramedPawn, alphaFromFrontRadians: number): Promise<void> {
  const forward = pawn.forwardDirection;
  if (forward === null) throw new Error(`${pawn.id} has no forward direction`);
  const { minimum, maximum } = pawn.bounds;
  const target = [0, 1, 2].map(axis => [pawn.position.x, pawn.position.y, pawn.position.z][axis]! + (minimum[axis]! + maximum[axis]!) / 2);
  const alpha = Math.atan2(forward[2]!, forward[0]!) + alphaFromFrontRadians;
  const radius = (maximum[1]! - minimum[1]!) * framingRadiusPerBoundsHeight;
  await page.evaluate(({ target, alpha, radius }) => {
    const slice = window.__nativeSlice!;
    const limits = slice.snapshot().camera;
    if (!limits) throw new Error("The native slice snapshot has no camera.");
    const beta = Math.min(Math.PI / 2, limits.upperBetaLimit ?? Math.PI / 2);
    const clampedRadius = Math.min(Math.max(radius, limits.lowerRadiusLimit ?? radius), limits.upperRadiusLimit ?? radius);
    slice.setCameraPose!({ target, alpha, beta, radius: clampedRadius });
  }, { target, alpha, radius });
}
