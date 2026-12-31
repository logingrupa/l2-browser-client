import type { NativeClipNotify } from "../../../src/assets/package/nativeClipPlayback";

export function otherNotifiesAt(normalizedTimes: readonly number[]): readonly NativeClipNotify[] {
  return normalizedTimes.map(normalizedTime => ({ normalizedTime, hitListRole: "other" }));
}
