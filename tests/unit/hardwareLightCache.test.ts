import { describe, expect, it } from "vitest";
import {
  createHardwareLightCache, refreshHardwareLightCache, retainLiveHardwareLights, selectCachedHardwareLights, selectHardwareLightsFromFreshCache,
} from "../../src/environment/model/hardwareLightCache";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../src/environment/model/hardwareLightingEngineConstants";

interface CachedTestLight {
  readonly id: string;
  readonly score: number;
  readonly cacheTarget: boolean;
}

const lightOf = (id: string, score: number, cacheTarget = true): CachedTestLight => ({ id, score, cacheTarget });
const selectedIds = (lights: readonly CachedTestLight[]) => lights.map(light => light.id);
const maxLights = 4;

function persistentCacheAfter(refreshes: readonly (readonly [number, readonly CachedTestLight[]])[]) {
  const cache = createHardwareLightCache<CachedTestLight>(light => light.id);
  for (const [viewportSeconds, candidates] of refreshes) refreshHardwareLightCache(cache, candidates, viewportSeconds);
  return cache;
}

describe("persistent hardware light cache 0x10686f00 (RM-28, RM-49)", () => {
  it("reads the 0.35f transition interval from Engine.dll 0x108defb8", () => {
    expect(HARDWARE_LIGHTING_ENGINE_CONSTANTS.cacheTransitionInterval.value).toBe(Math.fround(0.35));
  });

  it("backdates a new cache by one interval so its first selection is settled at any viewport time", () => {
    const candidates = [lightOf("a", 10), lightOf("b", 5), lightOf("sun", 0x7ffffffe, false)];
    const cache = persistentCacheAfter([[12.5, candidates]]);
    expect(selectedIds(selectCachedHardwareLights(cache, maxLights))).toEqual(["b", "a"]);
    expect(selectedIds(selectHardwareLightsFromFreshCache(candidates, maxLights))).toEqual(["b", "a"]);
  });

  it("keeps a light that left the gather selected through Previous until the next latch one interval later", () => {
    const a = lightOf("a", 10), b = lightOf("b", 5);
    expect(selectedIds(selectCachedHardwareLights(persistentCacheAfter([[0, [a, b]], [1, [a]]]), maxLights))).toEqual(["b", "a"]);
    expect(selectedIds(selectCachedHardwareLights(persistentCacheAfter([[0, [a, b]], [1, [a]], [1.25, [a]]]), maxLights))).toEqual(["b", "a"]);
    expect(selectedIds(selectCachedHardwareLights(persistentCacheAfter([[0, [a, b]], [1, [a]], [1.5, [a]]]), maxLights))).toEqual(["a"]);
  });

  it("stamps a new entry of a live cache one interval back so it latches its Target at once", () => {
    const a = lightOf("a", 10), c = lightOf("c", 7);
    const cache = persistentCacheAfter([[0, [a]], [1, [a]], [1.25, [a, c]]]);
    expect(selectedIds(selectCachedHardwareLights(cache, maxLights))).toEqual(["c", "a"]);
  });

  it("drops a cached light whose identity left the scene and re-scores the retained entries before the next selection (RM-49 receiver.json gates)", () => {
    const a = lightOf("a", 10), b = lightOf("b", 5);
    const cache = persistentCacheAfter([[0, [a, b]]]);
    retainLiveHardwareLights(cache, cached => cached.id === "b" ? null : lightOf(cached.id, 20));
    refreshHardwareLightCache(cache, [], 0.1);
    expect(cache.entries.map(entry => [entry.light.id, entry.light.score])).toEqual([["a", 20]]);
    expect(selectedIds(selectCachedHardwareLights(cache, maxLights))).toEqual(["a"]);
  });

  it("selects at most min(MaxLights, 8) entries even for a larger MaxLights", () => {
    const lights = Array.from({ length: 12 }, (_, index) => lightOf(`light${index}`, 100 - index));
    expect(selectCachedHardwareLights(persistentCacheAfter([[0, lights]]), 255)).toHaveLength(HARDWARE_LIGHTING_ENGINE_CONSTANTS.hardwareSlotLimit.value);
  });
});
