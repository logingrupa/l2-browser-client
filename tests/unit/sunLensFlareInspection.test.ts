import { describe, expect, it } from "vitest";
import { nativeSceneMatrices, type NativeSceneMatrices } from "../../src/scene/world/bspVisibility/core/nativeViewFrustum";
import { skyLevelSceneOfPose } from "../../src/scene/world/bspVisibility/core/skyLevelVisibilityFrame";
import { committedBspWalkRules } from "../../src/scene/world/bspVisibility/sharedSkyVisibilityRules";
import {
  inspectSunLensFlarePasses, projectScenePoint, sunLensFlareExclusionVolumesUnportedReason, sunLensFlareTraceUnresolvedCauses, type SunLensFlareInspectionInput,
} from "../../src/scene/world/sunLensFlareInspection";
import { readSunLensFlareDb33Fixtures } from "../support/sunLensFlareDb33Fixtures";

type NumberTriple = readonly [number, number, number];

interface ProjectionFixture {
  readonly id: string;
  readonly sunLocation: NumberTriple;
  readonly projectedSun: readonly [number, number, number, number];
  readonly camera: { readonly origin: NumberTriple; readonly forward: NumberTriple; readonly up: NumberTriple; readonly width: number; readonly height: number;
    readonly renderTargetSize: readonly [number, number]; readonly worldToScreen: readonly number[] };
}

const db33 = readSunLensFlareDb33Fixtures();
const projectionFixtures = db33.fixtures as unknown as readonly ProjectionFixture[];
const centre = projectionFixtures.find(fixture => fixture.id === "center")!;
const { frustum } = committedBspWalkRules;
const vector = ([x, y, z]: NumberTriple) => ({ x, y, z });

function fixtureScene(worldToScreen: readonly number[]): NativeSceneMatrices {
  const empty = new Float32Array(16);
  return { eye: new Float32Array(3), worldToCamera: empty, cameraToScreen: empty, worldToScreen: Float32Array.from(worldToScreen), screenToWorld: empty };
}

function centreInput(dayPart: SunLensFlareInspectionInput["dayPart"]): SunLensFlareInspectionInput {
  const { camera } = centre, origin = vector(camera.origin);
  const pose = { position: origin, forward: vector(camera.forward), up: vector(camera.up), horizontalFieldOfView: Math.PI / 2, viewportWidth: camera.width,
    viewportHeight: camera.height };
  return { dayPart, sunLocation: vector(centre.sunLocation), sunInAdmittedLeaf: true,
    skyScene: skyLevelSceneOfPose(nativeSceneMatrices(pose, frustum.nearClip, frustum.farClip), origin, frustum),
    canvas: { renderTargetSize: camera.renderTargetSize, viewportSize: [camera.width, camera.height] }, skySlots: { status: "resolved", slots: db33.skyZoneSlots },
    rootSlots: { status: "unresolved", reasons: ["sun-lens-flare-tile-sky-zone-unresolved"] } };
}

describe("sun lens flare inspection (DB-33, computed and not submitted)", () => {
  it.each(projectionFixtures.map(fixture => [fixture.id, fixture] as const))("projects the %s sun through the DB-33 worldToScreen to its divided XYZ", (_id, fixture) => {
    const projected = projectScenePoint(fixtureScene(fixture.camera.worldToScreen), vector(fixture.sunLocation));
    const [x, y, z] = fixture.projectedSun;
    expect(projected.x).toBeCloseTo(x, 6);
    expect(projected.y).toBeCloseTo(y, 6);
    expect(projected.z).toBeCloseTo(z, 6);
  });

  it("computes the sky pass elements at the centre under trace-unresolved and names the trace causes and the exclusion volumes", () => {
    const [sky, root] = inspectSunLensFlarePasses(centreInput(0));
    expect(sky).toMatchObject({ pass: "sky", verdict: "trace-unresolved" });
    expect(sky!.elements).toHaveLength(9);
    expect(sky!.canvasPoint![0]).toBeCloseTo(400.5, 3);
    expect(sky!.canvasPoint![1]).toBeCloseTo(300.5, 3);
    expect(sky!.reasons).toEqual(["sun-lens-flare-trace-unresolved", "sun-lens-flare-canvas-transform-unresolved", ...sunLensFlareTraceUnresolvedCauses,
      sunLensFlareExclusionVolumesUnportedReason]);
    expect(root).toEqual({ pass: "root", verdict: "slots-unresolved", canvasPoint: null, elements: [], reasons: ["sun-lens-flare-tile-sky-zone-unresolved"] });
  });

  it("draws no elements in day part 3 or for a sun outside an admitted leaf", () => {
    expect(inspectSunLensFlarePasses(centreInput(3))[0]).toMatchObject({ verdict: "night-day-part", elements: [] });
    expect(inspectSunLensFlarePasses({ ...centreInput(0), sunInAdmittedLeaf: false })[0]).toMatchObject({ verdict: "no-candidate", elements: [] });
  });
});
