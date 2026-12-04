export interface SandboxWorldSourceGap {
  readonly gap: string;
  readonly reason: string;
}

export const stepSoundBanksSourceGap: SandboxWorldSourceGap = {
  gap: "stepsound-banks-not-served",
  reason: "The fighter notify rows are served, but no catalog or tile row lists the StepSound bank WAVs (Default, Grass, water, Stone_Hard, noise_boots), "
    + "so BSP, terrain, water and boots footsteps resolve their Sound name and stay silent as bank-not-served until the stepsound bundle is served (U1, U2).",
};

export const explicitSoundCaptureSourceGap: SandboxWorldSourceGap = {
  gap: "explicit-sound-capture-incomplete",
  reason: "AnimNotify_Sound rows with their own Sound (Fighter.AnimNotify_Sound741 Breath_1, Random 5) play through the verified Engine.dll 0x106be924 branch, "
    + "but the FS-3 q1 replay holds 79 of the 200 requested cycles (rea-in/20261204-footstep-fs3 q1 b598f8e5, notify741.jsonl 71fa043b).",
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
  reason: "Footsteps play through the ALAudio PlaySound gain calculated from verified code, capture pending (rea-in/20261204-footstep-fs3 q8 8c30284a): "
    + "playback starts from the distance to the local pawn, but the client then recomputes the linear gain from the camera ViewOrigin each update and keeps "
    + "the OpenAL listener at the camera, while the browser listener stays at the local pawn and a footstep voice keeps its start gain; "
    + "the five-distance remote-pawn capture is outstanding.",
};

export const inheritedStepSoundBaseCaptureSourceGap: SandboxWorldSourceGap = {
  gap: "mover-blocking-volume-base-capture-pending",
  reason: "Mover, BlockingVolume and Pawn Bases inherit the null AActor GetStepSoundData and fall through to the volume checks and DefaultActorWalkSound "
    + "(rea-in/20261204-footstep-fs3 q3 8feb3e76); no natural standing capture on a mover or a blocking volume confirms it yet.",
};

export const staticMeshWaterVolumeCaptureSourceGap: SandboxWorldSourceGap = {
  gap: "static-mesh-water-volume-capture-pending",
  reason: "A static mesh floor fails the GetPhysicsVolume Base shortcut skeletal Base mesh gate, so foot and body volumes sample their points "
    + "(rea-in/20261204-footstep-fs3 q4 bc993860); the requested capture standing on a static mesh inside WaterVolume2 is outstanding.",
};

export const pawnAttachmentBoneSourceGap: SandboxWorldSourceGap = {
  gap: "pawn-attachment-bone-unresolved",
  reason: "The GetPhysicsVolume Base shortcut also needs a non-None AttachmentBone (+0xd8) on the querying pawn (rea-in/20261204-footstep-fs3 q4 bc993860), "
    + "and no source gives a pawn its AttachmentBone or the mesh class of a pawn Base, so a pawn standing on a pawn names its foot and body volumes unresolved.",
};

export const moveTypeCallerCensusSourceGap: SandboxWorldSourceGap = {
  gap: "move-type-caller-census-incomplete",
  reason: "The footstep gait follows the served move type (ChangeMoveTypePacket into OnChangeMoveType, rea-in/20261204-footstep-fs3 q7 ea0816a8), but UserInfo, "
    + "spawn and update initialization and object copies also write +0x434 (0x10435555, 0x104973e3, 0x1049652a, 0x1049547c, 0x10442df7, 0x103d6bc0, 0x103d739e) "
    + "with unverified receivers, so a pawn with no served move type keeps the clip gait, and no live walk, run, stop and server-forced sequence is captured.",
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
  stepSoundBanksSourceGap, explicitSoundCaptureSourceGap, inheritedStepSoundBaseCaptureSourceGap, staticMeshWaterVolumeCaptureSourceGap,
  pawnAttachmentBoneSourceGap, moveTypeCallerCensusSourceGap, decoGrassSourceGap, bootsItemSourceGap, stepVolumeSourceGap, footstepCameraListenerSourceGap,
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
