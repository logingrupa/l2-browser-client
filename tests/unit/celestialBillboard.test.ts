import { describe, expect, it } from "vitest";
import {
  CELESTIAL_BILLBOARD_LAYOUT, celestialBillboard, type CelestialBillboard, type CelestialBillboardEnvironment, type CelestialBillboardInput,
  type CelestialCameraAxes,
} from "../../src/environment/model/celestialBillboard";
import type { DayPart, NativeEnvironmentBlend } from "../../src/environment/model/nativeEnvironmentManager";
import { float32NormalizeVector, float32SafeNormal, type Vector3 } from "../../src/shared/math/vector3";
import {
  celestialBodyOfActor, readCelestialBillboardsDb30Fixtures, type CelestialBillboardFixture, type CelestialGateReplay,
} from "../support/celestialBillboardsDb30Fixtures";
import { readDayNightLoadedTables } from "../support/dayNightFixtures";
import { readEnvColorGettersDb31Fixtures } from "../support/envColorGettersDb31Fixtures";
import { float32Hex } from "../support/movableSunFixtures";

type NumberTriple = readonly [number, number, number];

const billboards = readCelestialBillboardsDb30Fixtures();
const tables = readDayNightLoadedTables();
const { actorInputs } = billboards;
const vertexStride = 24;

function vectorOf([x, y, z]: NumberTriple): Vector3 {
  return { x, y, z };
}

function settledBlend(environmentType: number): NativeEnvironmentBlend {
  return { oldType: environmentType, targetType: environmentType, weight: 1, oldWeight: 0, transitionPeak: 0 };
}

function argbText(argb: number): string {
  return `0x${argb.toString(16).padStart(8, "0")}`;
}

function billboardInput(body: "sun" | "moon", hour: number, dayPart: DayPart, persistentPair: readonly [number, number], actorEnvironmentType: number,
  center: NumberTriple, drawScale: number, transitionHours: readonly [number, number] = [0, 0]): CelestialBillboardInput {
  const environment: CelestialBillboardEnvironment = { managerHour: hour, dayPart, persistentOldType: persistentPair[0], persistentTargetType: persistentPair[1],
    transitionStart: transitionHours[0], transitionEnd: transitionHours[1] };
  const actor = { actorLocation: vectorOf(center), drawScale, drawScale3D: vectorOf(actorInputs.drawScale3D), sizingTextureUSize: actorInputs.sizingTextureUSize,
    hidden: false };
  return body === "sun" ? { body, actor, environment, tables, blend: settledBlend(persistentPair[1]) }
    : { body, actor: { ...actor, environmentType: actorEnvironmentType }, environment };
}

function fixtureInput(fixture: CelestialBillboardFixture): CelestialBillboardInput {
  return billboardInput(celestialBodyOfActor(fixture.actor), fixture.hour, fixture.dayPart, fixture.envTypesAt1e4_1e5, fixture.actorEnvType, fixture.actorCenter,
    fixture.tickDrawScale, fixture.transitionHours);
}

function fixtureAxes({ camera }: CelestialBillboardFixture): CelestialCameraAxes {
  return { sceneRight: vectorOf(camera.axis1a0), sceneUp: vectorOf(camera.axis1ac) };
}

function submitted(input: CelestialBillboardInput, axes: CelestialCameraAxes): CelestialBillboard {
  const billboard = celestialBillboard(input, axes);
  if (billboard === null) throw new Error(`The ${input.body} billboard is not submitted at hour ${input.environment.managerHour}.`);
  return billboard;
}

function direct3dStreamHex(billboard: CelestialBillboard): string {
  const view = new DataView(new ArrayBuffer(vertexStride * billboard.corners.length));
  billboard.corners.forEach((corner, index) => {
    const offset = index * vertexStride;
    const [u, v] = CELESTIAL_BILLBOARD_LAYOUT.textureCoordinates[index]!;
    [corner.x, corner.y, corner.z].forEach((value, axis) => view.setFloat32(offset + axis * 4, value, true));
    view.setUint32(offset + 12, billboard.diffuseArgb, true);
    view.setFloat32(offset + 16, u, true);
    view.setFloat32(offset + 20, v, true);
  });
  return Buffer.from(view.buffer).toString("hex");
}

const axisAlignedAxes: CelestialCameraAxes = { sceneRight: { x: 1, y: 0, z: 0 }, sceneUp: { x: 0, y: 1, z: 0 } };

describe("celestial billboard drawers 0x10656c50 and 0x10656160 against the 8 DB-30 fixtures", () => {
  it.each(billboards.fixtures.map(fixture => [fixture.actor, fixture.hour, fixture] as const))("%s at hour %s submits the native quad word for word", (_actor, _hour, fixture) => {
    const billboard = submitted(fixtureInput(fixture), fixtureAxes(fixture));
    expect(billboard.corners.map(corner => float32Hex([corner.x, corner.y, corner.z]))).toEqual(fixture.vertices.map(vertex => float32Hex(vertex.xyz)));
    expect(CELESTIAL_BILLBOARD_LAYOUT.textureCoordinates).toEqual(fixture.vertices.map(vertex => vertex.uv));
    expect(fixture.vertices.map(() => argbText(billboard.diffuseArgb))).toEqual(fixture.vertices.map(vertex => vertex.diffuseARGB));
    expect(billboard.colourModifierArgb === null ? null : argbText(billboard.colourModifierArgb)).toBe(fixture.modifierARGB);
    expect(direct3dStreamHex(billboard)).toBe(fixture.stream96Hex);
  });

  it("draws the fan 0,1,2 then 0,2,3", () => {
    expect(CELESTIAL_BILLBOARD_LAYOUT.fanIndices).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it.each(readEnvColorGettersDb31Fixtures().billboardCheck.map(check => [check.hour, check] as const))(
    "gives the DB-31 GetSunColor billboard ARGB at hour %s", (hour, check) => {
      const fixture = billboards.fixtures.find(candidate => celestialBodyOfActor(candidate.actor) === "sun" && candidate.hour === hour);
      if (fixture === undefined) throw new Error(`No DB-30 sun fixture at hour ${hour}.`);
      expect(argbText(submitted(fixtureInput(fixture), fixtureAxes(fixture)).diffuseArgb)).toBe(check.colorArgb);
    });
});

describe("billboard gates against the 11 DB-30 gate replays", () => {
  const replayDayPart = (hour: number): DayPart => hour < 6 || hour >= 24 ? 3 : hour < 8 ? 0 : hour < 22 ? 1 : 2;
  const replayInput = (replay: CelestialGateReplay) => billboardInput(replay.billboard, replay.hour, replayDayPart(replay.hour), replay.oldTarget,
    replay.actorType, billboards.sharedSkyZone.location, 1);
  const skinnedReplays = billboards.gateReplays.filter(replay => replay.skinCount > 0);

  it.each(skinnedReplays.map(replay => [replay.billboard, replay.hour, replay.actorType, replay] as const))(
    "%s at hour %s with actor type %s matches the native submit decision", (_billboard, _hour, _type, replay) => {
      expect(celestialBillboard(replayInput(replay), axisAlignedAxes) !== null).toBe(replay.submitted);
    });

  it("leaves the empty-skin replays to the staged actor parser, since every one is refused and no skinned refusal depends on the skin", () => {
    const emptySkinReplays = billboards.gateReplays.filter(replay => replay.skinCount === 0);
    expect([skinnedReplays.length, emptySkinReplays.length]).toEqual([9, 2]);
    expect(emptySkinReplays.every(replay => !replay.submitted)).toBe(true);
  });

  it("refuses a hidden actor", () => {
    const input = billboardInput("moon", 0, 3, [0, 0], 0, billboards.sharedSkyZone.location, 1);
    expect(celestialBillboard({ ...input, actor: { ...input.actor, hidden: true } } as CelestialBillboardInput, axisAlignedAxes)).toBeNull();
  });
});

describe("moon fade alpha 0x10656292 without a clamp", () => {
  const alphaAt = (hour: number, actorType: number, transitionHours: readonly [number, number]) =>
    submitted(billboardInput("moon", hour, 3, [0, 1], actorType, billboards.sharedSkyZone.location, 1, transitionHours), axisAlignedAxes).diffuseArgb >>> 24;

  it("wraps the low byte above p = 1", () => {
    expect(alphaAt(6, 1, [1, 5])).toBe(Math.trunc(1.25 * 255) & 0xff);
    expect(alphaAt(6, 0, [1, 5])).toBe(Math.trunc(-0.25 * 255) & 0xff);
  });

  it("wraps the low byte below p = 0 and adds hoursPerDay only to a negative numerator", () => {
    expect(alphaAt(6, 1, [5, 1])).toBe(Math.trunc(-0.25 * 255) & 0xff);
    expect(alphaAt(0.5, 1, [22, 2])).toBe(Math.trunc(Math.fround(2.5 / -20) * 255) & 0xff);
  });
});

describe("billboard half axes on an oblique camera", () => {
  const obliqueRight = { x: Math.fround(1.462), y: Math.fround(0.234), z: 0.5 };
  const obliqueAxes: CelestialCameraAxes = { sceneRight: obliqueRight, sceneUp: { x: 0, y: 0, z: 1 } };

  it("normalizes the scene right axis with SafeNormal 0x1014e070, not Normalize 0x1010cb20", () => {
    const safe = float32SafeNormal(obliqueRight), normalized = float32NormalizeVector(obliqueRight);
    expect(safe).not.toEqual(normalized);
    const corners = submitted(billboardInput("moon", 0, 3, [0, 0], 0, [0, 0, 0], 1), obliqueAxes).corners;
    const halfUSize = actorInputs.sizingTextureUSize / 2;
    expect(corners[1]!.x).toBe(Math.fround(halfUSize * safe.x));
    expect(corners[1]!.x).not.toBe(Math.fround(halfUSize * normalized.x));
  });
});
