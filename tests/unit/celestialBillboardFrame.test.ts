import { describe, expect, it } from "vitest";
import type { CelestialActorTickResult } from "../../src/environment/model/celestialActorTick";
import type { NativeEnvironmentBlend } from "../../src/environment/model/nativeEnvironmentManager";
import type { Vector3 } from "../../src/shared/math/vector3";
import { nativeSceneMatrices, type ViewPose } from "../../src/scene/world/bspVisibility/core/nativeViewFrustum";
import { celestialBillboardFrame, celestialCameraAxesOfScene, type CelestialBillboardFrameInput } from "../../src/scene/world/celestialBillboardFrame";
import type { NativeCelestialActor } from "../../src/scene/world/nativeCelestialActors";
import { celestialBodyOfActor, readCelestialBillboardsDb30Fixtures, type CelestialBillboardFixture } from "../support/celestialBillboardsDb30Fixtures";
import { readDayNightLoadedTables } from "../support/dayNightFixtures";
import { float32Hex } from "../support/movableSunFixtures";

type NumberTriple = readonly [number, number, number];

const billboards = readCelestialBillboardsDb30Fixtures();
const tables = readDayNightLoadedTables();
const { actorInputs } = billboards;
const nearClip = 1, farClip = 65536;
const fixtureLeaf = 7;

function vectorOf([x, y, z]: NumberTriple): Vector3 {
  return { x, y, z };
}

function components({ x, y, z }: Vector3): NumberTriple {
  return [x, y, z];
}

function pose(forward: Vector3, up: Vector3): ViewPose {
  return { position: vectorOf(billboards.sharedSkyZone.location), forward, up, horizontalFieldOfView: Math.PI / 2, viewportWidth: 800, viewportHeight: 600 };
}

function cameraAxesOf({ camera: { axis1a0: [rightX, rightY, rightZ], axis1ac: [upX, upY, upZ] } }: CelestialBillboardFixture) {
  const forward = { x: rightY * upZ - rightZ * upY, y: rightZ * upX - rightX * upZ, z: rightX * upY - rightY * upX };
  return celestialCameraAxesOfScene(nativeSceneMatrices(pose(forward, { x: upX, y: upY, z: upZ }), nearClip, farClip));
}

function fixtureActor(fixture: CelestialBillboardFixture, overrides: Partial<NativeCelestialActor> = {}): NativeCelestialActor {
  const body = celestialBodyOfActor(fixture.actor);
  return { object: fixture.actor, body, levelActorIndex: 3, drawnSkin: fixture.skin, radius: fixture.radius,
    scaleProperty: body === "sun" ? actorInputs.sunScale : actorInputs.moonScale, environmentType: body === "moon" ? fixture.actorEnvType : null,
    drawScale3D: vectorOf(fixture.drawScale3D), sizingTextureUSize: actorInputs.sizingTextureUSize, hidden: false, ...overrides };
}

function fixtureTick(fixture: CelestialBillboardFixture, drawScale: CelestialActorTickResult["drawScale"] = { status: "resolved", value: fixture.tickDrawScale }):
  CelestialActorTickResult {
  return { actorLocation: vectorOf(fixture.actorCenter), rotation: { pitch: 0, yaw: 0, roll: 0 }, managerDirection: { x: 0, y: 0, z: 0 }, drawScale };
}

function fixtureBlend({ activeEnvironmentTypes: [oldType, targetType] }: CelestialBillboardFixture): NativeEnvironmentBlend {
  return { oldType, targetType, weight: 1, oldWeight: 0, transitionPeak: 0 };
}

function frameInput(fixture: CelestialBillboardFixture, actors: readonly NativeCelestialActor[], ticks: readonly CelestialActorTickResult[],
  leafOfPoint: (point: Vector3) => number = () => fixtureLeaf, admittedLeaves: readonly number[] = [fixtureLeaf]): CelestialBillboardFrameInput {
  const [persistentOldType, persistentTargetType] = fixture.envTypesAt1e4_1e5, [transitionStart, transitionEnd] = fixture.transitionHours;
  return { actors, ticks, environment: { managerHour: fixture.hour, dayPart: fixture.dayPart, persistentOldType, persistentTargetType, transitionStart, transitionEnd },
    tables, blend: fixtureBlend(fixture), axes: cameraAxesOf(fixture), admittedLeaves: Int32Array.from(admittedLeaves), actorSlotRunIndex: 4, leafOfPoint };
}

describe("nativeSceneMatrices camera rows as the DB-30 scene +0x1a0 and +0x1ac axes", () => {
  it.each(billboards.fixtures.map(fixture => [fixture.actor, fixture.hour, fixture] as const))(
    "reads the %s hour %s camera basis axis1a0 and axis1ac back from a pose looking along their cross product", (_actor, _hour, fixture) => {
      const axes = cameraAxesOf(fixture);
      expect(float32Hex(components(axes.sceneRight))).toEqual(float32Hex(fixture.camera.axis1a0));
      expect(float32Hex(components(axes.sceneUp))).toEqual(float32Hex(fixture.camera.axis1ac));
    });

  it("puts the UV (0, 0) corner L - R - U at the screen top left for an oblique camera", () => {
    const forward = { x: 0.48, y: 0.64, z: 0.6 }, up = { x: -0.36, y: -0.48, z: 0.8 };
    const matrices = nativeSceneMatrices(pose(forward, up), nearClip, farClip), axes = celestialCameraAxesOfScene(matrices);
    const dot = (left: Vector3, right: Vector3) => left.x * right.x + left.y * right.y + left.z * right.z;
    expect(Math.abs(dot(axes.sceneRight, forward))).toBeLessThan(1e-6);
    expect(Math.abs(dot(axes.sceneUp, forward))).toBeLessThan(1e-6);
    const origin = vectorOf(billboards.sharedSkyZone.location), centre = { x: origin.x + forward.x * 1000, y: origin.y + forward.y * 1000, z: origin.z + forward.z * 1000 };
    const fixture = billboards.fixtures.find(entry => entry.actor === "skylevel.NMoon0" && entry.hour === 0)!;
    const tick = { ...fixtureTick(fixture), actorLocation: centre };
    const [reading] = celestialBillboardFrame({ ...frameInput(fixture, [fixtureActor(fixture)], [tick]), axes });
    const m = matrices.worldToScreen;
    const screen = ({ x, y, z }: Vector3) => {
      const clip = [0, 1, 3].map(column => x * m[column]! + y * m[4 + column]! + z * m[8 + column]! + m[12 + column]!);
      return [clip[0]! / clip[2]!, clip[1]! / clip[2]!] as const;
    };
    const [centreX, centreY] = screen(centre), [cornerX, cornerY] = screen(reading!.billboard!.corners[0]);
    expect(cornerX).toBeLessThan(centreX);
    expect(cornerY).toBeGreaterThan(centreY);
  });
});

describe("celestial billboard frame against the DB-30 fixtures", () => {
  it.each(billboards.fixtures.map(fixture => [fixture.actor, fixture.hour, fixture] as const))(
    "%s at hour %s gives the DB-30 vertices and colours through the scene camera rows", (_actor, _hour, fixture) => {
      const [reading] = celestialBillboardFrame(frameInput(fixture, [fixtureActor(fixture)], [fixtureTick(fixture)]));
      expect(reading!.gate).toBe("drawn");
      expect(reading!.queueRank).toBe(4);
      expect(reading!.billboard!.corners.map(corner => float32Hex(components(corner)))).toEqual(fixture.vertices.map(vertex => float32Hex(vertex.xyz)));
      expect(`0x${reading!.billboard!.diffuseArgb.toString(16).padStart(8, "0")}`).toBe(fixture.vertices[0]!.diffuseARGB);
    });

  it("ranks drawn billboards after the unsorted runs in admitted leaf order, then level actor order within a leaf", () => {
    const fixture = billboards.fixtures.find(entry => entry.actor === "skylevel.NMoon4" && entry.hour === 23)!;
    const roster = [fixtureActor(fixture, { object: "skylevel.NMoon4", levelActorIndex: 4 }), fixtureActor(fixture, { object: "skylevel.NMoon1", levelActorIndex: 6 }),
      fixtureActor(fixture, { object: "skylevel.NMoon2", levelActorIndex: 7 }), fixtureActor(fixture, { object: "skylevel.NMoon3", levelActorIndex: 9 })];
    const leafOfActor = [12, 5, 5, 5], ticks = roster.map((_, index) => ({ ...fixtureTick(fixture), actorLocation: { x: index, y: 0, z: 0 } }));
    const readings = celestialBillboardFrame(frameInput(fixture, roster, ticks, point => leafOfActor[point.x]!, [5, 12]));
    expect(readings.map(reading => [reading.actor.object, reading.queueRank])).toEqual([["skylevel.NMoon4", 7], ["skylevel.NMoon1", 4], ["skylevel.NMoon2", 5],
      ["skylevel.NMoon3", 6]]);
  });

  it("names the hidden, leaf, DrawScale and hour gates and ranks none of them", () => {
    const night = billboards.fixtures.find(entry => entry.actor === "skylevel.NMoon0" && entry.hour === 0)!;
    const noon = billboards.fixtures.find(entry => entry.actor === "skylevel.NSun0" && entry.hour === 12)!;
    const [hidden, unadmitted, unresolved] = celestialBillboardFrame(gatedFrameInput(night));
    expect([hidden!.gate, unadmitted!.gate, unresolved!.gate]).toEqual(["hidden", "leaf-not-admitted", "draw-scale-unresolved"]);
    expect(unresolved!.reasons).toEqual(["time-scale-read-past-table"]);
    const moonAtNoon = { ...night, hour: 12, dayPart: 1 as const };
    const [gated] = celestialBillboardFrame(frameInput(moonAtNoon, [fixtureActor(night)], [fixtureTick(night)]));
    expect(gated!.gate).toBe("hour-or-environment-type");
    expect([hidden, unadmitted, unresolved, gated].map(reading => reading!.queueRank)).toEqual([null, null, null, null]);
    expect(celestialBillboardFrame(frameInput(noon, [fixtureActor(noon)], [fixtureTick(noon)]))[0]!.billboard!.sunColourSampleHour).toBe(12);
  });
});

function gatedFrameInput(fixture: CelestialBillboardFixture): CelestialBillboardFrameInput {
  const readPastTable = { status: "unresolved", reason: "time-scale-read-past-table" } as const;
  const actors = [fixtureActor(fixture, { hidden: true }), fixtureActor(fixture), fixtureActor(fixture)];
  const ticks = [fixtureTick(fixture), { ...fixtureTick(fixture), actorLocation: { x: 1, y: 0, z: 0 } }, fixtureTick(fixture, readPastTable)];
  return frameInput(fixture, actors, ticks, point => (point.x === 1 ? fixtureLeaf + 1 : fixtureLeaf));
}
