import { describe, expect, it } from "vitest";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import { lightSampleIntensity, type LightSampler } from "../../src/environment/model/lightSampleIntensity";
import {
  staticMeshOrdinaryLightContribution, staticMeshOrdinaryLightGain, staticMeshOrdinaryVertexColour, type StaticMeshOrdinaryLight,
} from "../../src/environment/model/staticMeshOrdinaryLighting";
import { staticMeshVertexVisible } from "../../src/environment/model/staticMeshHourlyLighting";
import { maskBytes } from "../support/staticMeshLightingFixtures";
import { integratedFixtureOf, readOrdinaryStaticLightingFixtures, type OrdinaryIntegratedFixture } from "../support/ordinaryStaticLightingFixtures";

const document = readOrdinaryStaticLightingFixtures();
const spotlightCase = integratedFixtureOf(document, 1219);

function cachedLight(fixture: OrdinaryIntegratedFixture, reference: number): StaticMeshOrdinaryLight {
  const light = fixture.ordinaryLights.find(entry => entry.exportIndex === reference)!;
  const fieldValue = (name: string) => light.fields.find(field => field.field === name)!.value as number;
  const { position, radius, direction, color38 } = light.cache;
  const sampler: LightSampler = fieldValue("LightEffect") === 0 ? { effect: "point", position, radius }
    : { effect: "spot", position, radius, direction, cone: fieldValue("LightCone") };
  return { colour: color38 as NativePlane, sampler };
}

describe("ordinary light contribution and vertex sum 0x10677fa0 (RM-19 actor 1219, instance 3919)", () => {
  it("uses f32(ScaleGlow * 0.5) as the gain", () => {
    expect(staticMeshOrdinaryLightGain(spotlightCase.scaleGlow)).toBe(0.5);
    expect(staticMeshOrdinaryLightGain(1.3)).toBe(Math.fround(0.65));
  });

  it.each(spotlightCase.perLightSamples.map(sample => [sample.reference, sample.vertex, sample] as const))(
    "quantizes light %i at vertex %i to its native FColor before any addition", (reference, _, sample) => {
      const light = cachedLight(spotlightCase, reference);
      expect(lightSampleIntensity(light.sampler, sample)).toBe(sample.intensity);
      expect(staticMeshOrdinaryLightContribution(light.colour, staticMeshOrdinaryLightGain(spotlightCase.scaleGlow), sample.intensity)).toEqual(sample.contributionBGRA);
    });

  it("sums vertices 0 and 1 to BGR 2,3,4 and vertices 2 and 3 to BGR 1,1,2 from the lights whose mask bit is set, leaving alpha to the authored stream", () => {
    const gain = staticMeshOrdinaryLightGain(spotlightCase.scaleGlow);
    const colours = spotlightCase.vertexIndices.map(vertex => {
      const sample = spotlightCase.perLightSamples.find(entry => entry.vertex === vertex)!;
      const lights = spotlightCase.ordinaryEntries.filter(entry => staticMeshVertexVisible(maskBytes(entry.maskHex), vertex))
        .map(entry => cachedLight(spotlightCase, entry.light));
      return staticMeshOrdinaryVertexColour(lights, gain, sample);
    });
    expect(colours).toEqual(spotlightCase.ordinaryBGRA.map(bgra => bgra.slice(0, 3)));
    expect(colours).toEqual([[2, 3, 4], [2, 3, 4], [1, 1, 2], [1, 1, 2]]);
  });

  it("saturates each byte at 255 when lights add past it", () => {
    const light: StaticMeshOrdinaryLight = { colour: [0.6, 0.6, 0.6, 1], sampler: { effect: "point", position: [0, 0, 0], radius: 1000 } };
    const sample = { worldPosition: [1, 0, 0] as const, worldNormal: [-1, 0, 0] as const };
    const single = staticMeshOrdinaryVertexColour([light], 0.5, sample);
    expect(single[0]).toBeGreaterThan(127);
    expect(staticMeshOrdinaryVertexColour([light, light], 0.5, sample)).toEqual([255, 255, 255]);
  });
});
