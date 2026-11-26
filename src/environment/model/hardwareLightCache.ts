import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "./hardwareLightingEngineConstants";
import { nativeDescendingSort } from "./hardwareLightSelection";

export interface ScoredHardwareLight {
  readonly score: number;
  readonly cacheTarget: boolean;
}

export interface HardwareLightCacheEntry<Light extends ScoredHardwareLight> {
  light: Light;
  currentCandidate: boolean;
  target: boolean;
  previous: boolean;
  timestamp: number;
}

export interface HardwareLightCache<Light extends ScoredHardwareLight> {
  readonly identityOf: (light: Light) => unknown;
  entries: HardwareLightCacheEntry<Light>[];
  newCache: boolean;
}

const { cacheTransitionInterval, hardwareSlotLimit, selectionCacheEntries } = HARDWARE_LIGHTING_ENGINE_CONSTANTS;
const f32 = Math.fround;
const transitionSeconds = cacheTransitionInterval.value;
const newEntryTimestamp = f32(-transitionSeconds);
const viewportClockStartSeconds = 0;
const scoreOfEntry = <Light extends ScoredHardwareLight>(entry: HardwareLightCacheEntry<Light>) => entry.light.score;

export function createHardwareLightCache<Light extends ScoredHardwareLight>(identityOf: (light: Light) => unknown): HardwareLightCache<Light> {
  return { identityOf, entries: [], newCache: true };
}

function firstStrictLowest<Light extends ScoredHardwareLight>(entries: readonly HardwareLightCacheEntry<Light>[], score: number): number {
  let lowest = -1, lowestScore = score;
  entries.forEach((entry, index) => { if (entry.light.score < lowestScore) { lowestScore = entry.light.score; lowest = index; } });
  return lowest;
}

function admitCandidates<Light extends ScoredHardwareLight>(cache: HardwareLightCache<Light>, candidates: readonly Light[]): void {
  for (const entry of cache.entries) entry.currentCandidate = false;
  for (const candidate of nativeDescendingSort(candidates, light => light.score)) {
    const identity = cache.identityOf(candidate);
    const cached = cache.entries.find(entry => cache.identityOf(entry.light) === identity);
    if (cached !== undefined) { cached.light = candidate; cached.currentCandidate = true; continue; }
    if (!(candidate.score > 0)) continue;
    const entry: HardwareLightCacheEntry<Light> = { light: candidate, currentCandidate: true, target: false, previous: false, timestamp: newEntryTimestamp };
    if (cache.entries.length < selectionCacheEntries.value) { cache.entries.push(entry); continue; }
    const replaced = firstStrictLowest(cache.entries, candidate.score);
    if (replaced !== -1) cache.entries[replaced] = entry;
  }
}

function latchTransitions<Light extends ScoredHardwareLight>(cache: HardwareLightCache<Light>, viewportSeconds: number): void {
  const latchedTimestamp = f32(viewportSeconds - (cache.newCache ? transitionSeconds : 0));
  for (const entry of cache.entries) {
    if (!(entry.timestamp <= viewportSeconds - transitionSeconds)) continue;
    entry.previous = entry.target;
    entry.target = entry.currentCandidate && entry.light.cacheTarget;
    entry.timestamp = latchedTimestamp;
  }
  cache.newCache = false;
}

export function retainLiveHardwareLights<Light extends ScoredHardwareLight>(cache: HardwareLightCache<Light>, currentLightOf: (cached: Light) => Light | null): void {
  cache.entries = cache.entries.flatMap(entry => {
    const current = currentLightOf(entry.light);
    if (current === null) return [];
    entry.light = current;
    return [entry];
  });
}

export function refreshHardwareLightCache<Light extends ScoredHardwareLight>(cache: HardwareLightCache<Light>, candidates: readonly Light[], viewportSeconds: number): void {
  admitCandidates(cache, candidates);
  cache.entries = nativeDescendingSort(cache.entries, scoreOfEntry);
  latchTransitions(cache, viewportSeconds);
}

export function selectCachedHardwareLights<Light extends ScoredHardwareLight>(cache: HardwareLightCache<Light>, maxLights: number): Light[] {
  const limit = Math.min(maxLights, hardwareSlotLimit.value), selected: Light[] = [];
  for (const entry of cache.entries) {
    if (selected.length >= limit) break;
    if (entry.target || entry.previous) selected.push(entry.light);
  }
  return selected.reverse();
}

export function selectHardwareLightsFromFreshCache<Light extends ScoredHardwareLight>(candidates: readonly Light[], maxLights: number): Light[] {
  const cache = createHardwareLightCache<Light>(light => light);
  refreshHardwareLightCache(cache, candidates, viewportClockStartSeconds);
  return selectCachedHardwareLights(cache, maxLights);
}
