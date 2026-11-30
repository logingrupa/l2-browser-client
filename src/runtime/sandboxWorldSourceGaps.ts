export interface SandboxWorldSourceGap {
  readonly gap: string;
  readonly reason: string;
}

export const footstepNotifiesSourceGap: SandboxWorldSourceGap = {
  gap: "footsteps-no-tile-scoped-source",
  reason: "The served catalog has no animation-audio slice and no tile lists a footstep notify bundle, so footstep notifies stay silent.",
};

export const stepSoundsSourceGap: SandboxWorldSourceGap = {
  gap: "stepsounds-no-tile-scoped-source",
  reason: "No tile lists a stepsound package, so Manual and support StepSounds are off.",
};

export const decoGrassSourceGap: SandboxWorldSourceGap = {
  gap: "deco-grass-no-tile-scoped-source",
  reason: "No tile lists a deco-grass grid, so terrain footsteps never take the GRASS gate.",
};

export const sectionFlamesSourceGap: SandboxWorldSourceGap = {
  gap: "section-flames-no-tile-scoped-source",
  reason: "Flame placements come only from an authored section manifest; no tile lists a flame presentation source.",
};

export function describeSandboxWorldSourceGap(sourceGap: SandboxWorldSourceGap): string {
  return `${sourceGap.gap}: ${sourceGap.reason}`;
}

export const footstepSourceGaps: readonly SandboxWorldSourceGap[] = [footstepNotifiesSourceGap, stepSoundsSourceGap, decoGrassSourceGap];

export function sandboxWorldSourceGaps(
  loadedSectionListsNoFlamePlacements: boolean,
  tileFlamePlanGap: string | null = null,
): readonly SandboxWorldSourceGap[] {
  return [
    ...footstepSourceGaps,
    ...(loadedSectionListsNoFlamePlacements ? [sectionFlamesSourceGap] : []),
    ...(tileFlamePlanGap !== null ? [{ gap: "tile-flames-plan-gap", reason: tileFlamePlanGap }] : []),
  ];
}
