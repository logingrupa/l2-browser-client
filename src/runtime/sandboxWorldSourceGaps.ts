import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export interface SandboxWorldSourceGap {
  readonly gap: string;
  readonly reason: string;
}

export const stepSoundBanksSourceGap: SandboxWorldSourceGap = {
  gap: "stepsound-banks-not-served",
  reason: "The fighter notify rows are served, but no catalog or tile row lists the StepSound bank WAVs (Default, Grass, water, Stone_Hard, noise_boots), "
    + "so BSP, terrain, water and boots footsteps resolve their Sound name and stay silent as bank-not-served until the stepsound bundle is served (U1, U2).",
};

export const bootsItemSourceGap: SandboxWorldSourceGap = {
  gap: "boots-item-not-wired",
  reason: "The equipped feet item does not reach the footstep rule yet, so Auto plays no boots sound.",
};

export const stepVolumeSourceGap: SandboxWorldSourceGap = {
  gap: "step-volume-not-served",
  reason: "Volumes serve no bL2StepVolume flag or StepSoundID (U3), so a step whose foot volume is not the default physics volume stays silent as volume-unresolved. "
    + "A step volume would pass the MusicInfo name verbatim to LoadSound (StaticFindObject USound ANY_PACKAGE, then StaticLoadObject, Engine.dll 0x106bef11 "
    + "and 0x106be830) and a failed lookup exits the notify; no CC_01..CC_06 USound exists in the 26 UAX files and no map names a step volume in its "
    + "163 name tables, so the name stays silent as step-volume-usound-absent and never routes to the music .ogg files (rea-in/20261204-footstep-fs3 q5 2007f174).",
};

export const footstepCameraListenerSourceGap: SandboxWorldSourceGap = {
  gap: "footstep-camera-listener-not-modelled",
  reason: `Confirmed ${liveOfflineViewerCaptures} for a CharInfo remote pawn (fs3-q8 025d5475): playback starts at gain SoundVolume x Volume/255 `
    + "x (1 - player distance / 1500), every later update writes the same formula with the camera distance, and the OpenAL listener sits at the camera, so "
    + "the gain reaches 0 at 1500 UU from the camera; the camera was moved 900 UU for the audio update only and the level after the OpenAL distance model "
    + "was not recorded. The port keeps the browser listener at the local pawn and a footstep voice at its start gain.",
};

export const pawnAttachmentBoneSourceGap: SandboxWorldSourceGap = {
  gap: "pawn-attachment-bone-unresolved",
  reason: "The GetPhysicsVolume Base shortcut also needs a non-None AttachmentBone (+0xd8) on the querying pawn (rea-in/20261204-footstep-fs3 q4 bc993860), "
    + "and no source gives a pawn its AttachmentBone or the mesh class of a pawn Base, so a pawn standing on a pawn names its foot and body volumes unresolved.",
};

export const moveTypeSetupWritersSourceGap: SandboxWorldSourceGap = {
  gap: "move-type-setup-writers-unverified",
  reason: "UserInfo, spawn and update initialization and object copies also write the footstep move byte +0x434 (0x10435555, 0x104973e3, 0x1049652a, "
    + "0x1049547c, 0x10442df7, 0x103d6bc0, 0x103d739e) with unverified receivers. The capture "
    + `${liveOfflineViewerCaptures} (fs3-q7 e218d8c2) called only OnChangeMoveType, OnMoveToLocation, OnStopMove, OnValidateLocation and `
    + "OnTeleportToLocation, directly with fixture arguments, and ran none of these writers, so a pawn with no served move type keeps the clip gait.",
};

export const decoGrassSourceGap: SandboxWorldSourceGap = {
  gap: "deco-grass-no-tile-scoped-source",
  reason: "No tile lists a deco-grass grid, so local-pawn terrain footsteps stay silent as terrain-unresolved instead of choosing grass or default.",
};

export const sectionFlamesSourceGap: SandboxWorldSourceGap = {
  gap: "section-flames-no-tile-scoped-source",
  reason: "Flame placements come only from an authored section manifest; no tile lists a flame presentation source.",
};

export function describeSandboxWorldSourceGap(sourceGap: SandboxWorldSourceGap): string {
  return `${sourceGap.gap}: ${sourceGap.reason}`;
}

export const footstepSourceGaps: readonly SandboxWorldSourceGap[] = [
  stepSoundBanksSourceGap, pawnAttachmentBoneSourceGap, moveTypeSetupWritersSourceGap, decoGrassSourceGap, bootsItemSourceGap, stepVolumeSourceGap,
  footstepCameraListenerSourceGap,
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
