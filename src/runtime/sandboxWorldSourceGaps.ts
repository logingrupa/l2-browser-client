export interface SandboxWorldSourceGap {
  readonly gap: string;
  readonly reason: string;
}

export const stepSoundBanksSourceGap: SandboxWorldSourceGap = {
  gap: "stepsound-banks-not-served",
  reason: "The fighter notify rows are served, but no catalog or tile row lists the StepSound bank WAVs (Default, Grass, water, Stone_Hard, noise_boots), "
    + "so BSP, terrain, water and boots footsteps resolve their Sound name and stay silent as bank-not-served until the stepsound bundle is served (U1, U2).",
};

export const explicitSoundNotifySourceGap: SandboxWorldSourceGap = {
  gap: "explicit-sound-notify-unverified",
  reason: "AnimNotify_Sound rows with their own Sound and Random 5 (Breath_1 and Breath_2, for example Fighter.AnimNotify_Sound741) are not dispatched: "
    + "the explicit-Sound branch of the notify is not verified.",
};

export const bootsItemSourceGap: SandboxWorldSourceGap = {
  gap: "boots-item-not-wired",
  reason: "The equipped feet item does not reach the footstep rule yet, so Auto plays no boots sound.",
};

export const stepVolumeSourceGap: SandboxWorldSourceGap = {
  gap: "step-volume-not-served",
  reason: "Volumes serve no bL2StepVolume flag or StepSoundID (U3), so the step-volume branch is skipped and named on each step.",
};

export const footstepAttenuationSourceGap: SandboxWorldSourceGap = {
  gap: "footstep-attenuation-unverified",
  reason: "ALAudio actor-source attenuation for footsteps is not verified; spatial gain uses the labelled ambient curve.",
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

export const footstepSourceGaps: readonly SandboxWorldSourceGap[] = [
  stepSoundBanksSourceGap, explicitSoundNotifySourceGap, decoGrassSourceGap, bootsItemSourceGap, stepVolumeSourceGap, footstepAttenuationSourceGap,
];

export function sandboxWorldSourceGaps(
  loadedSectionListsNoFlamePlacements: boolean,
  tileFlamePlanGap: string | null,
): readonly SandboxWorldSourceGap[] {
  return [
    ...footstepSourceGaps,
    ...(loadedSectionListsNoFlamePlacements ? [sectionFlamesSourceGap] : []),
    ...(tileFlamePlanGap !== null ? [{ gap: "tile-flames-plan-gap", reason: tileFlamePlanGap }] : []),
  ];
}
