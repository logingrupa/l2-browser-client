import { describe, expect, it } from "vitest";
import { CELESTIAL_BILLBOARD_LAYOUT } from "../../src/environment/model/celestialBillboard";
import {
  sunLensFlareCanvasPoint, sunLensFlareCanvasTransformReason, sunLensFlareElements, sunLensFlarePass, sunLensFlareTraceUnresolvedReason,
  type ScreenPoint, type SunLensFlareElement, type SunLensFlarePassInput,
} from "../../src/environment/model/sunLensFlareElements";
import {
  isSizeControl, readSunLensFlareDb33Fixtures, type SunLensFlareFixture, type SunLensFlareFixtureElement, type SunLensFlareSizeControl,
} from "../support/sunLensFlareDb33Fixtures";

const document = readSunLensFlareDb33Fixtures();
const fixtureById = (id: SunLensFlareFixture["id"]) => document.fixtures.find(fixture => fixture.id === id)!;
const sizeControlById = (id: SunLensFlareSizeControl["id"]) => document.controls.filter(isSizeControl).find(control => control.id === id)!;
const nativeViewport = (fixture: SunLensFlareFixture) => [fixture.camera.width, fixture.camera.height] as const;

function canvasPointOf(point: readonly number[]): ScreenPoint {
  return [point[0]!, point[1]!];
}

function fixtureVertices(elements: readonly SunLensFlareElement[]): SunLensFlareFixtureElement[] {
  return elements.map(element => ({ slot: element.slot, texture: element.texture,
    vertices: element.corners.map(([x, y], index) => ({ xyz: [x, y, 0] as const, uv: CELESTIAL_BILLBOARD_LAYOUT.textureCoordinates[index]!,
      argb: `0x${element.vertexArgb.toString(16)}` })) }));
}

function passInput(fixture: SunLensFlareFixture, pass: "sky" | "root"): SunLensFlarePassInput {
  const [x, y, z] = fixture.projectedSun;
  const [impactX, impactY, impactZ] = fixture.trace[0]?.impact ?? [0, 0, 0];
  return { pass, dayPart: fixture.dayPart, sunInAdmittedLeaf: true, sunInsideInclusionVolume: true, waterReflectionBetween: fixture.waterReflectionBetween,
    skyZoneSlots: document.skyZoneSlots, traceImpact: { x: impactX, y: impactY, z: impactZ }, projectedSun: { x, y, z },
    canvas: { renderTargetSize: fixture.camera.renderTargetSize, viewportSize: nativeViewport(fixture) } };
}

describe("sun lens flare overlay 0x10657c00 elements against the DB-33 fixtures", () => {
  it.each((["center", "off-axis"] as const).map(id => [id] as const))("%s builds the nine native screen quads from the native canvas point", id => {
    const fixture = fixtureById(id);
    expect(fixtureVertices(sunLensFlareElements(canvasPointOf(fixture.canvasPoint!), nativeViewport(fixture), document.skyZoneSlots))).toEqual(fixture.elements);
  });

  it("projects the 800 x 600 centre fixture through the pixel-centre canvas reading to the same quads", () => {
    const fixture = fixtureById("center");
    const result = sunLensFlarePass(passInput(fixture, "root"));
    expect(result.verdict).toBe("drawn");
    expect(fixtureVertices(result.elements)).toEqual(fixture.elements);
    expect(result.reasons).toEqual([sunLensFlareCanvasTransformReason]);
  });

  it("names the canvas transform reading, which lands one binary32 step below the native centre canvas point", () => {
    const fixture = fixtureById("center");
    const [x, y] = fixture.projectedSun;
    expect(sunLensFlareCanvasPoint({ x, y, z: 0 }, fixture.camera.renderTargetSize)).toEqual([400.5, fixture.canvasPoint![1]]);
    expect(fixture.canvasPoint![0]).toBe(400.5000305175781);
  });

  it("omits every slot when the trace impact is not at the origin", () => {
    expect(sunLensFlarePass(passInput(fixtureById("occluded"), "root"))).toEqual({ verdict: "occluded", canvasPoint: null, elements: [], reasons: [] });
  });

  it("does not enter in day part 3", () => {
    expect(sunLensFlarePass(passInput(fixtureById("night"), "root")).verdict).toBe("night-day-part");
  });

  it("keeps the slot order ascending and skips the three null slots", () => {
    expect(fixtureById("center").elements.map(element => element.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(document.skyZoneSlots.filter(slot => slot.texture === null).map(slot => slot.slot)).toEqual([9, 10, 11]);
  });
});

describe("sun lens flare DB-33 controls", () => {
  const firstElementSignedWidth = (elements: readonly SunLensFlareElement[]) => elements[0]!.corners[1][0] - elements[0]!.corners[0][0];

  it.each((["x87", "zero diameter", "negative diameter"] as const).map(id => [id] as const))("%s gives the native element count and first signed width", id => {
    const control = sizeControlById(id);
    const elements = sunLensFlareElements(canvasPointOf(control.canvasPoint!), control.viewportSize, document.skyZoneSlots);
    expect([elements.length, firstElementSignedWidth(elements)]).toEqual([control.elementCount, control.firstElementSignedWidth]);
  });

  it("takes the canvas point from the render target and the centre and widths from the viewport", () => {
    const zeroDiameter = sizeControlById("zero diameter");
    expect([zeroDiameter.renderTargetSize, zeroDiameter.viewportSize]).toEqual([[1800, 600], [800, 600]]);
    const centre = fixtureById("center");
    const [x, y] = centre.projectedSun;
    const readingElements = sunLensFlareElements(sunLensFlareCanvasPoint({ x, y, z: 0 }, zeroDiameter.renderTargetSize), zeroDiameter.viewportSize, document.skyZoneSlots);
    expect(firstElementSignedWidth(readingElements)).toBe(zeroDiameter.firstElementSignedWidth);
  });

  it("emits nothing when the root model has no SkyZone link", () => {
    expect(sizeControlById("missing sky").elementCount).toBe(0);
    expect(sunLensFlarePass({ ...passInput(fixtureById("center"), "sky"), skyZoneSlots: null }).verdict).toBe("no-sky-zone");
  });

  it("draws the sky pass and no root elements with a water reflection between them", () => {
    const control = document.controls.find(candidate => !isSizeControl(candidate))!;
    const input = { ...passInput(fixtureById("center"), "sky"), waterReflectionBetween: true };
    expect([sunLensFlarePass(input).elements.length, sunLensFlarePass({ ...input, pass: "root" }).elements.length])
      .toEqual([control.passCounts["skylevel.SkyZoneInfo0"], control.passCounts["20_20.SkyZoneInfo0"]]);
    expect(isSizeControl(control) ? null : control.rootElements).toEqual([]);
  });
});

describe("sun lens flare inspection before the DB-34 trace", () => {
  it("computes the elements under sun-lens-flare-trace-unresolved when no trace impact is known", () => {
    const fixture = fixtureById("center");
    const result = sunLensFlarePass({ ...passInput(fixture, "root"), traceImpact: null });
    expect(result.verdict).toBe("trace-unresolved");
    expect(result.reasons).toEqual([sunLensFlareTraceUnresolvedReason, sunLensFlareCanvasTransformReason]);
    expect(fixtureVertices(result.elements)).toEqual(fixture.elements);
  });

  it("needs a candidate sun in an admitted leaf inside an inclusion volume", () => {
    const input = passInput(fixtureById("center"), "sky");
    expect(sunLensFlarePass({ ...input, sunInAdmittedLeaf: false }).verdict).toBe("no-candidate");
    expect(sunLensFlarePass({ ...input, sunInsideInclusionVolume: false }).verdict).toBe("no-candidate");
  });
});
