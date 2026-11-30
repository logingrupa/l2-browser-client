import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { openNativeWorld, sandboxCastNoteTimeout, sandboxWorldReadyTimeout } from "./support/sandboxCastPicker";

const evidenceDirectory = resolve("artifacts/skill-evidence");
const servedHandnessOneWeapon = { slot: "body-part:7", itemId: 7826 } as const;
const greaterMusverenId = "native-musveren";
const initActorObject = "lineageeffect.s_u002_a", shotActorObject = "lineageeffect.p_u004_a";
const verifiedShotTimeSeconds = 1.08;
const rotationUnitsPerTurn = 65536;
const sourceUnitTolerance = 0.5;

type Point = readonly [number, number, number];

interface ShotMoment {
  readonly casterLocation: Point;
  readonly targetLocation: Point;
  readonly targetCollisionRadius: number;
}

async function castPowerStrikeOnGreaterMusveren(page: Page) {
  const pageErrors = await openNativeWorld(page);
  await page.evaluate(weapon => window.__nativeSlice!.dispatch({ type: "equip-item", ...weapon }), servedHandnessOneWeapon);
  expect(await page.evaluate(id => window.__nativeSlice!.snapshot().entities.some(entity => entity.id === id), greaterMusverenId)).toBe(true);
  await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId }), greaterMusverenId);
  return pageErrors;
}

async function shotMomentOfLatestCast(page: Page, shotActor: string, targetId: string): Promise<ShotMoment> {
  return page.evaluate(({ shotActor, targetId }) => new Promise<ShotMoment>(resolve => {
    const readEachFrame = () => {
      const snapshot = window.__nativeSlice!.snapshot(), effects = snapshot.skillCast?.effects;
      const shot = effects && "lastCast" in effects ? effects.lastCast?.actors.find(actor => actor.actorObject === shotActor) : undefined;
      const pawns = snapshot.movement?.presenter.pawns ?? [];
      const caster = pawns.find(pawn => pawn.entityId === "local-player"), target = pawns.find(pawn => pawn.entityId === targetId);
      if (shot === undefined || shot.status === "loading" || caster === undefined || target === undefined) { requestAnimationFrame(readEachFrame); return; }
      resolve({ casterLocation: [caster.location.x, caster.location.y, caster.location.z], targetLocation: [target.location.x, target.location.y, target.location.z],
        targetCollisionRadius: target.collisionRadius });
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

async function withContext(browser: import("@playwright/test").Browser, contextOptions: BrowserContextOptions, check: (page: Page) => Promise<void>) {
  const context = await browser.newContext(contextOptions);
  try { await check(await context.newPage()); } finally { await context.close(); }
}

test.describe("Power Strike dispatch effects in the sandbox from the shared native store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "run without NATIVE_STORE_ROOT so /l2 serves the shared store that holds skill 3 level 1");
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  for (const [label, contextOptions, viewportName] of [
    ["1440 x 900", { viewport: desktopViewport }, "1440x900"],
    ["932 x 430 on a landscape touch phone", landscapePhone, "932x430"],
  ] as const) {
    test(`spawns s_u002_a on the caster Weapon_R_Bone at stage 1 and p_u004_a at the stage 2 shot Location, both drawing particles, at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      await withContext(browser, contextOptions, async page => {
        const pageErrors = await castPowerStrikeOnGreaterMusveren(page);
        const moment = await shotMomentOfLatestCast(page, shotActorObject, greaterMusverenId);
        const lastCast = await drawnDispatchEffectsOfLatestCast(page);
        await page.screenshot({ path: resolve(evidenceDirectory, `sandbox-cast-3-1-effects-${viewportName}.png`) });
        expect(lastCast.skill).toBe("3:1");
        const init = lastCast.actors.find(actor => actor.actorObject === initActorObject)!;
        const shot = lastCast.actors.find(actor => actor.actorObject === shotActorObject)!;
        expect(init).toMatchObject({ stage: "init", spawnRotation: null, failure: null, drawScaleAppliedToParticles: false,
          attachBone: { boneName: "Weapon_R_Bone", fixtureBoneName: "Weapon_R_Bone", fixtureBoneIndex: 33, lost: false } });
        expect(init.lifeSpan!.initialSeconds).toBeCloseTo(verifiedShotTimeSeconds, 5);
        init.spawnLocation.forEach((component, axis) => expect(Math.abs(component - moment.casterLocation[axis]!)).toBeLessThan(sourceUnitTolerance));
        expect(shot).toMatchObject({ stage: "shot", attachBone: null, lifeSpan: null, failure: null });
        expectShotAtTargetMinusHalfRadius(shot.spawnLocation, shot.spawnRotation!, moment);
        expect(pageErrors).toEqual([]);
      });
    });
  }
});
