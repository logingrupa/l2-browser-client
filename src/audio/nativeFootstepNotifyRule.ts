import { playSoundVolumeArgument } from "./nativePlaySoundGain";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export const footstepNotifyBankProperties = [
  "DefaultWalkSound", "DefaultRunSound", "GrassWalkSound", "GrassRunSound",
  "WaterWalkSound", "WaterRunSound", "DefaultActorWalkSound", "DefaultActorRunSound",
] as const;
export type FootstepNotifyBankProperty = (typeof footstepNotifyBankProperties)[number];

const notifyBankPropertyAtOffset: ReadonlyMap<number, FootstepNotifyBankProperty> = new Map([
  [0x48, "DefaultWalkSound"], [0x54, "DefaultRunSound"], [0x60, "GrassWalkSound"], [0x6c, "GrassRunSound"],
  [0x78, "WaterWalkSound"], [0x84, "WaterRunSound"], [0x90, "DefaultActorWalkSound"], [0x9c, "DefaultActorRunSound"],
]);
const bankOffsetsBySoundTypeForMoveByte: readonly (readonly number[])[] = [[0x60, 0x48, 0x78, 0x90], [0x6c, 0x54, 0x84, 0x90]];
export const footstepNotifyBankSlotCount = 3;
const randomGateRange = 100;
const meshFirstSlotDrawRange = 3;
const meshFirstSlotDrawHit = 2;
const meshSecondSlotDrawRange = 2;
const meshSecondSlotDrawHit = 1;
const stepSoundIdMinimum = 1;
const stepSoundIdMaximum = 1000;
const grassDecoCountMinimum = 2;
const playSoundPitch = 1;
const unequippedItemId = 0;

export const footstepSoundType = { grass: 0, terrainDefault: 1, water: 2, actorDefault: 3 } as const;
export type FootstepSoundType = (typeof footstepSoundType)[keyof typeof footstepSoundType];

export const animNotifySoundRandomClassDefault = {
  value: 100,
  source: "AnimNotify_Sound.Random class default 100 (Engine.u 9b04ff5c row 10392 offset 2558811 bytes c8acacac; "
    + "Engine.dll 4dd2f63c 0x106be924 cmp edx,[edi+0x44]; jge; rea-in/20261204-footstep-fs3 q2 103a18d9)",
} as const;

export const explicitSoundNotifySource = "An AnimNotify_Sound row with its own Sound (Fighter.AnimNotify_Sound741 Breath_1, Random 5) gates on "
  + "appRand() % 100 < Random and plays only that Sound through Engine.dll 0x106be924 (rea-in/20261204-footstep-fs3 q1 b598f8e5), confirmed "
  + `${liveOfflineViewerCaptures}: 220 run cycles, 13 passes, each matching rand % 100 < 5 with one MHFighter_Breath_1 play at Volume 250 and radius 30, `
  + "the clip driven at rate 3 (fs3-q1 d6c08279, dec27-breath.jsonl e9961388)";

export const footstepNotifyGaps = {
  decoGrassCountUnresolved: "grass count unresolved",
  stepVolumeFlagNotServed: "step volume not served",
  stepVolumeUSoundAbsent: "step-volume-usound-absent",
  volumeWaterUnresolved: "volume-water-unresolved",
  defaultRadiusUnresolved: "gaudio-default-radius-unresolved",
} as const;

export interface FootstepNotifyRow {
  readonly volume: number;
  readonly radius: number;
  readonly random: number | null;
  readonly sound: string | null;
  readonly banks: Readonly<Record<FootstepNotifyBankProperty, readonly string[]>>;
}

export interface FootstepBootsItem {
  readonly itemId: number;
  readonly tag: number;
  readonly itemSounds: readonly string[];
}

export type FootstepMeshStepSounds = readonly [string | null, string | null, string | null];

export type FootstepBase =
  | { readonly kind: "none" }
  | { readonly kind: "terrain"; readonly actor: string }
  | { readonly kind: "actor"; readonly actor: string; readonly stepSounds: FootstepMeshStepSounds | null }
  | { readonly kind: "unresolved"; readonly actor: string; readonly gap: string };

export interface FootstepPhysicsVolume {
  readonly name: string;
  readonly water: boolean | null;
  readonly stepVolume: boolean | null;
  readonly stepSoundId: number | null;
}

export interface FootstepNotifyContext {
  readonly moveByte: number;
  readonly boots: FootstepBootsItem | null;
  readonly base: FootstepBase;
  readonly footVolume: FootstepPhysicsVolume | null;
  readonly bodyVolume: FootstepPhysicsVolume | null;
  readonly decoGrassCount: number | null;
  readonly isLocalPawn: boolean;
  readonly stepSoundNames: (stepSoundId: number) => readonly string[] | null;
}

export type FootstepNotifyBranch =
  | "gate-rejected" | "base" | "base-unresolved" | "water" | "water-silent" | "step-volume" | "volume-unresolved"
  | "no-base" | "actor-default" | "grass" | "terrain-default" | "terrain-unresolved" | "explicit-sound";

export interface FootstepNotifyPlay {
  readonly layer: "boots" | "surface" | "explicit";
  readonly name: string;
  readonly volumeByte: number;
  readonly gain: number;
  readonly radius: number | null;
  readonly pitch: number;
}

export interface FootstepNotifyResult {
  readonly branch: FootstepNotifyBranch;
  readonly random: { readonly value: number; readonly source: string };
  readonly soundType: FootstepSoundType | null;
  readonly plays: readonly FootstepNotifyPlay[];
  readonly gaps: readonly string[];
}

export type FootstepRandomDraw = () => number;

export class FootstepNotifyRowError extends Error {
  constructor(notify: string, field: string) {
    super(`Native footstep notify ${notify} has an invalid ${field}.`);
    this.name = "FootstepNotifyRowError";
  }
}

const isFieldRecord = (value: unknown): value is Readonly<Record<string, unknown>> => value !== null && typeof value === "object" && !Array.isArray(value);
const isNonNegativeFinite = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isNotifyBank = (bank: unknown): boolean =>
  Array.isArray(bank) && bank.length === footstepNotifyBankSlotCount && bank.every(name => typeof name === "string");

const isNamedSound = (name: string | null | undefined): name is string => typeof name === "string" && name !== "" && name !== "None";

function invalidNotifyRowField(row: unknown): string | null {
  if (!isFieldRecord(row)) return "row";
  if (!isNonNegativeFinite(row.volume)) return "Volume";
  if (!isNonNegativeFinite(row.radius)) return "Radius";
  if (row.random !== null && !(typeof row.random === "number" && Number.isFinite(row.random))) return "Random";
  if (row.sound !== null && !(typeof row.sound === "string" && row.sound !== "")) return "Sound";
  const banks = row.banks;
  if (!isFieldRecord(banks)) return "banks";
  return footstepNotifyBankProperties.find(property => !isNotifyBank(banks[property])) ?? null;
}

export function admitFootstepNotifyRow(row: unknown, notify: string): FootstepNotifyRow {
  const invalidField = invalidNotifyRowField(row);
  if (invalidField !== null) throw new FootstepNotifyRowError(notify, invalidField);
  const admitted = row as FootstepNotifyRow;
  const banks = {} as Record<FootstepNotifyBankProperty, readonly string[]>;
  for (const property of footstepNotifyBankProperties) banks[property] = [...admitted.banks[property]];
  return { volume: admitted.volume, radius: admitted.radius, random: admitted.random, sound: isNamedSound(admitted.sound) ? admitted.sound : null, banks };
}

export function footstepBaseLabel(base: FootstepBase): string {
  switch (base.kind) {
    case "none": return "none";
    case "terrain": return base.actor;
    case "actor": return base.stepSounds === null ? base.actor : `${base.actor} (StepSound_1..3)`;
    case "unresolved": return `${base.actor} (${base.gap})`;
  }
}

function drawModulo(draw: FootstepRandomDraw, range: number): number {
  const value = draw();
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`Footstep random draw ${value} is not a non-negative integer.`);
  return value % range;
}


export function footstepBankProperty(moveByte: number, soundType: FootstepSoundType): FootstepNotifyBankProperty | null {
  const offsets = bankOffsetsBySoundTypeForMoveByte[moveByte];
  return offsets === undefined ? null : notifyBankPropertyAtOffset.get(offsets[soundType]!)!;
}

function notifyBankSound(row: FootstepNotifyRow, moveByte: number, soundType: FootstepSoundType, draw: FootstepRandomDraw): string | null {
  const property = footstepBankProperty(moveByte, soundType);
  if (property === null) return null;
  const name = row.banks[property][drawModulo(draw, footstepNotifyBankSlotCount)];
  return isNamedSound(name) ? name : null;
}

export function pickMeshStepSound(stepSounds: FootstepMeshStepSounds, draw: FootstepRandomDraw): string | null {
  const [first, second, third] = stepSounds;
  if (first !== null && drawModulo(draw, meshFirstSlotDrawRange) === meshFirstSlotDrawHit) return first;
  if (second !== null && drawModulo(draw, meshSecondSlotDrawRange) === meshSecondSlotDrawHit) return first;
  return third;
}

function bootsSound(boots: FootstepBootsItem | null, draw: FootstepRandomDraw): string | null {
  if (boots === null || boots.itemId === unequippedItemId || boots.tag !== 1 || boots.itemSounds.length === 0) return null;
  const name = boots.itemSounds[drawModulo(draw, boots.itemSounds.length)];
  return isNamedSound(name) ? name : null;
}

function stepVolumeSound(volume: FootstepPhysicsVolume, context: FootstepNotifyContext, draw: FootstepRandomDraw): string | null {
  const id = volume.stepSoundId;
  if (id === null || !Number.isInteger(id) || id < stepSoundIdMinimum || id > stepSoundIdMaximum) return null;
  const names = context.stepSoundNames(id);
  if (names === null || names.length === 0) return null;
  const name = names[drawModulo(draw, names.length)];
  return isNamedSound(name) ? name : null;
}

interface NotifyResolution {
  readonly gateRejected: boolean;
  readonly gaps: string[];
  readonly play: (layer: FootstepNotifyPlay["layer"], name: string | null) => void;
  readonly finish: (branch: FootstepNotifyBranch, soundType?: FootstepSoundType | null) => FootstepNotifyResult;
}

function beginNotifyResolution(row: FootstepNotifyRow, draw: FootstepRandomDraw): NotifyResolution {
  const random = row.random === null
    ? { value: animNotifySoundRandomClassDefault.value, source: animNotifySoundRandomClassDefault.source }
    : { value: row.random, source: "served notify Random" };
  const gaps: string[] = [];
  const plays: FootstepNotifyPlay[] = [];
  const radius = row.radius === 0 ? null : row.radius;
  if (radius === null) gaps.push(footstepNotifyGaps.defaultRadiusUnresolved);
  return {
    gateRejected: drawModulo(draw, randomGateRange) >= random.value,
    gaps,
    play: (layer, name) => {
      if (name !== null) plays.push({ layer, name, volumeByte: row.volume, gain: playSoundVolumeArgument(row.volume), radius, pitch: playSoundPitch });
    },
    finish: (branch, soundType = null) => ({ branch, random, soundType, plays, gaps }),
  };
}

export function resolveExplicitSoundNotify(row: FootstepNotifyRow, sound: string, draw: FootstepRandomDraw): FootstepNotifyResult {
  const resolution = beginNotifyResolution(row, draw);
  if (resolution.gateRejected) return resolution.finish("gate-rejected");
  resolution.play("explicit", sound);
  return resolution.finish("explicit-sound");
}

export function resolveFootstepNotify(row: FootstepNotifyRow, context: FootstepNotifyContext, draw: FootstepRandomDraw): FootstepNotifyResult {
  if (row.sound !== null) return resolveExplicitSoundNotify(row, row.sound, draw);
  const { gateRejected, gaps, play, finish } = beginNotifyResolution(row, draw);
  const surfaceFromBank = (branch: FootstepNotifyBranch, soundType: FootstepSoundType) => {
    play("surface", notifyBankSound(row, context.moveByte, soundType, draw));
    return finish(branch, soundType);
  };

  if (gateRejected) return finish("gate-rejected");
  play("boots", bootsSound(context.boots, draw));

  const base = context.base;
  if (base.kind === "unresolved") {
    gaps.push(base.gap);
    return finish("base-unresolved");
  }
  if (base.kind === "actor" && base.stepSounds !== null) {
    const meshSound = pickMeshStepSound(base.stepSounds, draw);
    if (meshSound !== null) {
      play("surface", meshSound);
      return finish("base");
    }
  }

  const foot = context.footVolume;
  if (foot !== null) {
    if (foot.water === null) {
      gaps.push(footstepNotifyGaps.volumeWaterUnresolved);
      return finish("volume-unresolved");
    }
    if (foot.water) {
      const body = context.bodyVolume;
      if (body !== null && body.water === null) {
        gaps.push(footstepNotifyGaps.volumeWaterUnresolved);
        return finish("volume-unresolved");
      }
      if (body !== null && body.water) return finish("water-silent");
      return surfaceFromBank("water", footstepSoundType.water);
    }
    if (foot.stepVolume === null) {
      gaps.push(footstepNotifyGaps.stepVolumeFlagNotServed);
      return finish("volume-unresolved");
    }
    if (foot.stepVolume) {
      const name = stepVolumeSound(foot, context, draw);
      if (name !== null) gaps.push(footstepNotifyGaps.stepVolumeUSoundAbsent);
      play("surface", name);
      return finish("step-volume");
    }
  }

  if (base.kind === "none") return finish("no-base");
  if (base.kind === "actor") return surfaceFromBank("actor-default", footstepSoundType.actorDefault);
  if (!context.isLocalPawn) return surfaceFromBank("terrain-default", footstepSoundType.terrainDefault);
  if (context.decoGrassCount === null) {
    gaps.push(footstepNotifyGaps.decoGrassCountUnresolved);
    return finish("terrain-unresolved");
  }
  return context.decoGrassCount >= grassDecoCountMinimum
    ? surfaceFromBank("grass", footstepSoundType.grass) : surfaceFromBank("terrain-default", footstepSoundType.terrainDefault);
}
