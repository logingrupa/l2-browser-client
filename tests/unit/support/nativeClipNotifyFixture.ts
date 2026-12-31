import type { NativeClipNotify } from "../../../src/assets/package/nativeUpdateAnimationRounds";

export function otherNotifiesAt(normalizedTimes: readonly number[]): readonly NativeClipNotify[] {
  return normalizedTimes.map((normalizedTime, eventOrdinal) => ({ normalizedTime, hitListRole: "other", eventOrdinal }));
}
