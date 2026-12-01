import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { headingTowards } from "../../src/scene/world/movement/pawnHeadingTowards";
import { worldYawToSourceHeading } from "../../src/world/sourceFrame";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { comboboxRowByIdentifier } from "./support/devSheetComboboxDriver";
import {
  castPowerStrikeAt, equipServedHandnessOneWeapon, initActorObject, openNativeWorldWithServedWeapon, shotActorObject,
} from "./support/powerStrikeDispatchCast";
import {
  openSandboxTab, sandboxCastNoteTimeout, sandboxWorldReadyTimeout, servedGreaterMusverenEntityId, showSandboxTab, withContext,
} from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const verifiedShotTimeSeconds = 1.08;
const rotationUnitsPerTurn = 65536;
const sourceUnitTolerance = 0.5;
const clampedHeadingToleranceUnits = 1;

type Point = readonly [number, number, number];

interface ShotMoment {
  readonly casterLocation: Point;
  readonly targetLocation: Point;
  readonly targetCollisionRadius: number;
  readonly casterOrientationRadians: number;
}

async function casterOrientationRadians(page: Page): Promise<number> {
  return page.evaluate(() => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")!.orientationRadians);
}

const casterLocationAtInitSpawnKey = "casterLocationAtInitSpawn";
const sandboxPickerPreloadTriggerGap = "skill-effect-preload-trigger-sandbox-picker:no-skill-list-event";

async function effectsPreloadState(page: Page) {
  return page.evaluate(() => {
    const effects = window.__nativeSlice!.snapshot().skillCast?.effects;
    if (effects === undefined || !("lastCast" in effects)) return null;
    return { casts: effects.casts, preparedActorPlaybacks: effects.preparedActorPlaybacks, bundlePreloadFailures: effects.bundlePreloadFailures,
      playbackPreparationFailures: effects.playbackPreparationFailures, preloadTriggerGaps: effects.preloadTriggerGaps };
  });
}

async function preparePowerStrikeFromSandboxCastPicker(page: Page): Promise<void> {
  await page.getByTestId("sandbox-cast-search-input").fill("Power Strike");
  await comboboxRowByIdentifier(page, "sandbox-cast-search", "skill:3:1").click();
  await expect.poll(() => effectsPreloadState(page), { timeout: sandboxCastNoteTimeout }).toEqual({ casts: 0,
    preparedActorPlaybacks: [shotActorObject, initActorObject].sort(), bundlePreloadFailures: [], playbackPreparationFailures: [],
    preloadTriggerGaps: [sandboxPickerPreloadTriggerGap] });
}

async function playbackLoadsOfLatestCast(page: Page) {
  return page.evaluate(() => {
    const effects = window.__nativeSlice!.snapshot().skillCast?.effects;
    const actors = effects && "lastCast" in effects ? effects.lastCast?.actors ?? [] : [];
    return actors.map(actor => [actor.actorObject, actor.playbackLoad]);
  });
}

async function recordCasterLocationOnInitSpawnFrame(page: Page, initActor: string): Promise<void> {
  await page.evaluate(({ initActor, key }) => {
    const store = window as unknown as Record<string, unknown>;
    delete store[key];
    const readEachFrame = () => {
      const snapshot = window.__nativeSlice!.snapshot(), effects = snapshot.skillCast?.effects;
      const spawned = effects && "lastCast" in effects ? effects.lastCast?.actors.some(actor => actor.actorObject === initActor) : false;
      const caster = (snapshot.movement?.presenter.pawns ?? []).find(pawn => pawn.entityId === "local-player");
      if (!spawned || caster === undefined) { requestAnimationFrame(readEachFrame); return; }
      store[key] = [caster.location.x, caster.location.y, caster.location.z];
    };
    requestAnimationFrame(readEachFrame);
  }, { initActor, key: casterLocationAtInitSpawnKey });
}

async function casterLocationOnInitSpawnFrame(page: Page): Promise<Point> {
  await expect.poll(() => page.evaluate(key => (window as unknown as Record<string, unknown>)[key] !== undefined, casterLocationAtInitSpawnKey),
    { timeout: sandboxCastNoteTimeout }).toBe(true);
  return page.evaluate(key => (window as unknown as Record<string, Point>)[key]!, casterLocationAtInitSpawnKey);
}

async function shotMomentOfLatestCast(page: Page, shotActor: string, targetId: string): Promise<ShotMoment> {
  return page.evaluate(({ shotActor, targetId }) => new Promise<ShotMoment>(resolve => {
    const readEachFrame = () => {
      const snapshot = window.__nativeSlice!.snapshot(), effects = snapshot.skillCast?.effects;
      const shot = effects && "lastCast" in effects ? effects.lastCast?.actors.find(actor => actor.actorObject === shotActor) : undefined;
      const pawns = snapshot.movement?.presenter.pawns ?? [];
      const caster = pawns.find(pawn => pawn.entityId === "local-player"), target = pawns.find(pawn => pawn.entityId === targetId);
      const casterEntity = snapshot.entities.find(entity => entity.id === "local-player");
      if (shot === undefined || shot.status === "loading" || caster === undefined || target === undefined || casterEntity === undefined) {
        requestAnimationFrame(readEachFrame);
        return;
      }
      resolve({ casterLocation: [caster.location.x, caster.location.y, caster.location.z], targetLocation: [target.location.x, target.location.y, target.location.z],
        targetCollisionRadius: target.collisionRadius, casterOrientationRadians: casterEntity.orientationRadians });
    };
    readEachFrame();
  }), { shotActor, targetId });
}

async function drawnDispatchEffectsOfLatestCast(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const effects = window.__nativeSlice!.snapshot().skillCast?.effects;
    const actors = effects && "lastCast" in effects ? effects.lastCast?.actors ?? [] : [];
    return actors.map(actor => [actor.actorObject, actor.particles.drawnFrames > 0 && actor.particles.peakLiveParticles > 0]);
  }), { timeout: sandboxCastNoteTimeout }).toEqual([[initActorObject, true], [shotActorObject, true]]);
  return page.evaluate(() => {
    const effects = window.__nativeSlice!.snapshot().skillCast!.effects;
    if (!("lastCast" in effects) || effects.lastCast === null) throw new Error("The skill cast effects lost their last cast.");
    return effects.lastCast;
  });
}

function rotationUnitsToRadians(units: number): number {
  return units * 2 * Math.PI / rotationUnitsPerTurn;
}

function wrappedRotationDifference(left: number, right: number): number {
  const difference = ((left - right) % rotationUnitsPerTurn + rotationUnitsPerTurn) % rotationUnitsPerTurn;
  return Math.min(difference, rotationUnitsPerTurn - difference);
}

function expectCasterFacingTarget(orientationBeforeCastRadians: number, moment: ShotMoment) {
  const [casterX, casterY, casterZ] = moment.casterLocation, [targetX, targetY, targetZ] = moment.targetLocation;
  const headingToTarget = headingTowards({ x: casterX, y: casterY, z: casterZ }, { x: targetX, y: targetY, z: targetZ });
  expect(wrappedRotationDifference(worldYawToSourceHeading(orientationBeforeCastRadians), headingToTarget)).toBeGreaterThan(clampedHeadingToleranceUnits);
  expect(wrappedRotationDifference(worldYawToSourceHeading(moment.casterOrientationRadians), headingToTarget)).toBeLessThanOrEqual(clampedHeadingToleranceUnits);
}

function expectShotAtTargetMinusHalfRadius(spawnLocation: Point, rotation: { pitch: number; yaw: number }, moment: ShotMoment) {
  const toTarget = moment.targetLocation.map((component, axis) => component - moment.casterLocation[axis]!);
  const expectedYaw = Math.atan2(toTarget[1]!, toTarget[0]!) * rotationUnitsPerTurn / (2 * Math.PI);
  expect(wrappedRotationDifference(rotation.yaw, expectedYaw)).toBeLessThanOrEqual(2);
  const pitch = rotationUnitsToRadians(rotation.pitch), yaw = rotationUnitsToRadians(rotation.yaw);
  const forward = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)];
  moment.targetLocation.forEach((component, axis) => {
    expect(Math.abs(spawnLocation[axis]! - (component - forward[axis]! * moment.targetCollisionRadius / 2))).toBeLessThan(sourceUnitTolerance);
  });
}

test.describe("Power Strike dispatch effects in the sandbox from the shared native store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "run without NATIVE_STORE_ROOT so /l2 serves the shared store that holds skill 3 level 1");
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  for (const [label, contextOptions, viewportName] of [
    ["1440 x 900", { viewport: desktopViewport }, "1440x900"],
    ["932 x 430 on a landscape touch phone", landscapePhone, "932x430"],
  ] as const) {
    test(`turns the caster to face the Greater Musveren, spawns s_u002_a on its Weapon_R_Bone at stage 1 and p_u004_a at the stage 2 shot Location from prepared playbacks, both drawing particles, at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, contextOptions, async page => {
        const { pageErrors, greaterMusverenEntityId } = await openNativeWorldWithServedWeapon(page);
        await showSandboxTab(page);
        await preparePowerStrikeFromSandboxCastPicker(page);
        await page.getByTestId("dev-sheet-toggle").click();
        await expect(page.getByTestId("dev-sheet-toggle")).toHaveAttribute("aria-expanded", "false");
        const orientationBeforeCastRadians = await casterOrientationRadians(page);
        await recordCasterLocationOnInitSpawnFrame(page, initActorObject);
        await castPowerStrikeAt(page, greaterMusverenEntityId);
        const casterLocationAtInitSpawn = await casterLocationOnInitSpawnFrame(page);
        const moment = await shotMomentOfLatestCast(page, shotActorObject, greaterMusverenEntityId);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-facing-${viewportName}.png`) });
        expectCasterFacingTarget(orientationBeforeCastRadians, moment);
        const lastCast = await drawnDispatchEffectsOfLatestCast(page);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-effects-${viewportName}.png`) });
        expect(lastCast.skill).toBe("3:1");
        const init = lastCast.actors.find(actor => actor.actorObject === initActorObject)!;
        const shot = lastCast.actors.find(actor => actor.actorObject === shotActorObject)!;
        expect(init).toMatchObject({ stage: "init", spawnRotation: null, failure: null, drawScaleAppliedToParticles: false, playbackLoad: "prepared",
          attachBone: { boneName: "Weapon_R_Bone", fixtureBoneName: "Weapon_R_Bone", fixtureBoneIndex: 33, lost: false } });
        expect(init.lifeSpan!.initialSeconds).toBeCloseTo(verifiedShotTimeSeconds, 5);
        init.spawnLocation.forEach((component, axis) => expect(Math.abs(component - casterLocationAtInitSpawn[axis]!)).toBeLessThan(sourceUnitTolerance));
        expect(shot).toMatchObject({ stage: "shot", attachBone: null, lifeSpan: null, failure: null, playbackLoad: "prepared" });
        expectShotAtTargetMinusHalfRadius(shot.spawnLocation, shot.spawnRotation!, moment);
        expect(pageErrors).toEqual([]);
      });
    });
  }

  test("prepares s_u002_a and p_u004_a when the sandbox cast picker selects Power Strike before any cast, and the cast spawns both from them at 1440 x 900",
    async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, { viewport: desktopViewport }, async page => {
        const pageErrors = await openSandboxTab(page);
        await equipServedHandnessOneWeapon(page);
        await preparePowerStrikeFromSandboxCastPicker(page);
        await page.screenshot({ path: resolve(evidenceDirectory, "sandbox-cast-3-1-preloaded-1440x900.png") });
        await castPowerStrikeAt(page, await servedGreaterMusverenEntityId(page));
        await expect.poll(() => playbackLoadsOfLatestCast(page), { timeout: sandboxCastNoteTimeout })
          .toEqual([[initActorObject, "prepared"], [shotActorObject, "prepared"]]);
        expect(pageErrors).toEqual([]);
      });
    });
});
