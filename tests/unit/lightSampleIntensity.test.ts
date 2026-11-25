import { describe, expect, it } from "vitest";
import { lightSampleIntensity, lightSamplerForEffect, type LightSampler } from "../../src/environment/model/lightSampleIntensity";
import { readOrdinaryStaticLightingFixtures, type OrdinarySampleIntensityFixture } from "../support/ordinaryStaticLightingFixtures";

const document = readOrdinaryStaticLightingFixtures();

function samplerOf(row: OrdinarySampleIntensityFixture): LightSampler {
  const { position, radius, direction, cone } = row.light;
  return row.effect === 0 ? { effect: "point", position, radius } : { effect: "spot", position, radius, direction, cone };
}

describe("static mesh SampleIntensity 0x10670640, effects 0 and 12 (RM-19)", () => {
  it("covers the 94 native effect 0 and effect 12 fixtures", () => {
    expect(document.sampleIntensity.length).toBe(94);
    expect(new Set(document.sampleIntensity.map(row => row.effect))).toEqual(new Set([0, 12]));
  });

  it.each(document.sampleIntensity.map((row, index) => [index, row.effect, row] as const))("matches native fixture %i (effect %i) bit for bit", (_, __, row) => {
    expect(lightSampleIntensity(samplerOf(row), { worldPosition: row.worldPosition, worldNormal: row.worldNormal })).toBe(row.intensity);
  });

  it("selects the cubic point falloff for effect 0 and the squared cone ramp for effect 12, and names every other effect", () => {
    expect(lightSamplerForEffect(0)).toEqual({ status: "resolved", value: "point" });
    expect(lightSamplerForEffect(12)).toEqual({ status: "resolved", value: "spot" });
    for (const effect of [8, 13, 17, 19, 20, 1]) {
      expect(lightSamplerForEffect(effect)).toEqual({ status: "unresolved", reason: `static-mesh-light-effect-unported:${effect}` });
    }
  });

  it("peaks at 2 at normal incidence next to the light, so the effect 0 term is not a clamped cosine", () => {
    const peak = document.sampleIntensity.find(row => row.function === "FDynamicLight::SampleIntensity" && row.effect === 0 && row.intensity > 1.99)!;
    expect(peak.intensity).toBeGreaterThan(1);
    expect(lightSampleIntensity(samplerOf(peak), peak)).toBe(peak.intensity);
  });
});
