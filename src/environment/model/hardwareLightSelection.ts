import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "./hardwareLightingEngineConstants";

const { selectionSortRunLimit } = HARDWARE_LIGHTING_ENGINE_CONSTANTS;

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

export function nativeDescendingSort<Item>(items: readonly Item[], scoreOf: (item: Item) => number): Item[] {
  return nativeDescendingScoreOrder(items.map(scoreOf)).map(index => items[index]!);
}
