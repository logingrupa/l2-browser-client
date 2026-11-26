import { float32SafeNormal, type Vector3 } from "../../shared/math/vector3";
import { truncateToInt32 } from "../../shared/math/x87IntegerConversion";
import { CELESTIAL_BILLBOARD_CONSTANTS } from "./celestialBillboardConstants";
import { environmentColour } from "./nativeEnvironmentColours";
import { ENVIRONMENT_ENGINE_CONSTANTS } from "./nativeEnvironmentEngineConstants";
import type { DayPart, NativeEnvironmentBlend } from "./nativeEnvironmentManager";
import type { NativeEnvironmentTables } from "./nativeEnvironmentTypeTables";
import type { RgbBytes } from "./sampleNativeTimeTables";

export type CelestialBillboardCorners = readonly [Vector3, Vector3, Vector3, Vector3];

export interface CelestialCameraAxes {
  readonly sceneRight: Vector3;
  readonly sceneUp: Vector3;
}

export interface CelestialBillboardActor {
  readonly actorLocation: Vector3;
  readonly drawScale: number;
  readonly drawScale3D: Vector3;
  readonly sizingTextureUSize: number;
  readonly hidden: boolean;
}

export interface CelestialBillboardEnvironment {
  readonly managerHour: number;
  readonly dayPart: DayPart;
  readonly persistentOldType: number;
  readonly persistentTargetType: number;
  readonly transitionStart: number;
  readonly transitionEnd: number;
}

export interface SunBillboardInput {
  readonly body: "sun";
  readonly actor: CelestialBillboardActor;
  readonly environment: CelestialBillboardEnvironment;
  readonly tables: NativeEnvironmentTables;
  readonly blend: NativeEnvironmentBlend;
}

export interface MoonBillboardInput {
  readonly body: "moon";
  readonly actor: CelestialBillboardActor & { readonly environmentType: number };
  readonly environment: CelestialBillboardEnvironment;
}

export type CelestialBillboardInput = SunBillboardInput | MoonBillboardInput;

export interface CelestialBillboard {
  readonly corners: CelestialBillboardCorners;
  readonly diffuseArgb: number;
  readonly colourModifierArgb: number | null;
  readonly sunColourSampleHour: number | null;
}

export const CELESTIAL_BILLBOARD_LAYOUT = {
  cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  textureCoordinates: [[0, 0], [1, 0], [1, 1], [0, 1]],
  fanIndices: [0, 1, 2, 0, 2, 3],
} as const;

const { sunHours, moonHours, sunNightSamples, halfExtentDivisor, moonFade } = CELESTIAL_BILLBOARD_CONSTANTS;
const { hoursPerDay } = ENVIRONMENT_ENGINE_CONSTANTS;
const nightDayPart: DayPart = 3;
const opaqueAlpha = 0xff;
const whiteRgb = 0xffffff;

function halved(vector: Vector3): Vector3 {
  const reciprocal = Math.fround(1 / halfExtentDivisor.value);
  return { x: Math.fround(vector.x * reciprocal), y: Math.fround(vector.y * reciprocal), z: Math.fround(vector.z * reciprocal) };
}

function rightHalfExtent({ drawScale, drawScale3D, sizingTextureUSize }: CelestialBillboardActor, sceneRight: Vector3): Vector3 {
  const axis = float32SafeNormal(sceneRight);
  const scaled = { x: Math.fround(drawScale * axis.x), y: Math.fround(axis.y * drawScale), z: Math.fround(drawScale * axis.z) };
  const stretched = { x: Math.fround(drawScale3D.x * scaled.x), y: Math.fround(scaled.y * drawScale3D.x), z: Math.fround(drawScale3D.x * scaled.z) };
  return halved({ x: Math.fround(sizingTextureUSize * stretched.x), y: Math.fround(stretched.y * sizingTextureUSize), z: Math.fround(sizingTextureUSize * stretched.z) });
}

function upHalfExtent({ drawScale, drawScale3D, sizingTextureUSize }: CelestialBillboardActor, sceneUp: Vector3): Vector3 {
  const axis = float32SafeNormal(sceneUp);
  const stretched = { x: Math.fround(drawScale3D.y * drawScale * -axis.x), y: Math.fround(-axis.y * drawScale * drawScale3D.y),
    z: Math.fround(drawScale3D.y * drawScale * -axis.z) };
  return halved({ x: Math.fround(sizingTextureUSize * stretched.x), y: Math.fround(stretched.y * sizingTextureUSize), z: Math.fround(sizingTextureUSize * stretched.z) });
}

function celestialBillboardCorners(actor: CelestialBillboardActor, { sceneRight, sceneUp }: CelestialCameraAxes): CelestialBillboardCorners {
  const right = rightHalfExtent(actor, sceneRight), up = upHalfExtent(actor, sceneUp), centre = actor.actorLocation;
  const corner = ([rightSign, upSign]: readonly [number, number]): Vector3 => {
    const alongRight = { x: Math.fround(centre.x + rightSign * right.x), y: Math.fround(centre.y + rightSign * right.y), z: Math.fround(centre.z + rightSign * right.z) };
    return { x: Math.fround(alongRight.x + upSign * up.x), y: Math.fround(alongRight.y + upSign * up.y), z: Math.fround(alongRight.z + upSign * up.z) };
  };
  const [first, second, third, fourth] = CELESTIAL_BILLBOARD_LAYOUT.cornerSigns;
  return [corner(first), corner(second), corner(third), corner(fourth)];
}

function sunBillboardAdmitted(managerHour: number): boolean {
  return sunHours.value.drawnFrom <= managerHour || managerHour <= sunHours.value.drawnUntil;
}

function moonBillboardAdmitted(managerHour: number, actorEnvironmentType: number,
  { persistentOldType, persistentTargetType }: CelestialBillboardEnvironment): boolean {
  const inHours = managerHour <= moonHours.value.drawnUntil || moonHours.value.drawnFrom <= managerHour;
  return inHours && (actorEnvironmentType === persistentTargetType || actorEnvironmentType === persistentOldType);
}

function moonBillboardAlpha(actorEnvironmentType: number, environment: CelestialBillboardEnvironment): number {
  if (environment.persistentTargetType === environment.persistentOldType) return moonFade.value.settledAlpha;
  const hour = Math.fround(environment.managerHour), start = Math.fround(environment.transitionStart), end = Math.fround(environment.transitionEnd);
  const elapsed = Math.fround(hour - start);
  const wrappedElapsed = elapsed < 0 ? Math.fround((hour + hoursPerDay.value) - start) : elapsed;
  const progress = Math.fround(wrappedElapsed / (end - start));
  const fade = actorEnvironmentType === environment.persistentOldType ? 1 - progress : progress;
  return truncateToInt32(fade * moonFade.value.alphaScale) & 0xff;
}

function sunBillboardColourSampleHour(managerHour: number, dayPart: DayPart): number | null {
  if (dayPart !== nightDayPart) return Math.fround(managerHour);
  const { dawnAfter, dawnBefore, dawnSampleHour, midnightAfter, midnightBefore, midnightSampleHour } = sunNightSamples.value;
  if (dawnAfter < managerHour && managerHour < dawnBefore) return dawnSampleHour;
  if (midnightAfter < managerHour && managerHour < midnightBefore) return midnightSampleHour;
  return null;
}

function opaqueArgb([red, green, blue]: RgbBytes): number {
  return ((opaqueAlpha << 24) | (red << 16) | (green << 8) | blue) >>> 0;
}

function sunBillboard({ actor, environment, tables, blend }: SunBillboardInput, axes: CelestialCameraAxes): CelestialBillboard | null {
  if (!sunBillboardAdmitted(environment.managerHour)) return null;
  const sampleHour = sunBillboardColourSampleHour(environment.managerHour, environment.dayPart);
  const colour: RgbBytes = sampleHour === null ? [0, 0, 0] : environmentColour(tables, blend, "SunColor", sampleHour).value;
  return { corners: celestialBillboardCorners(actor, axes), diffuseArgb: opaqueArgb(colour), colourModifierArgb: null, sunColourSampleHour: sampleHour };
}

function moonBillboard({ actor, environment }: MoonBillboardInput, axes: CelestialCameraAxes): CelestialBillboard | null {
  if (!moonBillboardAdmitted(environment.managerHour, actor.environmentType, environment)) return null;
  const argb = ((moonBillboardAlpha(actor.environmentType, environment) << 24) | whiteRgb) >>> 0;
  return { corners: celestialBillboardCorners(actor, axes), diffuseArgb: argb, colourModifierArgb: argb, sunColourSampleHour: null };
}

export function celestialBillboard(input: CelestialBillboardInput, axes: CelestialCameraAxes): CelestialBillboard | null {
  if (input.actor.hidden) return null;
  return input.body === "sun" ? sunBillboard(input, axes) : moonBillboard(input, axes);
}
