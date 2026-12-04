import { describe, expect, it } from "vitest";
import {
  FOOTSTEP_SURFACES, createFootstepRandom, drawSlot, pickVariation, surfaceClips, surfaceVariationCount,
  type FootstepSurfaceId, type StepSoundClip, type StepSoundLibrary, type StepSoundSurface,
} from "../../src/audio/footstepSurfaces";
import { footstepAttenuation } from "../../src/audio/nativeFootstepPreview";
import { servedFootstepRadius } from "../fixtures/footstepNotifyFixture";

const clip = (object: string): StepSoundClip => ({ key: `k:${object}`, object, dependencyId: `id:${object}`, sha256: "0".repeat(64), durationSeconds: .5 });
const waterSurfaces: ReadonlySet<FootstepSurfaceId> = new Set(["Water_Shalow", "Water_Deep"]);
function fixtureLibrary(): StepSoundLibrary {
  const surfaces = new Map<FootstepSurfaceId, StepSoundSurface>();
  for (const id of FOOTSTEP_SURFACES) {
    const water = waterSurfaces.has(id), count = id === "Stone" ? 2 : 3;
    const walk = Array.from({ length: count }, (_, i) => clip(water ? `stepsound.water.${id.toLowerCase()}_0${i + 1}` : `stepsound.${id}.${id.toLowerCase()}_walk_0${i + 1}`));
    const run = water ? walk : Array.from({ length: count }, (_, i) => clip(`stepsound.${id}.${id.toLowerCase()}_run_0${i + 1}`));
    surfaces.set(id, { id, label: id, group: water ? "water" : id, gaitSplit: !water, walk, run });
  }
  return { manifestSha256: "a".repeat(64), packageSha256: "b".repeat(64), soundCount: 93, surfaces,
    events: { Water_In: clip("stepsound.water.Water_In"), Water_Out: clip("stepsound.water.Water_Out") },
    boots: [1, 2, 3].map(i => clip(`stepsound.noise_boots.noise_0${i}`)), placements: new Map(), sectionManifestSha256: "c".repeat(64) };
}

describe("original stepsound surface vocabulary", () => {
  it("lists all 16 surface choices with the original one-l Water_Shalow spelling and separate water/boots events", () => {
    expect(FOOTSTEP_SURFACES).toEqual(["Default", "Grass", "Stone", "Stone_Hard", "Stone_Gritty", "Carpet", "Dirt", "Gravel",
      "Ice", "Marsh", "Metal", "Sand", "Snow", "Wood", "Water_Shalow", "Water_Deep"]);
    expect(FOOTSTEP_SURFACES).not.toContain("Water_In"); expect(FOOTSTEP_SURFACES).not.toContain("noise_boots");
  });

  it("derives variation counts from actual clips (ordinary Stone has two) and maps gait without a water split", () => {
    const library = fixtureLibrary();
    expect(surfaceVariationCount(library, "Stone")).toBe(2);
    expect(FOOTSTEP_SURFACES.filter(id => id !== "Stone").every(id => surfaceVariationCount(library, id) === 3)).toBe(true);
    expect(surfaceClips(library, "Stone", "run")[0]!.object).toBe("stepsound.Stone.stone_run_01");
    expect(surfaceClips(library, "Water_Deep", "run")).toBe(surfaceClips(library, "Water_Deep", "walk"));
    expect(surfaceVariationCount(null, "Grass")).toBe(0); expect(surfaceClips(null, "Grass", "run")).toEqual([]);
  });

  it("clamps explicit variations and draws Random as a uniform slot that may repeat (native appRand() % n shape)", () => {
    const clips = fixtureLibrary().surfaces.get("Stone")!.walk;
    expect(pickVariation(clips, 1, () => 0)!.index).toBe(1);
    expect(pickVariation(clips, 5, () => 0)!.index).toBe(1);
    expect([0, .49, .5, .99].map(value => pickVariation(clips, "random", () => value)!.index)).toEqual([0, 0, 1, 1]);
    expect(pickVariation([], "random", () => 0)).toBeNull();
    expect(drawSlot(() => Number.NaN, 3)).toBe(0); expect(drawSlot(() => 1, 3)).toBe(2);
  });

  it("uses a seeded, reproducible generator in [0, 1)", () => {
    const first = createFootstepRandom(), second = createFootstepRandom(), other = createFootstepRandom(7);
    const values = Array.from({ length: 1000 }, () => first());
    expect(Array.from({ length: 1000 }, () => second())).toEqual(values);
    expect(values.every(value => value >= 0 && value < 1)).toBe(true);
    expect(other()).not.toBe(values[0]);
    const slots = [0, 0, 0]; for (const value of values) slots[Math.floor(value * 3)]!++;
    expect(Math.min(...slots)).toBeGreaterThan(280);
  });
});

describe("footstep playback attenuation (presentation choice: ambient curve)", () => {
  it("uses the linear × inverse-clamped curve with the served radius 30", () => {
    expect(footstepAttenuation(0, servedFootstepRadius)).toBe(1);
    expect(footstepAttenuation(30, servedFootstepRadius)).toBeCloseTo(1 - 30 / 1500, 12);
    expect(footstepAttenuation(150, servedFootstepRadius)).toBeCloseTo(.9 * 30 / 90, 12);
    expect(footstepAttenuation(1500, servedFootstepRadius)).toBe(0);
    expect(footstepAttenuation(Number.NaN, servedFootstepRadius)).toBe(1);
  });
});
