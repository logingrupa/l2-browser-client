import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "./staticMeshHardwareLightingEngineConstants";

export interface ScoredHardwareLight {
  readonly score: number;
  readonly cacheTarget: boolean;
}

export interface HardwareLightAdmissionFlags {
  readonly dynamicFlag: boolean;
  readonly changedFlag: boolean;
}

export interface HardwareSlotReceiver {
  readonly maxLights: number;
  readonly selectedInstance: boolean;
  readonly selectedLevelOfDetail: number;
}

const { hardwareSlotLimit, selectionCacheEntries, selectionSortRunLimit, skippedLevelOfDetail } = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;

export function nativeDescendingScoreOrder(scores: readonly number[]): number[] {
  const order = scores.map((_, index) => index);
  if (order.length < 2) return order;
  const scoreDifference = (left: number, right: number) => (scores[order[left]!]! - scores[order[right]!]!) | 0;
  const swap = (left: number, right: number) => { [order[left], order[right]] = [order[right]!, order[left]!]; };
  const pending: [number, number][] = [[0, order.length - 1]];
  while (pending.length > 0) {
    let [low, high] = pending.pop()!;
    for (;;) {
      if (high - low + 1 <= selectionSortRunLimit.value) {
        for (; high > low; high -= 1) {
          let lowest = low;
          for (let item = low + 1; item <= high; item += 1) if (scoreDifference(lowest, item) > 0) lowest = item;
          swap(lowest, high);
        }
        break;
      }
      swap(low + Math.trunc((high - low + 1) / 2), low);
      let left = low, right = high + 1;
      for (;;) {
        left += 1;
        while (left <= high && scoreDifference(low, left) <= 0) left += 1;
        right -= 1;
        while (right > low && scoreDifference(low, right) >= 0) right -= 1;
        if (left > right) break;
        swap(left, right);
      }
      swap(low, right);
      if (right - low - 1 >= high - left) {
        if (low + 1 < right) pending.push([low, right - 1]);
        if (high <= left) break;
        low = left;
      } else {
        if (high > left) pending.push([left, high]);
        if (low + 1 >= right) break;
        high = right - 1;
      }
    }
  }
  return order;
}

function nativeDescendingSort<Light extends ScoredHardwareLight>(lights: readonly Light[]): Light[] {
  return nativeDescendingScoreOrder(lights.map(light => light.score)).map(index => lights[index]!);
}

function firstStrictLowest<Light extends ScoredHardwareLight>(cache: readonly Light[], score: number): number {
  let lowest = -1, lowestScore = score;
  cache.forEach((entry, index) => { if (entry.score < lowestScore) { lowestScore = entry.score; lowest = index; } });
  return lowest;
}

export function selectStaticMeshHardwareLights<Light extends ScoredHardwareLight>(candidates: readonly Light[], maxLights: number): Light[] {
  const cache: Light[] = [];
  for (const candidate of nativeDescendingSort(candidates)) {
    if (!(candidate.score > 0)) continue;
    if (cache.length < selectionCacheEntries.value) { cache.push(candidate); continue; }
    const replaced = firstStrictLowest(cache, candidate.score);
    if (replaced !== -1) cache[replaced] = candidate;
  }
  return nativeDescendingSort(cache).filter(light => light.cacheTarget).slice(0, Math.min(maxLights, hardwareSlotLimit.value)).reverse();
}

export function admittedHardwareSlotLights<Light extends HardwareLightAdmissionFlags>(selected: readonly Light[], receiver: HardwareSlotReceiver): Light[] {
  if (receiver.selectedLevelOfDetail === skippedLevelOfDetail.value) return [];
  return selected.filter(light => !receiver.selectedInstance || light.dynamicFlag || light.changedFlag);
}
