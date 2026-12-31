import type { AssetPackage } from "../../../src/assets/package/readAssetPackage";

export interface FootstepNotifyEventPlacement {
  readonly clip: string;
  readonly durationSeconds: number;
  readonly timeSeconds: number;
  readonly notify: string;
}

const syntheticSourceRate = 30;

export function withFootstepNotifyEvents(asset: AssetPackage, placements: readonly FootstepNotifyEventPlacement[]): AssetPackage {
  const animationEvents = placements.map(placement => ({ animationSet: "Fixture.FixtureAnimations", clip: placement.clip,
    timeSeconds: placement.timeSeconds, normalizedTime: placement.timeSeconds / placement.durationSeconds, type: "AnimNotify_Sound",
    object: placement.notify, properties: {}, sound: null, function: "None", sourceFrames: placement.durationSeconds * syntheticSourceRate,
    sourceRate: syntheticSourceRate, timingBasis: "synthetic footstep fixture timing basis" }));
  return { ...asset, manifest: { ...asset.manifest, animationEvents } };
}
