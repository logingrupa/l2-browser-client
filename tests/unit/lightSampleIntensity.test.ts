import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import { float32Bits } from "../../src/environment/model/lightmapRebuild/nativeFloatOperations";
import { lightSampleIntensity, lightSamplerForEffect, sunlightSampleIntensity, type LightSampler } from "../../src/environment/model/lightSampleIntensity";
import { LIGHT_SAMPLE_INTENSITY_CONSTANTS } from "../../src/environment/model/lightSampleIntensityEngineConstants";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "../../src/environment/model/staticMeshHardwareLightingEngineConstants";
import { readOrdinaryStaticLightingFixtures, type OrdinarySampleIntensityFixture } from "../support/ordinaryStaticLightingFixtures";

interface EffectBranchCase {
  readonly case: string;
  readonly effect: number;
  readonly worldPosition: NativeVector3;
  readonly worldNormal: NativeVector3;
  readonly light: { readonly position: NativeVector3; readonly direction: NativeVector3; readonly radius: number; readonly cone: number };
  readonly intensityF32Hex: string;
}

interface EffectBranchFixtureDocument {
  readonly source: { readonly commit: string; readonly file: string; readonly sha256: string; readonly engineSha256: string };
  readonly casesVerified: number;
  readonly effectLabels: Readonly<Record<string, { readonly label: string; readonly body: string }>>;
  readonly cases: readonly EffectBranchCase[];
}

const document = readOrdinaryStaticLightingFixtures();
const effectBranches = JSON.parse(readFileSync(new URL("../fixtures/db21/sample-intensity-effect-branches.json", import.meta.url), "utf8")) as EffectBranchFixtureDocument;

function samplerOf(effect: number, light: EffectBranchCase["light"]): LightSampler {
  const kind = lightSamplerForEffect(effect);
  if (kind.status !== "resolved") throw new Error(kind.reason);
  const { position, radius, direction, cone } = light;
  if (kind.value === "sunlight") return { effect: kind.value, direction };
  if (kind.value === "spot") return { effect: kind.value, position, radius, direction, cone };
  return { effect: kind.value, position, radius };
}

const ordinarySamplerOf = (row: OrdinarySampleIntensityFixture) => samplerOf(row.effect, row.light);

function littleEndianHex(value: number): string {
  const bits = float32Bits(value);
  return [0, 8, 16, 24].map(shift => ((bits >>> shift) & 0xff).toString(16).padStart(2, "0")).join("");
}

describe("static mesh SampleIntensity 0x10670640, effects 0 and 12 (RM-19)", () => {
  it("covers the 94 native effect 0 and effect 12 fixtures", () => {
    expect(document.sampleIntensity.length).toBe(94);
    expect(new Set(document.sampleIntensity.map(row => row.effect))).toEqual(new Set([0, 12]));
  });

  it.each(document.sampleIntensity.map((row, index) => [index, row.effect, row] as const))("matches native fixture %i (effect %i) bit for bit", (_, __, row) => {
    expect(lightSampleIntensity(ordinarySamplerOf(row), { worldPosition: row.worldPosition, worldNormal: row.worldNormal })).toBe(row.intensity);
  });

  it("peaks at 2 at normal incidence next to the light, so the effect 0 term is not a clamped cosine", () => {
    const peak = document.sampleIntensity.find(row => row.function === "FDynamicLight::SampleIntensity" && row.effect === 0 && row.intensity > 1.99)!;
    expect(peak.intensity).toBeGreaterThan(1);
    expect(lightSampleIntensity(ordinarySamplerOf(peak), peak)).toBe(peak.intensity);
  });
});

describe("SampleIntensity 0x10670640 effects 8, 12, 13, 17, 19 and 20 (DB-21 Q6)", () => {
  it("is the REA b597f2b6 effect-branches.json replay pinned by its sha256, 59 cases per effect", () => {
    expect(effectBranches.source).toMatchObject({ commit: "b597f2b68e4237c8559bce575e941ae6437e9609", file: "effect-branches.json",
      sha256: "909089e18db9dca5a0b6e27bde78f304783cd468b6613521908f6922e172eb1a",
      engineSha256: "4dd2f63c606df5671702911fa1f8ddcc4099bf2b98b81e8aa88eed47f5405b08" });
    expect(effectBranches.cases).toHaveLength(effectBranches.casesVerified);
    expect(effectBranches.casesVerified).toBe(354);
    for (const effect of [8, 12, 13, 17, 19, 20]) expect(effectBranches.cases.filter(row => row.effect === effect)).toHaveLength(59);
  });

  it("takes the effect names of the delivery, with Spotlight and StaticSpot sharing the spot body 0x106709a8", () => {
    expect(Object.fromEntries(Object.entries(effectBranches.effectLabels).map(([effect, entry]) => [effect, entry.label]))).toEqual({
      8: "Spotlight", 12: "StaticSpot", 13: "NonIncidence", 17: "Cylinder", 19: "Sunlight", 20: "QuadraticNonIncidence" });
    expect(effectBranches.effectLabels["8"]!.body).toBe("0x106709a8");
    expect(effectBranches.effectLabels["12"]!.body).toBe("0x106709a8");
    const effectOfLabel = (label: string) => Number(Object.entries(effectBranches.effectLabels).find(([, entry]) => entry.label === label)![0]);
    const { nonIncidenceLightEffect, cylinderLightEffect, quadraticNonIncidenceLightEffect } = LIGHT_SAMPLE_INTENSITY_CONSTANTS;
    const { spotLightEffects, sunLightEffect } = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;
    expect([...spotLightEffects.value, nonIncidenceLightEffect.value, cylinderLightEffect.value, sunLightEffect.value, quadraticNonIncidenceLightEffect.value])
      .toEqual(["Spotlight", "StaticSpot", "NonIncidence", "Cylinder", "Sunlight", "QuadraticNonIncidence"].map(effectOfLabel));
    expect(LIGHT_SAMPLE_INTENSITY_CONSTANTS.pointLightEffect.value).toBe(0);
    expect([0, 8, 12, 13, 17, 19, 20].map(effect => lightSamplerForEffect(effect))).toEqual(
      ["point", "spot", "spot", "non-incidence", "cylinder", "sunlight", "quadratic-non-incidence"].map(value => ({ status: "resolved", value })));
  });

  it.each(effectBranches.cases.map(row => [row.effect, row.case, row] as const))("effect %i case %s matches the native f32 result bit for bit", (_, __, row) => {
    const intensity = lightSampleIntensity(samplerOf(row.effect, row.light), { worldPosition: row.worldPosition, worldNormal: row.worldNormal });
    expect(littleEndianHex(intensity)).toBe(row.intensityF32Hex);
  });

  it("serves the RM-10 hourly static mesh term from the same Sunlight 0x10670658 branch", () => {
    for (const row of effectBranches.cases.filter(entry => entry.effect === 19)) {
      expect(littleEndianHex(sunlightSampleIntensity(row.light.direction, row.worldNormal)), row.case).toBe(row.intensityF32Hex);
    }
  });

  it("names every effect the delivery did not replay", () => {
    for (const effect of [1, 2, 7, 9, 11, 14, 16, 18, 21, 255]) {
      expect(lightSamplerForEffect(effect)).toEqual({ status: "unresolved", reason: `static-mesh-light-effect-unported:${effect}` });
    }
  });
});
