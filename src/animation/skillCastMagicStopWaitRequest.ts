import type { NativeAnimationFamilyClips } from "../assets/native/nativeAnimationFamilyClips";
import { magicStopWaitPoseBlendUnmeasuredGap } from "./skillCastNativeActionStopGaps";

const magicStopWaitRequestClipSlots = [
  { field: "CastShortAnimName", offset: "+0xecc" },
  { field: "CastMidAnimName", offset: "+0xeec" },
  { field: "CastLongAnimName", offset: "+0xf0c" },
  { field: "CastEndAnimName", offset: "+0xf2c" },
  { field: "MagicShotAnimName", offset: "+0xf6c" },
] as const;

export interface MagicStopWaitRequestClip {
  readonly clip: string;
  readonly slot: string;
}

export function magicStopWaitRequestClipsOf(weaponType: number, families: NativeAnimationFamilyClips): readonly MagicStopWaitRequestClip[] {
  return magicStopWaitRequestClipSlots.flatMap(({ field, offset }) => {
    const family = families.clipOfKey(`${field}[${weaponType}]`);
    return family.status === "bound" ? [{ clip: family.clip, slot: `${field}${offset}` }] : [];
  });
}

export function magicStopWaitRequestSlotOf(stoppedClip: string | null, waitRequestClips: readonly MagicStopWaitRequestClip[]): string | null {
  return waitRequestClips.find(waitRequestClip => waitRequestClip.clip === stoppedClip)?.slot ?? null;
}

export function magicStopWaitPoseBlendGapOf(stoppedClip: string | null, waitRequestClips: readonly MagicStopWaitRequestClip[]): string | null {
  const slot = magicStopWaitRequestSlotOf(stoppedClip, waitRequestClips);
  return slot === null ? null : `${magicStopWaitPoseBlendUnmeasuredGap}:${slot}`;
}
